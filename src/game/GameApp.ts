import {
  generateRoomId,
  normalizeRoomId,
  type EventsChannelMessage,
  type PeerRole,
  type StateChannelMessage,
} from "../../shared/protocol";
import {
  BattleSimulation,
  createEmptyInput,
  FIXED_DT,
} from "../../shared/simulation";
import type {
  BattleEvent,
  BattleSnapshot,
  PlayerInput,
  RobotLoadout,
} from "../../shared/types";
import {
  COLOR_THEMES,
  DEFAULT_PLAYER_LOADOUT,
  WEAPONS,
} from "../../shared/weapons";
import { OnlineSession, type TransportMode } from "../net/rtcPeer";
import { SceneManager } from "../render/SceneManager";
import { UIManager } from "../ui/UIManager";
import { AudioManager } from "./AudioManager";
import { CpuAI, type CpuDifficulty } from "./CpuAI";
import { InputController } from "./InputController";

const STORAGE_KEY = "blopun_loadout_v1";

type AppMode = "menu" | "cpu_battle" | "online_lobby" | "online_battle";

export class GameApp {
  private sceneManager: SceneManager;
  private input: InputController;
  private audio = new AudioManager();
  private ui: UIManager;
  private cpuAi = new CpuAI("normal");

  private loadout: RobotLoadout;
  private cpuDifficulty: CpuDifficulty = "normal";
  private mode: AppMode = "menu";
  private garageReturnTo: "title" | "online" = "title";

  // Battle runtime state
  private sim: BattleSimulation | null = null;
  private latestSnapshot: BattleSnapshot | null = null;
  private localFighterId: 0 | 1 = 0;
  private remoteInput: PlayerInput = createEmptyInput();
  private accumulator = 0;
  private lastFrameTime = performance.now();
  private lastCountdownInt = -1;
  private snapshotSendCounter = 0;
  private resultShown = false;

  // Per-match stats
  private matchJustDodges = 0;
  private matchArmsBroken = 0;

  // Online room state
  private session: OnlineSession | null = null;
  private onlineRole: PeerRole = "host";
  private onlineRoomId = "";
  private peerConnected = false;
  private localReady = false;
  private remoteReady = false;
  private remoteLoadout: RobotLoadout | null = null;
  private localWantsRematch = false;
  private remoteWantsRematch = false;

  constructor(container: HTMLElement) {
    this.loadout = this.loadSavedLoadout();

    this.sceneManager = new SceneManager(container, this.loadout);
    this.input = new InputController(container);

    this.ui = new UIManager(this.loadout, {
      onStartCpu: (diff) => {
        this.audio.unlock();
        this.audio.playUiClick();
        this.startCpuBattle(diff);
      },
      onOpenGarage: () => {
        this.audio.unlock();
        this.audio.playUiClick();
        this.garageReturnTo =
          this.mode === "online_lobby" ? "online" : "title";
        if (this.mode === "online_lobby" && this.localReady) {
          this.localReady = false;
          this.syncLobbyState();
        }
        this.sceneManager.setMode("garage");
        this.ui.showScreen("garage");
      },
      onCloseGarage: () => {
        this.audio.playUiClick();
        if (this.garageReturnTo === "online" && this.session) {
          this.ui.showScreen("online");
          this.syncLobbyState();
        } else {
          this.ui.showScreen("title");
        }
      },
      onOpenOnline: () => {
        this.audio.unlock();
        this.audio.playUiClick();
        this.mode = "online_lobby";
        this.ui.setOnlineView("entry");
        this.ui.showScreen("online");
      },
      onCloseOnline: () => {
        this.audio.playUiClick();
        this.leaveOnlineRoom();
        this.mode = "menu";
        this.sceneManager.setMode("garage");
        this.ui.showScreen("title");
      },
      onLoadoutChange: (next) => {
        this.loadout = { ...next };
        this.saveLoadout(this.loadout);
        this.sceneManager.setGarageLoadout(this.loadout);
        this.audio.playUiClick();
        if (this.session && this.peerConnected) {
          this.session.sendEvent({
            type: "loadout",
            loadout: this.loadout,
            ready: this.localReady,
          });
        }
      },
      onCreateRoom: () => {
        this.audio.unlock();
        this.audio.playUiClick();
        this.connectToRoom(generateRoomId());
      },
      onJoinRoom: (rawId) => {
        this.audio.unlock();
        this.audio.playUiClick();
        this.connectToRoom(rawId);
      },
      onToggleReady: () => {
        this.audio.playUiClick();
        this.localReady = !this.localReady;
        this.syncLobbyState();
      },
      onStartOnlineMatch: () => {
        this.audio.playUiClick();
        this.hostStartOnlineMatch();
      },
      onQuitBattle: () => {
        this.audio.playUiClick();
        this.exitBattleToMenu();
      },
      onRematch: () => {
        this.audio.playUiClick();
        this.handleRematchClick();
      },
      onResultLobby: () => {
        this.audio.playUiClick();
        if (this.mode === "online_battle" && this.session) {
          this.session.sendEvent({ type: "return_lobby" });
          this.returnToOnlineLobby();
        } else {
          this.exitBattleToMenu();
        }
      },
      onToggleMute: () => this.audio.toggleMute(),
    });

    // Auto-open online room if invite URL has ?room=XXXXXX
    const inviteRoom = new URLSearchParams(window.location.search).get("room");
    if (inviteRoom) {
      const normalized = normalizeRoomId(inviteRoom);
      if (normalized.length >= 4) {
        this.mode = "online_lobby";
        this.ui.showScreen("online");
        this.ui.setOnlineView("entry");
        this.ui.prefillRoomId(normalized);
        this.connectToRoom(normalized);
      }
    }

    requestAnimationFrame(this.loop);
  }

