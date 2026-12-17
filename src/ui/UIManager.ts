import type {
  ArmSide,
  BattleSnapshot,
  ColorThemeId,
  RobotLoadout,
  TargetZone,
  WeaponId,
} from "../../shared/types";
import { COLOR_THEME_LIST, WEAPONS, WEAPON_LIST } from "../../shared/weapons";
import type { CpuDifficulty } from "../game/CpuAI";
import type { TransportMode } from "../net/rtcPeer";

export type ScreenName = "title" | "garage" | "online" | "battle" | "result";

export interface UICallbacks {
  onStartCpu: (difficulty: CpuDifficulty) => void;
  onOpenGarage: () => void;
  onCloseGarage: () => void;
  onOpenOnline: () => void;
  onCloseOnline: () => void;
  onLoadoutChange: (loadout: RobotLoadout) => void;
  onCreateRoom: () => void;
  onJoinRoom: (roomId: string) => void;
  onToggleReady: () => void;
  onStartOnlineMatch: () => void;
  onQuitBattle: () => void;
  onRematch: () => void;
  onResultLobby: () => void;
  onToggleMute: () => boolean;
}

function el<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing DOM element #${id}`);
  return node as T;
}

export class UIManager {
  private callbacks: UICallbacks;
  private loadout: RobotLoadout;
  private editingArm: ArmSide = "left";
  private calloutTimeout: number | null = null;
  private vignetteTimeout: number | null = null;

  private screens: Record<ScreenName, HTMLElement>;
  private fxVignette = el<HTMLElement>("fx-vignette");
  private floatingLayer = el<HTMLElement>("floating-layer");
  private calloutBanner = el<HTMLElement>("callout-banner");
  private netBadge = el<HTMLElement>("net-badge");
  private btnMute = el<HTMLButtonElement>("btn-mute");

  constructor(initialLoadout: RobotLoadout, callbacks: UICallbacks) {
    this.loadout = { ...initialLoadout };
    this.callbacks = callbacks;

    this.screens = {
      title: el("screen-title"),
      garage: el("screen-garage"),
      online: el("screen-online"),
      battle: el("screen-battle"),
      result: el("screen-result"),
    };

    this.bindEvents();
    this.renderGarageControls();
    this.updateTitleLoadoutSummary();
  }

