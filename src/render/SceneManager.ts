import * as THREE from "three";
import type {
  BattleSnapshot,
  RobotLoadout,
  TargetZone,
} from "../../shared/types";
import { COLOR_THEMES, WEAPONS } from "../../shared/weapons";
import { EffectsManager } from "./EffectsManager";
import { RobotMesh } from "./RobotMesh";

export type CameraMode = "garage" | "battle";

export class SceneManager {
  public readonly scene = new THREE.Scene();
  public readonly camera: THREE.PerspectiveCamera;
  public readonly renderer: THREE.WebGLRenderer;
  public readonly effects: EffectsManager;

  public localRobot: RobotMesh;
  public opponentRobot: RobotMesh;

  private reticleGroup = new THREE.Group();
  private reticleRing: THREE.Mesh;
  private reticleInner: THREE.Mesh;
  private shakeIntensity = 0;
  private koOrbitAngle = 0;
  private garageAngle = 0.45;
  private clockTime = 0;
  private slowMoBlend = 0;
  private container: HTMLElement;

  constructor(container: HTMLElement, initialLoadout: RobotLoadout) {
    this.container = container;
    this.scene.background = new THREE.Color(0x0b1020);
    this.scene.fog = new THREE.FogExp2(0x0b1020, 0.032);

    this.camera = new THREE.PerspectiveCamera(
      54,
      Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight),
      0.1,
      80,
    );

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: "high-performance",
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(container.clientWidth, container.clientHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    container.appendChild(this.renderer.domElement);

    this.buildLighting();
    this.buildArena();

    this.effects = new EffectsManager(this.scene);

    // Local player robot (at +Z facing -Z in battle, or centered in garage)
    this.localRobot = new RobotMesh(initialLoadout, false);
    this.scene.add(this.localRobot.root);

    // Opponent robot (at -Z facing +Z toward player)
    this.opponentRobot = new RobotMesh(initialLoadout, false);
    this.opponentRobot.root.position.set(0, 0, -1.75);
    this.opponentRobot.root.rotation.y = 0;
    this.opponentRobot.root.visible = false;
    this.scene.add(this.opponentRobot.root);

    // 3D Target Aim Reticle
    const ringGeo = new THREE.RingGeometry(0.32, 0.40, 24);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xffd166,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.9,
      depthTest: false,
    });
    this.reticleRing = new THREE.Mesh(ringGeo, ringMat);

    const innerGeo = new THREE.RingGeometry(0.08, 0.14, 16);
    const innerMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.95,
      depthTest: false,
    });
    this.reticleInner = new THREE.Mesh(innerGeo, innerMat);

    this.reticleGroup.add(this.reticleRing);
    this.reticleGroup.add(this.reticleInner);
    this.reticleGroup.visible = false;
    this.reticleGroup.renderOrder = 999;
    this.scene.add(this.reticleGroup);

    window.addEventListener("resize", this.handleResize);
    this.handleResize();
    this.setMode("garage");
  }

  private buildLighting(): void {
    const hemi = new THREE.HemisphereLight(0xa5d8ff, 0x1e1b4b, 0.78);
    this.scene.add(hemi);

    const key = new THREE.DirectionalLight(0xfff5e4, 1.55);
    key.position.set(4.5, 9.5, 6.5);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.near = 1;
    key.shadow.camera.far = 25;
    const d = 7;
    key.shadow.camera.left = -d;
    key.shadow.camera.right = d;
    key.shadow.camera.top = d;
    key.shadow.camera.bottom = -d;
    this.scene.add(key);

    const rimCyan = new THREE.PointLight(0x00f5d4, 2.2, 18);
    rimCyan.position.set(-5.5, 4.5, -4.5);
    this.scene.add(rimCyan);

    const rimMagenta = new THREE.PointLight(0xf72585, 1.8, 18);
    rimMagenta.position.set(5.5, 4.2, -3.5);
    this.scene.add(rimMagenta);
  }

  private buildArena(): void {
    // Ring mat platform
    const ringMat = new THREE.Mesh(
      new THREE.BoxGeometry(10.5, 0.6, 10.5),
      new THREE.MeshStandardMaterial({
        color: 0x16213e,
        roughness: 0.45,
        metalness: 0.3,
      }),
    );
    ringMat.position.set(0, -0.3, 0);
    ringMat.receiveShadow = true;
    this.scene.add(ringMat);

    // Glowing center boxing square markings
    const grid = new THREE.GridHelper(10, 10, 0x00f5d4, 0x263859);
    grid.position.y = 0.01;
    this.scene.add(grid);

    const centerRing = new THREE.Mesh(
      new THREE.RingGeometry(1.9, 2.08, 40),
      new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.45,
      }),
    );
    centerRing.rotation.x = -Math.PI / 2;
    centerRing.position.y = 0.015;
    this.scene.add(centerRing);

    // 4 Corner Posts + Neon Boxing Ropes
    const postPositions = [
      [-5, -5],
      [5, -5],
      [5, 5],
      [-5, 5],
    ];
    const postColors = [0xe63946, 0x38bdf8, 0x38bdf8, 0xe63946];

    postPositions.forEach(([x, z], idx) => {
      const post = new THREE.Mesh(
        new THREE.BoxGeometry(0.45, 2.6, 0.45),
        new THREE.MeshStandardMaterial({
          color: postColors[idx],
          metalness: 0.5,
          roughness: 0.3,
        }),
      );
      post.position.set(x, 1.3, z);
      post.castShadow = true;
      this.scene.add(post);

      const cap = new THREE.Mesh(
        new THREE.BoxGeometry(0.54, 0.2, 0.54),
        new THREE.MeshStandardMaterial({
          color: 0xffffff,
          emissive: postColors[idx],
          emissiveIntensity: 0.9,
        }),
      );
      cap.position.set(x, 2.65, z);
      this.scene.add(cap);
    });

    const ropeHeights = [0.75, 1.45, 2.15];
    const ropeMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x38bdf8,
      emissiveIntensity: 0.55,
      roughness: 0.25,
    });

    for (const y of ropeHeights) {
      // Back & front ropes
      for (const z of [-5, 5]) {
        const rope = new THREE.Mesh(
          new THREE.BoxGeometry(10, 0.07, 0.07),
          ropeMat,
        );
        rope.position.set(0, y, z);
        this.scene.add(rope);
      }
      // Left & right ropes
      for (const x of [-5, 5]) {
        const rope = new THREE.Mesh(
          new THREE.BoxGeometry(0.07, 0.07, 10),
          ropeMat,
        );
        rope.position.set(x, y, 0);
        this.scene.add(rope);
      }
    }

    // Floating background voxel stadium blocks for depth
    const bgMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.7,
      metalness: 0.2,
    });
    for (let i = 0; i < 18; i++) {
      const angle = (i / 18) * Math.PI * 2;
      const dist = 14 + (i % 3) * 3;
      const h = 3 + (i % 5) * 2.2;
      const pillar = new THREE.Mesh(
        new THREE.BoxGeometry(1.6, h, 1.6),
        bgMat,
      );
      pillar.position.set(
        Math.cos(angle) * dist,
        h * 0.5 - 2,
        Math.sin(angle) * dist,
      );
      this.scene.add(pillar);
    }
  }

  public setMode(mode: CameraMode): void {
    this.koOrbitAngle = 0;
    if (mode === "garage") {
      this.localRobot.setFirstPerson(false);
      this.localRobot.root.position.set(0, 0, 0);
      this.localRobot.root.rotation.set(0, 0, 0);
      this.localRobot.upperBody.position.set(0, 1.05, 0);
      this.localRobot.upperBody.rotation.set(0, 0, 0);
      this.opponentRobot.root.visible = false;
      this.reticleGroup.visible = false;
    } else {
      // Battle mode: local robot in foreground facing -Z, opponent at -Z facing +Z
      this.localRobot.setFirstPerson(true);
      this.localRobot.root.position.set(0, 0, 1.95);
      this.localRobot.root.rotation.set(0, Math.PI, 0);

      this.opponentRobot.setFirstPerson(false);
      this.opponentRobot.root.position.set(0, 0, -1.75);
      this.opponentRobot.root.rotation.set(0, 0, 0);
      this.opponentRobot.root.visible = true;
    }
    this.handleResize();
  }

  public setGarageLoadout(loadout: RobotLoadout): void {
    this.localRobot.rebuild(loadout);
  }

  public addShake(amount: number): void {
    this.shakeIntensity = Math.min(0.65, Math.max(this.shakeIntensity, amount));
  }

  public spawnHitEffect(
    defenderIsLocal: boolean,
    target: TargetZone,
    weaponColor: number,
    defenderThemeColor: number,
    isHeavy: boolean,
  ): void {
    const mesh = defenderIsLocal ? this.localRobot : this.opponentRobot;
    const pos = mesh.getWorldTargetPosition(target);
    this.effects.spawnBlockBurst(
      pos,
      [weaponColor, defenderThemeColor, 0xffffff],
      isHeavy ? 18 : 10,
      {
        speed: isHeavy ? 8.2 : 5.6,
        sizeMin: 0.09,
        sizeMax: isHeavy ? 0.24 : 0.17,
      },
    );
    this.effects.spawnShockRing(
      pos,
      isHeavy ? 0xffd166 : weaponColor,
      isHeavy ? 4.2 : 2.6,
      0.28,
    );
  }

  public spawnArmBreakEffect(
    victimIsLocal: boolean,
    armSide: "left" | "right",
    themeId: keyof typeof COLOR_THEMES,
    weaponId: keyof typeof WEAPONS,
  ): void {
    const mesh = victimIsLocal ? this.localRobot : this.opponentRobot;
    const zone: TargetZone = armSide === "left" ? "leftArm" : "rightArm";
    const pos = mesh.getWorldTargetPosition(zone);
    const theme = COLOR_THEMES[themeId];
    const weapon = WEAPONS[weaponId];

    this.effects.spawnBlockBurst(
      pos,
      [theme.primary, theme.secondary, weapon.accentColor, 0xffffff],
      30,
      {
        speed: 9.2,
        sizeMin: 0.14,
        sizeMax: 0.34,
        upBias: 4.8,
        life: 1.9,
      },
    );
    this.effects.spawnShockRing(pos, 0xff4d6d, 5.4, 0.45);
    this.addShake(0.45);
  }

  public spawnKoEffect(
    loserIsLocal: boolean,
    themeId: keyof typeof COLOR_THEMES,
  ): void {
    const mesh = loserIsLocal ? this.localRobot : this.opponentRobot;
    const pos = mesh.getWorldTargetPosition("head");
    const theme = COLOR_THEMES[themeId];

    this.effects.spawnBlockBurst(
      pos,
      [theme.primary, theme.accent, theme.visor, 0xffffff],
      48,
      {
        speed: 10.5,
        sizeMin: 0.14,
        sizeMax: 0.36,
        upBias: 6.2,
        life: 2.8,
      },
    );
    this.effects.spawnShockRing(pos, 0xffd166, 7.5, 0.7);
    this.addShake(0.6);
  }

  public spawnJustDodgeEffect(dodgerIsLocal: boolean): void {
    const mesh = dodgerIsLocal ? this.localRobot : this.opponentRobot;
    const pos = mesh.getWorldTargetPosition("head");
    this.effects.spawnShockRing(pos, 0x00f5d4, 5.2, 0.45);
  }

  public renderGarage(dt: number): void {
    this.clockTime += dt;
    this.garageAngle += dt * 0.42;

    this.localRobot.root.rotation.y = Math.sin(this.garageAngle) * 0.75;
    this.localRobot.upperBody.position.y =
      1.05 + Math.sin(this.clockTime * 3.2) * 0.04;

    const isPortrait =
      this.container.clientHeight > this.container.clientWidth;
    const camZ = isPortrait ? 6.2 : 4.9;
    const camY = isPortrait ? 2.15 : 2.05;

    this.camera.fov = isPortrait ? 52 : 46;
    this.camera.updateProjectionMatrix();
    this.camera.position.set(0, camY, camZ);
    this.camera.lookAt(0, 1.35, 0);

    this.effects.update(dt, this.camera);
    this.renderer.render(this.scene, this.camera);
  }

  public renderBattle(
    dt: number,
    snapshot: BattleSnapshot,
    localId: 0 | 1,
    aimZone: TargetZone,
    isHolding: boolean,
  ): void {
    const worldScale = snapshot.slowMo.active ? snapshot.slowMo.timeScale : 1;
    this.clockTime += dt * worldScale;

    const opponentId: 0 | 1 = localId === 0 ? 1 : 0;
    const localFighter = snapshot.fighters[localId];
    const oppFighter = snapshot.fighters[opponentId];

    const localKo =
      (snapshot.phase === "ko_slowmo" || snapshot.phase === "finished") &&
      snapshot.winner === opponentId;
    const oppKo =
      (snapshot.phase === "ko_slowmo" || snapshot.phase === "finished") &&
      snapshot.winner === localId;

    this.localRobot.syncFromState(localFighter, this.clockTime, localKo);
    this.opponentRobot.syncFromState(oppFighter, this.clockTime, oppKo);

    // Update target reticle on opponent
    const showReticle =
      snapshot.phase === "fighting" && (isHolding || localFighter.justDodgeBuffTimer > 0);
    this.reticleGroup.visible = showReticle;
    if (showReticle) {
      let resolvedZone = aimZone;
      if (
        (resolvedZone === "leftArm" && oppFighter.leftArm.broken) ||
        (resolvedZone === "rightArm" && oppFighter.rightArm.broken)
      ) {
        resolvedZone = "head";
      }
      const targetPos = this.opponentRobot.getWorldTargetPosition(resolvedZone);
      targetPos.z += 0.38;
      this.reticleGroup.position.lerp(targetPos, 1 - Math.exp(-22 * dt));
      this.reticleGroup.quaternion.copy(this.camera.quaternion);
      this.reticleRing.rotation.z += dt * 3.2;

      const isCounter = localFighter.justDodgeBuffTimer > 0;
      (this.reticleRing.material as THREE.MeshBasicMaterial).color.setHex(
        isCounter ? 0x00f5d4 : resolvedZone === "head" ? 0xff4d6d : 0xffd166,
      );
      const pulse = 1 + Math.sin(this.clockTime * 16) * 0.08;
      this.reticleGroup.scale.setScalar(pulse);
    }

    // Camera choreography
    const isPortrait =
      this.container.clientHeight > this.container.clientWidth;
    const baseFov = isPortrait ? 64 : 52;
    const wantSlowZoom =
      snapshot.slowMo.active && snapshot.slowMo.reason === "just_dodge" ? 1 : 0;
    this.slowMoBlend += (wantSlowZoom - this.slowMoBlend) * Math.min(1, dt * 10);

    this.camera.fov = baseFov - this.slowMoBlend * 7;
    this.camera.updateProjectionMatrix();

    // Decay camera shake
    this.shakeIntensity = Math.max(0, this.shakeIntensity - dt * 2.2);
    const sx = (Math.random() - 0.5) * this.shakeIntensity;
    const sy = (Math.random() - 0.5) * this.shakeIntensity;

    if (snapshot.phase === "ko_slowmo" || snapshot.phase === "finished") {
      // Dramatic sweeping KO camera around the defeated robot!
      this.koOrbitAngle += dt * 0.85;
      const focusMesh = oppKo ? this.opponentRobot : this.localRobot;
      const focusPos = focusMesh.root.position.clone().add(new THREE.Vector3(0, 1.5, 0));
      const radius = isPortrait ? 4.8 : 3.9;
      this.camera.position.set(
        focusPos.x + Math.sin(this.koOrbitAngle) * radius + sx,
        2.15 + Math.sin(this.koOrbitAngle * 0.7) * 0.35 + sy,
        focusPos.z + Math.cos(this.koOrbitAngle) * radius,
      );
      this.camera.lookAt(focusPos);
    } else {
      // Over-the-shoulder boxing camera synced to local player's sway
      // Local robot is rotated Y=PI, so local sway -1 (left) -> world -X (screen left!)
      const swayWorldX = localFighter.sway * 1.15;
      const camZ = isPortrait ? 4.35 : 3.75;
      const camY = isPortrait ? 2.28 : 2.18;

      this.camera.position.set(
        swayWorldX * 0.92 + sx,
        camY - Math.abs(localFighter.sway) * 0.1 + sy,
        camZ - this.slowMoBlend * 0.35,
      );
      this.camera.lookAt(swayWorldX * 0.25, 1.58, -1.75);
      this.camera.rotation.z = -localFighter.sway * 0.085;
    }

    this.effects.update(dt * Math.max(0.18, worldScale), this.camera);
    this.renderer.render(this.scene, this.camera);
  }

  public projectToScreen(worldPos: THREE.Vector3): { x: number; y: number } {
    const v = worldPos.clone().project(this.camera);
    return {
      x: (v.x * 0.5 + 0.5) * this.container.clientWidth,
      y: (-v.y * 0.5 + 0.5) * this.container.clientHeight,
    };
  }

  private handleResize = (): void => {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  };

  public dispose(): void {
    window.removeEventListener("resize", this.handleResize);
    this.effects.clear();
    this.renderer.dispose();
  }
}