  private loadSavedLoadout(): RobotLoadout {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return { ...DEFAULT_PLAYER_LOADOUT };
      const parsed = JSON.parse(raw) as Partial<RobotLoadout>;
      return {
        name:
          typeof parsed.name === "string" && parsed.name.trim()
            ? parsed.name.trim().slice(0, 12)
            : DEFAULT_PLAYER_LOADOUT.name,
        leftWeapon:
          parsed.leftWeapon && WEAPONS[parsed.leftWeapon]
            ? parsed.leftWeapon
            : DEFAULT_PLAYER_LOADOUT.leftWeapon,
        rightWeapon:
          parsed.rightWeapon && WEAPONS[parsed.rightWeapon]
            ? parsed.rightWeapon
            : DEFAULT_PLAYER_LOADOUT.rightWeapon,
        theme:
          parsed.theme && COLOR_THEMES[parsed.theme]
            ? parsed.theme
            : DEFAULT_PLAYER_LOADOUT.theme,
      };
    } catch {
      return { ...DEFAULT_PLAYER_LOADOUT };
    }
  }

  private saveLoadout(loadout: RobotLoadout): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(loadout));
    } catch {
      // Ignore storage quota issues
    }
  }

  // --- CPU Battle ---
  private startCpuBattle(difficulty: CpuDifficulty): void {
    this.leaveOnlineRoom();
    this.cpuDifficulty = difficulty;
    this.cpuAi.setDifficulty(difficulty);

    const cpuLoadout = this.buildCpuLoadout(difficulty);
    this.mode = "cpu_battle";
    this.localFighterId = 0;
    this.beginBattle(this.loadout, cpuLoadout);
  }

  private buildCpuLoadout(difficulty: CpuDifficulty): RobotLoadout {
    if (difficulty === "easy") {
      return {
        name: "ROOKIE-BOT",
        leftWeapon: "fist",
        rightWeapon: "spring",
        theme: "sakura",
      };
    }
    if (difficulty === "hard") {
      return {
        name: "KING-BOSS",
        leftWeapon: "hammer",
        rightWeapon: "hook",
        theme: "crimson",
      };
    }
    return {
      name: "TALL-BOT",
      leftWeapon: "fist",
      rightWeapon: "spring",
      theme: "sakura",
    };
  }

  // --- Online Room & WebRTC ---
  private connectToRoom(rawId: string): void {
    const roomId = normalizeRoomId(rawId);
    if (roomId.length < 4) {
      this.ui.setOnlineError("ルームIDは4〜8文字の英数字で入力してください。");
      return;
    }

    this.leaveOnlineRoom();
    this.mode = "online_lobby";
    this.onlineRoomId = roomId;
    this.peerConnected = false;
    this.localReady = false;
    this.remoteReady = false;
    this.remoteLoadout = null;
    this.ui.setOnlineError(null);
    this.ui.setOnlineView("lobby");

    const session = new OnlineSession({
      onJoined: (role, id, peers) => {
        this.onlineRole = role;
        this.onlineRoomId = id;
        this.ui.updateNetBadge(true, "connecting", 0);
        this.refreshOnlineLobbyUI(
          peers === 2
            ? "相手を発見！P2P接続を確立しています..."
            : "ルームIDを共有して相手の参加を待っています...",
        );
      },
      onPeerConnected: (transport) => {
        this.peerConnected = true;
        this.ui.updateNetBadge(true, transport, this.session?.rttMs ?? 0);
        this.session?.sendEvent({
          type: "loadout",
          loadout: this.loadout,
          ready: this.localReady,
        });
        this.refreshOnlineLobbyUI(
          transport === "webrtc"
            ? "WebRTC P2P接続完了！両者が「準備OK」で対戦開始できます"
            : "WSリレー接続完了！両者が「準備OK」で対戦開始できます",
        );
      },
      onTransportChange: (mode: TransportMode) => {
        this.ui.updateNetBadge(
          this.session !== null,
          mode,
          this.session?.rttMs ?? 0,
        );
      },
      onPeerLeft: () => {
        this.peerConnected = false;
        this.remoteReady = false;
        this.remoteLoadout = null;
        this.localWantsRematch = false;
        this.remoteWantsRematch = false;
        if (this.mode === "online_battle") {
          this.input.setEnabled(false);
          this.ui.showCallout("OPPONENT DISCONNECTED", "red", 2000);
          this.returnToOnlineLobby();
        }
        this.refreshOnlineLobbyUI(
          "対戦相手が退出しました。新しい相手の参加を待っています...",
        );
      },
      onError: (msg) => {
        this.ui.setOnlineError(msg);
        if (!this.peerConnected) {
          this.ui.setOnlineView("entry");
        }
      },
      onStateMessage: (msg) => this.handleStateMessage(msg),
      onEventsMessage: (msg) => this.handleEventsMessage(msg),
      onRttUpdate: (rtt) => {
        if (this.session) {
          this.ui.updateNetBadge(true, this.session.transport, rtt);
        }
      },
    });

    this.session = session;
    session.connect(roomId);
    this.refreshOnlineLobbyUI("ルームサーバーへ接続中...");
  }

  private leaveOnlineRoom(): void {
    if (this.session) {
      this.session.close();
      this.session = null;
    }
    this.peerConnected = false;
    this.localReady = false;
    this.remoteReady = false;
    this.remoteLoadout = null;
    this.ui.updateNetBadge(false, "disconnected", 0);
  }

  private syncLobbyState(): void {
    if (this.session && this.peerConnected) {
      this.session.sendEvent({
        type: "loadout",
        loadout: this.loadout,
        ready: this.localReady,
      });
    }
    this.refreshOnlineLobbyUI();
  }

  private refreshOnlineLobbyUI(customStatus?: string): void {
    const statusText =
      customStatus ??
      (!this.peerConnected
        ? "ルームIDを共有して相手の参加を待っています..."
        : this.localReady && this.remoteReady
          ? this.onlineRole === "host"
            ? "準備完了！「バトル開始！」を押してください"
            : "ホストの開始を待っています..."
          : "装備を整えて「準備OK」を押してください");

    this.ui.updateOnlineLobby({
      roomId: this.onlineRoomId,
      role: this.onlineRole,
      peerConnected: this.peerConnected,
      statusText,
      localLoadout: this.loadout,
      localReady: this.localReady,
      remoteLoadout: this.remoteLoadout,
      remoteReady: this.remoteReady,
    });
  }

  private hostStartOnlineMatch(): void {
    if (
      !this.session ||
      this.onlineRole !== "host" ||
      !this.peerConnected ||
      !this.remoteLoadout
    ) {
      return;
    }

    const hostLoadout = { ...this.loadout };
    const guestLoadout = { ...this.remoteLoadout };

    this.session.sendEvent({
      type: "start_match",
      hostLoadout,
      guestLoadout,
    });

    this.mode = "online_battle";
    this.localFighterId = 0;
    this.beginBattle(hostLoadout, guestLoadout);
  }

  private handleStateMessage(msg: StateChannelMessage): void {
    if (this.mode !== "online_battle") return;

    if (msg.type === "input" && this.onlineRole === "host") {
      this.remoteInput = msg.input;
    } else if (msg.type === "snapshot" && this.onlineRole === "guest") {
      this.latestSnapshot = msg.snapshot;
      this.checkCountdownAndResult(msg.snapshot);
    }
  }

  private handleEventsMessage(msg: EventsChannelMessage): void {
    switch (msg.type) {
      case "loadout":
        this.remoteLoadout = msg.loadout;
        this.remoteReady = msg.ready;
        this.refreshOnlineLobbyUI();
        return;

      case "start_match":
        if (this.onlineRole === "guest") {
          this.mode = "online_battle";
          this.localFighterId = 1;
          this.beginBattle(msg.hostLoadout, msg.guestLoadout);
        }
        return;

      case "battle_events":
        if (this.onlineRole === "guest" && this.mode === "online_battle") {
          this.processBattleEvents(msg.events);
        }
        return;

      case "rematch_request":
        this.remoteWantsRematch = true;
        if (this.localWantsRematch) {
          if (this.onlineRole === "host") {
            this.hostStartOnlineMatch();
          }
        } else {
          this.ui.setRematchStatus("相手がリマッチを希望しています！");
        }
        return;

      case "return_lobby":
        if (this.mode === "online_battle") {
          this.returnToOnlineLobby();
        }
        return;
    }
  }

  // --- Battle Lifecycle ---
  private beginBattle(loadout0: RobotLoadout, loadout1: RobotLoadout): void {
    this.resultShown = false;
    this.matchJustDodges = 0;
    this.matchArmsBroken = 0;
    this.localWantsRematch = false;
    this.remoteWantsRematch = false;
    this.lastCountdownInt = 4;
    this.accumulator = 0;
    this.snapshotSendCounter = 0;
    this.remoteInput = createEmptyInput();

    this.sceneManager.effects.clear();
    this.sceneManager.setMode("battle");

    const localLoadout = this.localFighterId === 0 ? loadout0 : loadout1;
    const oppLoadout = this.localFighterId === 0 ? loadout1 : loadout0;
    this.sceneManager.setOpponentBodyStyle(
      this.mode === "cpu_battle"
        ? this.cpuDifficulty === "hard"
          ? "boss"
          : this.cpuDifficulty === "normal"
            ? "tall"
            : "catT"
        : "catT",
    );
    this.sceneManager.localRobot.rebuild(localLoadout);
    this.sceneManager.opponentRobot.rebuild(oppLoadout);

    if (this.mode === "cpu_battle" || this.onlineRole === "host") {
      this.sim = new BattleSimulation(loadout0, loadout1);
      this.latestSnapshot = this.sim.getSnapshot();
    } else {
      // Guest holds initial snapshot until Host streams live snapshots
      const previewSim = new BattleSimulation(loadout0, loadout1);
      this.sim = null;
      this.latestSnapshot = previewSim.getSnapshot();
    }

    this.input.setEnabled(true);
    this.ui.showScreen("battle");
  }

  private returnToOnlineLobby(): void {
    this.mode = "online_lobby";
    this.input.setEnabled(false);
    this.sim = null;
    this.latestSnapshot = null;
    this.localReady = false;
    this.remoteReady = false;
    this.sceneManager.effects.clear();
    this.sceneManager.setMode("garage");
    this.sceneManager.setGarageLoadout(this.loadout);
    this.ui.showScreen("online");
    this.ui.setOnlineView("lobby");
    this.syncLobbyState();
  }

  private exitBattleToMenu(): void {
    this.input.setEnabled(false);
    this.sim = null;
    this.latestSnapshot = null;
    this.leaveOnlineRoom();
    this.mode = "menu";
    this.sceneManager.effects.clear();
    this.sceneManager.setMode("garage");
    this.sceneManager.setGarageLoadout(this.loadout);
    this.ui.showScreen("title");
  }

  private handleRematchClick(): void {
    if (this.mode === "cpu_battle") {
      this.startCpuBattle(this.cpuDifficulty);
      return;
    }

    if (this.mode === "online_battle" && this.session && this.peerConnected) {
      this.localWantsRematch = true;
      this.session.sendEvent({ type: "rematch_request" });
      if (this.remoteWantsRematch) {
        if (this.onlineRole === "host") {
          this.hostStartOnlineMatch();
        } else {
          this.ui.setRematchStatus("ホストの開始を待機中...");
        }
      } else {
        this.ui.setRematchStatus("相手のリマッチ応答を待っています...");
      }
    }
  }

  // --- Main Loop ---
  private loop = (now: number): void => {
    const rawDt = Math.min(0.05, Math.max(0.001, (now - this.lastFrameTime) / 1000));
    this.lastFrameTime = now;

    if (this.mode === "cpu_battle" || this.mode === "online_battle") {
      this.updateBattle(rawDt);
    } else {
      this.sceneManager.renderGarage(rawDt);
    }

    requestAnimationFrame(this.loop);
  };

  private updateBattle(dt: number): void {
    const localInput = this.input.getInput();

    if (this.mode === "cpu_battle" && this.sim) {
      this.accumulator += dt;
      while (this.accumulator >= FIXED_DT) {
        const cpuInput = this.cpuAi.update(FIXED_DT, this.sim.getSnapshot());
        const events = this.sim.step(FIXED_DT, localInput, cpuInput);
        if (events.length > 0) {
          this.processBattleEvents(events);
        }
        this.accumulator -= FIXED_DT;
      }
      this.latestSnapshot = this.sim.getSnapshot();
      this.checkCountdownAndResult(this.latestSnapshot);
    } else if (
      this.mode === "online_battle" &&
      this.onlineRole === "host" &&
      this.sim
    ) {
      this.accumulator += dt;
      const guestLatencyBonus = Math.min(
        0.1,
        ((this.session?.rttMs ?? 0) / 1000) * 0.55,
      );

      while (this.accumulator >= FIXED_DT) {
        const events = this.sim.step(
          FIXED_DT,
          localInput,
          this.remoteInput,
          guestLatencyBonus,
        );
        if (events.length > 0) {
          this.processBattleEvents(events);
          this.session?.sendEvent({
            type: "battle_events",
            tick: this.sim.tick,
            events,
          });
        }
        this.accumulator -= FIXED_DT;
        this.snapshotSendCounter += 1;

        // Stream state snapshots at 30Hz over unreliable WebRTC DataChannel
        if (this.snapshotSendCounter >= 2) {
          this.snapshotSendCounter = 0;
          this.session?.sendState({
            type: "snapshot",
            snapshot: this.sim.getSnapshot(),
          });
        }
      }
      this.latestSnapshot = this.sim.getSnapshot();
      this.checkCountdownAndResult(this.latestSnapshot);
    } else if (
      this.mode === "online_battle" &&
      this.onlineRole === "guest"
    ) {
      // Guest streams local input to Host at ~60Hz
      this.session?.sendState({ type: "input", input: localInput });

      // Light local sway prediction for ultra-responsive feel while waiting for Host snapshot
      if (this.latestSnapshot && this.latestSnapshot.phase === "fighting") {
        const self = this.latestSnapshot.fighters[1];
        if (self.stunTimer <= 0) {
          const targetSway = Math.max(-1, Math.min(1, localInput.dragX * 1.15));
          self.sway += (targetSway - self.sway) * Math.min(1, dt * 16);
        }
      }
    }

    if (this.latestSnapshot) {
      this.sceneManager.renderBattle(
        dt,
        this.latestSnapshot,
        this.localFighterId,
        localInput.aimZone,
        localInput.holding,
      );
      this.ui.updateBattleHud(
        this.latestSnapshot,
        this.localFighterId,
        localInput.aimZone,
        localInput.holding,
      );
    }
  }

  private checkCountdownAndResult(snapshot: BattleSnapshot): void {
    if (snapshot.phase === "countdown") {
      const n = Math.ceil(snapshot.countdown);
      if (n !== this.lastCountdownInt && n >= 1 && n <= 3) {
        this.lastCountdownInt = n;
        this.audio.playCountdown(false);
      }
    } else if (snapshot.phase === "fighting" && this.lastCountdownInt !== 0) {
      this.lastCountdownInt = 0;
      this.audio.playCountdown(true);
      this.ui.showCallout("FIGHT!", "gold", 850);
    }

    if (snapshot.phase === "finished" && !this.resultShown) {
      this.resultShown = true;
      this.input.setEnabled(false);
      this.ui.showResult({
        won: snapshot.winner === this.localFighterId,
        elapsed: snapshot.elapsed,
        justDodges: this.matchJustDodges,
        armsBroken: this.matchArmsBroken,
        isOnline: this.mode === "online_battle",
      });
    }
  }

  private processBattleEvents(events: BattleEvent[]): void {
    const snap = this.latestSnapshot;

    for (const ev of events) {
      switch (ev.type) {
        case "punch_launch":
          this.audio.playWhoosh(ev.weaponId, ev.isCounter);
          break;

        case "hit": {
          const defenderIsLocal = ev.defender === this.localFighterId;
          const weapon = WEAPONS[ev.weaponId];
          const defenderThemeId =
            snap?.fighters[ev.defender].loadout.theme ?? "crimson";
          const defenderTheme = COLOR_THEMES[defenderThemeId];

          this.audio.playHit(ev.damage, ev.blocked, ev.isCounter);
          this.sceneManager.spawnHitEffect(
            defenderIsLocal,
            ev.target,
            weapon.accentColor,
            defenderTheme.primary,
            ev.isCounter || ev.damage >= 28,
          );
          this.sceneManager.addShake(
            ev.isCounter ? 0.42 : defenderIsLocal ? 0.34 : 0.22,
          );

          if (defenderIsLocal) {
            this.ui.flashDangerHit();
          }

          // Floating 3D-projected damage popup
          const mesh = defenderIsLocal
            ? this.sceneManager.localRobot
            : this.sceneManager.opponentRobot;
          const screenPt = this.sceneManager.projectToScreen(
            mesh.getWorldTargetPosition(ev.target),
          );
          const x = defenderIsLocal
            ? window.innerWidth * 0.5 + (Math.random() - 0.5) * 90
            : screenPt.x;
          const y = defenderIsLocal ? window.innerHeight * 0.66 : screenPt.y;

          const label = ev.blocked
            ? `GUARD -${ev.damage}`
            : ev.isCounter
              ? `COUNTER! -${ev.damage}`
              : `-${ev.damage}`;
          const variant = ev.blocked
            ? "blocked"
            : ev.isCounter
              ? "counter"
              : ev.target === "head"
                ? "normal"
                : "arm";

          this.ui.spawnFloatingText(x, y, label, variant);
          break;
        }

        case "just_dodge": {
          const dodgerIsLocal = ev.dodger === this.localFighterId;
          if (dodgerIsLocal) {
            this.matchJustDodges += 1;
          }
          this.audio.playJustDodge();
          this.sceneManager.spawnJustDodgeEffect(dodgerIsLocal);
          this.ui.showCallout(
            dodgerIsLocal ? "JUST DODGE! COUNTER!" : "ENEMY JUST DODGE!",
            dodgerIsLocal ? "cyan" : "red",
            1250,
          );
          break;
        }

        case "whiff":
          break;

        case "arm_break": {
          const victimIsLocal = ev.victim === this.localFighterId;
          if (!victimIsLocal) {
            this.matchArmsBroken += 1;
          }
          const victimFighter = snap?.fighters[ev.victim];
          const themeId = victimFighter?.loadout.theme ?? "crimson";
          const weaponId =
            ev.brokenArm === "left"
              ? (victimFighter?.leftArm.weaponId ?? "fist")
              : (victimFighter?.rightArm.weaponId ?? "fist");

          this.audio.playArmBreak();
          this.sceneManager.spawnArmBreakEffect(
            victimIsLocal,
            ev.brokenArm,
            themeId,
            weaponId,
          );
          this.ui.showCallout(
            ev.bothBroken
              ? "DOUBLE ARM BREAK!!"
              : victimIsLocal
                ? "ARM BROKEN!"
                : "ARM BREAK!",
            victimIsLocal ? "red" : "gold",
            1200,
          );
          break;
        }

        case "arm_regen": {
          const isLocal = ev.fighter === this.localFighterId;
          this.ui.showCallout(
            isLocal ? "EMERGENCY FISTS DEPLOYED!" : "ENEMY ARMS REPAIRED!",
            "cyan",
            1100,
          );
          break;
        }

        case "ko": {
          const loserIsLocal = ev.loser === this.localFighterId;
          const themeId = snap?.fighters[ev.loser].loadout.theme ?? "crimson";
          this.audio.playKo();
          this.sceneManager.spawnKoEffect(loserIsLocal, themeId);
          this.ui.showCallout("K.O.!!", "gold", 2100);
          break;
        }
      }
    }
  }
}