  private bindEvents(): void {
    el("btn-go-online").addEventListener("click", () =>
      this.callbacks.onOpenOnline(),
    );
    el("btn-go-garage").addEventListener("click", () =>
      this.callbacks.onOpenGarage(),
    );
    el("btn-garage-back").addEventListener("click", () =>
      this.callbacks.onCloseGarage(),
    );
    el("btn-online-back").addEventListener("click", () =>
      this.callbacks.onCloseOnline(),
    );
    el("btn-lobby-garage").addEventListener("click", () =>
      this.callbacks.onOpenGarage(),
    );

    document.querySelectorAll<HTMLButtonElement>("[data-cpu]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const diff = (btn.dataset.cpu ?? "normal") as CpuDifficulty;
        this.callbacks.onStartCpu(diff);
      });
    });

    el("tab-arm-left").addEventListener("click", () => {
      this.editingArm = "left";
      this.renderGarageControls();
    });
    el("tab-arm-right").addEventListener("click", () => {
      this.editingArm = "right";
      this.renderGarageControls();
    });

    const nameInput = el<HTMLInputElement>("input-player-name");
    nameInput.value = this.loadout.name;
    nameInput.addEventListener("input", () => {
      const cleaned = nameInput.value.trim().toUpperCase().slice(0, 12);
      this.loadout = { ...this.loadout, name: cleaned || "PLAYER" };
      this.callbacks.onLoadoutChange(this.loadout);
      this.updateTitleLoadoutSummary();
    });

    el("btn-create-room").addEventListener("click", () =>
      this.callbacks.onCreateRoom(),
    );

    const roomInput = el<HTMLInputElement>("input-room-id");
    el("btn-join-room").addEventListener("click", () =>
      this.callbacks.onJoinRoom(roomInput.value),
    );
    roomInput.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") {
        this.callbacks.onJoinRoom(roomInput.value);
      }
    });

    el("btn-copy-id").addEventListener("click", () => {
      const code = el("display-room-id").textContent ?? "";
      void navigator.clipboard?.writeText(code);
      this.showCallout("ID COPIED!", "cyan", 1000);
    });

    el("btn-copy-link").addEventListener("click", () => {
      const code = el("display-room-id").textContent ?? "";
      const url = `${window.location.origin}${window.location.pathname}?room=${code}`;
      void navigator.clipboard?.writeText(url);
      this.showCallout("LINK COPIED!", "cyan", 1100);
    });

    el("btn-toggle-ready").addEventListener("click", () =>
      this.callbacks.onToggleReady(),
    );
    el("btn-start-online").addEventListener("click", () =>
      this.callbacks.onStartOnlineMatch(),
    );

    el("btn-battle-quit").addEventListener("click", () =>
      this.callbacks.onQuitBattle(),
    );
    el("btn-rematch").addEventListener("click", () =>
      this.callbacks.onRematch(),
    );
    el("btn-result-lobby").addEventListener("click", () =>
      this.callbacks.onResultLobby(),
    );

    this.btnMute.addEventListener("click", () => {
      const muted = this.callbacks.onToggleMute();
      this.btnMute.textContent = muted ? "🔇" : "🔊";
    });
  }

  public showScreen(name: ScreenName): void {
    for (const [key, section] of Object.entries(this.screens)) {
      section.classList.toggle("hidden", key !== name);
    }
    if (name !== "battle") {
      this.fxVignette.className = "fx-vignette";
    }
  }

  public prefillRoomId(roomId: string): void {
    el<HTMLInputElement>("input-room-id").value = roomId;
  }

  public updateLoadout(loadout: RobotLoadout): void {
    this.loadout = { ...loadout };
    el<HTMLInputElement>("input-player-name").value = loadout.name;
    this.renderGarageControls();
    this.updateTitleLoadoutSummary();
  }

  private updateTitleLoadoutSummary(): void {
    const l = WEAPONS[this.loadout.leftWeapon].name;
    const r = WEAPONS[this.loadout.rightWeapon].name;
    el("title-loadout-summary").innerHTML = `
      <span>機体: <strong>${this.escapeHtml(this.loadout.name)}</strong></span>
      <span>左腕: <strong>${l}</strong></span>
      <span>右腕: <strong>${r}</strong></span>
    `;
  }

  private renderGarageControls(): void {
    el("tab-arm-left").classList.toggle("active", this.editingArm === "left");
    el("tab-arm-right").classList.toggle("active", this.editingArm === "right");
    el("label-left-weapon").textContent =
      WEAPONS[this.loadout.leftWeapon].shortName;
    el("label-right-weapon").textContent =
      WEAPONS[this.loadout.rightWeapon].shortName;

    // Color theme dots
    const picker = el("theme-picker");
    picker.innerHTML = "";
    for (const theme of COLOR_THEME_LIST) {
      const btn = document.createElement("button");
      btn.className = `theme-dot${this.loadout.theme === theme.id ? " active" : ""}`;
      btn.style.background = theme.cssHex;
      btn.title = theme.name;
      btn.addEventListener("click", () => {
        this.loadout = { ...this.loadout, theme: theme.id as ColorThemeId };
        this.callbacks.onLoadoutChange(this.loadout);
        this.renderGarageControls();
      });
      picker.appendChild(btn);
    }

    // Weapon cards
    const grid = el("weapon-grid");
    grid.innerHTML = "";
    const currentWeapon =
      this.editingArm === "left"
        ? this.loadout.leftWeapon
        : this.loadout.rightWeapon;

    for (const w of WEAPON_LIST) {
      const card = document.createElement("button");
      card.className = `weapon-card${w.id === currentWeapon ? " selected" : ""}`;
      const speedScore = Math.round((0.45 / w.windupDuration) * 35);
      card.innerHTML = `
        <div class="weapon-card-head">
          <span class="weapon-card-name">${w.name}</span>
          <span class="weapon-card-tag">${w.shortName}</span>
        </div>
        <div class="weapon-card-desc">${w.description}</div>
        <div class="weapon-stats">
          <span>威力 ${w.maxChargeDamage}</span>
          <span>速度 ${speedScore}</span>
          <span>耐久 ${w.maxHp}</span>
        </div>
      `;
      card.addEventListener("click", () => {
        if (this.editingArm === "left") {
          this.loadout = { ...this.loadout, leftWeapon: w.id as WeaponId };
        } else {
          this.loadout = { ...this.loadout, rightWeapon: w.id as WeaponId };
        }
        this.callbacks.onLoadoutChange(this.loadout);
        this.renderGarageControls();
        this.updateTitleLoadoutSummary();
      });
      grid.appendChild(card);
    }
  }

  // --- Online Lobby Helpers ---
  public setOnlineView(mode: "entry" | "lobby"): void {
    el("online-entry").classList.toggle("hidden", mode !== "entry");
    el("online-lobby").classList.toggle("hidden", mode !== "lobby");
    this.setOnlineError(null);
  }

  public setOnlineError(msg: string | null): void {
    const banner = el("online-error");
    if (!msg) {
      banner.classList.add("hidden");
      banner.textContent = "";
    } else {
      banner.classList.remove("hidden");
      banner.textContent = msg;
    }
  }

  public updateOnlineLobby(params: {
    roomId: string;
    role: "host" | "guest";
    peerConnected: boolean;
    statusText: string;
    localLoadout: RobotLoadout;
    localReady: boolean;
    remoteLoadout: RobotLoadout | null;
    remoteReady: boolean;
  }): void {
    el("display-room-id").textContent = params.roomId;
    el("lobby-status").textContent = params.statusText;

    el("lobby-local-name").textContent = params.localLoadout.name;
    el("lobby-local-weapons").textContent =
      `L: ${WEAPONS[params.localLoadout.leftWeapon].shortName} / R: ${WEAPONS[params.localLoadout.rightWeapon].shortName}`;
    const localReadyEl = el("lobby-local-ready");
    localReadyEl.textContent = params.localReady ? "READY!" : "準備中";
    localReadyEl.classList.toggle("ready", params.localReady);

    el("lobby-remote-name").textContent = params.remoteLoadout
      ? params.remoteLoadout.name
      : "---";
    el("lobby-remote-weapons").textContent = params.remoteLoadout
      ? `L: ${WEAPONS[params.remoteLoadout.leftWeapon].shortName} / R: ${WEAPONS[params.remoteLoadout.rightWeapon].shortName}`
      : "接続待ち";
    const remoteReadyEl = el("lobby-remote-ready");
    remoteReadyEl.textContent = !params.peerConnected
      ? "未接続"
      : params.remoteReady
        ? "READY!"
        : "準備中";
    remoteReadyEl.classList.toggle(
      "ready",
      params.peerConnected && params.remoteReady,
    );

    const readyBtn = el<HTMLButtonElement>("btn-toggle-ready");
    readyBtn.disabled = !params.peerConnected;
    readyBtn.textContent = params.localReady ? "準備キャンセル" : "準備OK";

    const startBtn = el<HTMLButtonElement>("btn-start-online");
    startBtn.classList.toggle("hidden", params.role !== "host");
    startBtn.disabled = !(
      params.peerConnected &&
      params.localReady &&
      params.remoteReady
    );
  }

  public updateNetBadge(
    visible: boolean,
    mode: TransportMode,
    rttMs: number,
  ): void {
    if (!visible) {
      this.netBadge.classList.add("hidden");
      return;
    }
    this.netBadge.classList.remove("hidden");
    this.netBadge.classList.remove("webrtc", "relay");
    if (mode === "webrtc") {
      this.netBadge.classList.add("webrtc");
      this.netBadge.textContent = `WebRTC P2P • ${rttMs || "--"}ms`;
    } else if (mode === "ws-relay") {
      this.netBadge.classList.add("relay");
      this.netBadge.textContent = `WS Relay • ${rttMs || "--"}ms`;
    } else {
      this.netBadge.textContent = "接続中...";
    }
  }

  // --- Battle HUD ---
  public updateBattleHud(
    snapshot: BattleSnapshot,
    localId: 0 | 1,
    aimZone: TargetZone,
    holding: boolean,
  ): void {
    const oppId: 0 | 1 = localId === 0 ? 1 : 0;
    const self = snapshot.fighters[localId];
    const opp = snapshot.fighters[oppId];

    // Countdown
    const cdEl = el("hud-countdown");
    if (snapshot.phase === "countdown") {
      cdEl.classList.remove("hidden");
      const n = Math.ceil(snapshot.countdown);
      cdEl.textContent = n > 0 ? String(n) : "FIGHT!";
    } else {
      cdEl.classList.add("hidden");
    }

    // Opponent bars
    el("hud-opp-name").textContent = opp.loadout.name;
    el("hud-opp-hp-text").textContent = `${opp.headHp} / ${opp.maxHeadHp}`;
    el("hud-opp-head-fill").style.width =
      `${(opp.headHp / opp.maxHeadHp) * 100}%`;

    this.updateArmBar(
      "hud-opp-rarm",
      "R",
      opp.rightArm.weaponId,
      opp.rightArm.hp,
      opp.rightArm.maxHp,
      opp.rightArm.broken,
      false,
    );
    this.updateArmBar(
      "hud-opp-larm",
      "L",
      opp.leftArm.weaponId,
      opp.leftArm.hp,
      opp.leftArm.maxHp,
      opp.leftArm.broken,
      false,
    );

    // Self bars
    el("hud-self-name").textContent = self.loadout.name;
    el("hud-self-hp-text").textContent = `${self.headHp} / ${self.maxHeadHp}`;
    el("hud-self-head-fill").style.width =
      `${(self.headHp / self.maxHeadHp) * 100}%`;

    this.updateArmBar(
      "hud-self-larm",
      "L",
      self.leftArm.weaponId,
      self.leftArm.hp,
      self.leftArm.maxHp,
      self.leftArm.broken,
      self.activeArm === "left" && !self.leftArm.broken,
    );
    this.updateArmBar(
      "hud-self-rarm",
      "R",
      self.rightArm.weaponId,
      self.rightArm.hp,
      self.rightArm.maxHp,
      self.rightArm.broken,
      self.activeArm === "right" && !self.rightArm.broken,
    );

    // Active arm charge bar
    const chargingArm =
      self.leftArm.phase === "charging"
        ? self.leftArm
        : self.rightArm.phase === "charging"
          ? self.rightArm
          : null;
    el("hud-charge-fill").style.width = `${(chargingArm?.charge ?? 0) * 100}%`;

    // Aim indicator pill
    const aimPill = el("hud-aim-pill");
    if (holding && snapshot.phase === "fighting") {
      aimPill.classList.remove("hidden");
      const label =
        aimZone === "rightArm"
          ? "狙い: 相手の右腕 (ARM)"
          : aimZone === "leftArm"
            ? "狙い: 相手の左腕 (ARM)"
            : "狙い: 顔面 (HEAD)";
      aimPill.textContent =
        self.justDodgeBuffTimer > 0 ? `⚡ COUNTER • ${label}` : label;
    } else if (self.justDodgeBuffTimer > 0) {
      aimPill.classList.remove("hidden");
      aimPill.textContent = "⚡ JUST DODGE COUNTER CHANCE!";
    } else if (self.leftArm.broken && self.rightArm.broken) {
      aimPill.classList.remove("hidden");
      aimPill.textContent = `⚠ 両腕破壊！緊急修復まで ${Math.max(0, self.bothArmsBrokenTimer).toFixed(1)}s`;
    } else {
      aimPill.classList.add("hidden");
    }

    // Slow-mo vignette
    if (snapshot.slowMo.active && snapshot.slowMo.reason === "just_dodge") {
      this.fxVignette.className = "fx-vignette just-dodge";
    } else if (snapshot.phase === "ko_slowmo") {
      this.fxVignette.className = "fx-vignette ko-flash";
    } else if (!this.vignetteTimeout) {
      this.fxVignette.className = "fx-vignette";
    }
  }

  private updateArmBar(
    prefix: string,
    sideLabel: string,
    weaponId: WeaponId,
    hp: number,
    maxHp: number,
    broken: boolean,
    isActive: boolean,
  ): void {
    const box = el(`${prefix}-box`);
    box.classList.toggle("broken", broken);
    box.classList.toggle("active-arm", isActive);
    el(`${prefix}-label`).textContent = broken
      ? `${sideLabel}: BROKEN!`
      : `${sideLabel}: ${WEAPONS[weaponId].shortName}`;
    el(`${prefix}-fill`).style.width = `${broken ? 0 : (hp / maxHp) * 100}%`;
  }

  public flashDangerHit(): void {
    this.fxVignette.className = "fx-vignette danger-hit";
    if (this.vignetteTimeout) clearTimeout(this.vignetteTimeout);
    this.vignetteTimeout = window.setTimeout(() => {
      this.vignetteTimeout = null;
      this.fxVignette.className = "fx-vignette";
    }, 180);
  }

  public showCallout(
    text: string,
    style: "cyan" | "red" | "gold",
    durationMs = 1100,
  ): void {
    this.calloutBanner.textContent = text;
    this.calloutBanner.className = `callout-banner ${style}`;
    if (this.calloutTimeout) clearTimeout(this.calloutTimeout);
    this.calloutTimeout = window.setTimeout(() => {
      this.calloutBanner.classList.add("hidden");
      this.calloutTimeout = null;
    }, durationMs);
  }

  public spawnFloatingText(
    x: number,
    y: number,
    text: string,
    variant: "normal" | "counter" | "blocked" | "arm",
  ): void {
    const div = document.createElement("div");
    div.className = `float-dmg ${variant}`;
    div.textContent = text;
    div.style.left = `${x}px`;
    div.style.top = `${y}px`;
    this.floatingLayer.appendChild(div);
    window.setTimeout(() => div.remove(), 900);
  }

  public showResult(params: {
    won: boolean;
    elapsed: number;
    justDodges: number;
    armsBroken: number;
    isOnline: boolean;
  }): void {
    this.showScreen("result");
    const title = el("result-title");
    title.textContent = params.won ? "YOU WIN!" : "YOU LOSE...";
    title.className = `result-title ${params.won ? "win" : "lose"}`;
    el("result-badge").textContent = params.won ? "K.O. VICTORY" : "KNOCKED OUT";

    el("result-stats").innerHTML = `
      <div class="stat-box">
        <div class="stat-val">${params.elapsed.toFixed(1)}s</div>
        <div class="stat-lbl">試合時間</div>
      </div>
      <div class="stat-box">
        <div class="stat-val">${params.justDodges}</div>
        <div class="stat-lbl">ジャスト回避</div>
      </div>
      <div class="stat-box">
        <div class="stat-val">${params.armsBroken}</div>
        <div class="stat-lbl">部位破壊</div>
      </div>
    `;

    el("btn-result-lobby").textContent = params.isOnline
      ? "ルームへ戻る"
      : "タイトルへ戻る";
    this.setRematchStatus(null);
  }

  public setRematchStatus(text: string | null): void {
    const status = el("rematch-status");
    if (!text) {
      status.classList.add("hidden");
      status.textContent = "";
    } else {
      status.classList.remove("hidden");
      status.textContent = text;
    }
  }

  private escapeHtml(str: string): string {
    return str
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }
}
