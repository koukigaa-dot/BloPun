import * as THREE from "three";
import type {
  BattleSnapshot,
  RobotLoadout,
  TargetZone,
} from "../../shared/types";
import { COLOR_THEMES, WEAPONS } from "../../shared/weapons";
import { EffectsManager } from "./EffectsManager";
import { RobotMesh, type BodyStyle } from "./RobotMesh";

export type CameraMode = "garage" | "battle";

function createArenaTileTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    // Dark beveled tile seam matching original Block Puncher circular arena
    ctx.fillStyle = "#191b22";
    ctx.fillRect(0, 0, size, size);

    ctx.fillStyle = "#2d303a";
    ctx.fillRect(6, 6, size - 12, size - 12);

    const grad = ctx.createLinearGradient(10, 10, size - 10, size - 10);
    grad.addColorStop(0, "#3d414e");
    grad.addColorStop(0.65, "#323642");
    grad.addColorStop(1, "#272a34");
    ctx.fillStyle = grad;
    ctx.fillRect(10, 10, size - 20, size - 20);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(9, 9);
  tex.anisotropy = 8;
  return tex;
}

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
    // Matte dark charcoal studio background so vibrant yellow/magenta/red voxels pop!
    this.scene.background = new THREE.Color(0x23242b);
    this.scene.fog = new THREE.FogExp2(0x23242b, 0.024);

    this.camera = new THREE.PerspectiveCamera(
      50,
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
    this.renderer.toneMappingExposure = 1.14;
    container.appendChild(this.renderer.domElement);

    this.buildLighting();
    this.buildArena();

    this.effects = new EffectsManager(this.scene);

    // Local player robot (iconic cat-ear T-voxel)
    this.localRobot = new RobotMesh(initialLoadout, false, "catT");
    this.scene.add(this.localRobot.root);

    // Opponent robot
    this.opponentRobot = new RobotMesh(initialLoadout, false, "catT");
    this.opponentRobot.root.position.set(0, 0, -1.45);
    this.opponentRobot.root.rotation.y = 0;
    this.opponentRobot.root.visible = false;
    this.scene.add(this.opponentRobot.root);

    // 3D Target Aim Reticle
    const ringGeo = new THREE.RingGeometry(0.30, 0.38, 24);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xffd166,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.9,
      depthTest: false,
    });
    this.reticleRing = new THREE.Mesh(ringGeo, ringMat);

    const innerGeo = new THREE.RingGeometry(0.07, 0.13, 16);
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
    // Clean neutral studio lighting so single-color toy voxels keep pure vivid hues
    const hemi = new THREE.HemisphereLight(0xf1f5ff, 0x1b1c24, 0.92);
    this.scene.add(hemi);

    // Overhead spotlight key light matching Block Puncher arena highlight
    const key = new THREE.DirectionalLight(0xfffaf0, 1.65);
    key.position.set(2.8, 10.5, 4.5);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.near = 1;
    key.shadow.camera.far = 25;
    const d = 6.5;
    key.shadow.camera.left = -d;
    key.shadow.camera.right = d;
    key.shadow.camera.top = d;
    key.shadow.camera.bottom = -d;
    key.shadow.bias = -0.0008;
    this.scene.add(key);

    // Subtle cool back rim to separate voxel silhouettes from charcoal studio backdrop
    const backRim = new THREE.DirectionalLight(0xdce7ff, 0.65);
    backRim.position.set(-4.0, 5.2, -6.5);
    this.scene.add(backRim);

    // Soft overhead pool point light for glossy specular sheen on dark floor tiles
    const topSpot = new THREE.PointLight(0xffffff, 1.4, 16, 1.4);
    topSpot.position.set(0, 6.2, 0.2);
    this.scene.add(topSpot);
  }

  private buildArena(): void {
    const tileTex = createArenaTileTexture();

    // Elevated circular dark-slate tiled platform (signature Block Puncher arena!)
    const topDisk = new THREE.Mesh(
      new THREE.CylinderGeometry(4.5, 4.5, 0.14, 36),
      new THREE.MeshStandardMaterial({
        map: tileTex,
        color: 0xffffff,
        roughness: 0.42,
        metalness: 0.18,
      }),
    );
    topDisk.position.set(0, -0.07, 0);
    topDisk.receiveShadow = true;
    this.scene.add(topDisk);

    // Segmented dark pedestal sides beneath the circular floor
    const pedestal = new THREE.Mesh(
      new THREE.CylinderGeometry(4.54, 4.78, 2.2, 24),
      new THREE.MeshStandardMaterial({
        color: 0x1b1d24,
        roughness: 0.68,
        metalness: 0.14,
        flatShading: true,
      }),
    );
    pedestal.position.set(0, -1.24, 0);
    pedestal.receiveShadow = true;
    this.scene.add(pedestal);

    // Subtle dark outer rim ring
    const rim = new THREE.Mesh(
      new THREE.TorusGeometry(4.52, 0.085, 10, 36),
      new THREE.MeshStandardMaterial({
        color: 0x2e313d,
        roughness: 0.45,
        metalness: 0.25,
      }),
    );
    rim.rotation.x = Math.PI / 2;
    rim.position.set(0, -0.02, 0);
    this.scene.add(rim);

    // Subtle matte studio cylinder wall in the far background for depth gradient
    const backdrop = new THREE.Mesh(
      new THREE.CylinderGeometry(24, 24, 28, 32, 1, true),
      new THREE.MeshStandardMaterial({
        color: 0x262830,
        roughness: 0.95,
        metalness: 0.0,
        side: THREE.BackSide,
      }),
    );
    backdrop.position.set(0, 6, 0);
    this.scene.add(backdrop);
  }

  public setMode(mode: CameraMode): void {
    this.koOrbitAngle = 0;
    if (mode === "garage") {
      this.localRobot.setFirstPerson(false);
      this.localRobot.setBodyStyle("catT");
      this.localRobot.root.position.set(0, 0, 0);
      this.localRobot.root.rotation.set(0, 0, 0);
      this.opponentRobot.root.visible = false;
      this.reticleGroup.visible = false;
    } else {
      // Battle mode: 3rd-person over-the-back view just like original Block Puncher!
      // Local fighter stands in foreground facing -Z; opponent faces +Z
      this.localRobot.setFirstPerson(false);
      this.localRobot.setBodyStyle("catT");
      this.localRobot.root.position.set(0, 0, 1.55);
      this.localRobot.root.rotation.set(0, Math.PI, 0);

      this.opponentRobot.setFirstPerson(false);
      this.opponentRobot.root.position.set(0, 0, -1.45);
      this.opponentRobot.root.rotation.set(0, 0, 0);
      this.opponentRobot.root.visible = true;
    }
    this.handleResize();
  }

  public setOpponentBodyStyle(style: BodyStyle): void {
    this.opponentRobot.setBodyStyle(style);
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
      [defenderThemeColor, defenderThemeColor, weaponColor, 0xffffff],
      isHeavy ? 22 : 12,
      {
        speed: isHeavy ? 7.8 : 5.4,
        sizeMin: 0.08,
        sizeMax: isHeavy ? 0.16 : 0.13,
      },
    );
    this.effects.spawnFlashBurst(
      pos,
      isHeavy ? 0xffe44d : weaponColor,
      isHeavy ? 2.8 : 1.9,
      isHeavy ? 0.28 : 0.2,
    );
    this.effects.spawnShockRing(
      pos,
      isHeavy ? 0xffd166 : weaponColor,
      isHeavy ? 3.8 : 2.4,
      0.26,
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
      [theme.primary, theme.accent, weapon.accentColor, 0xffffff],
      34,
      {
        speed: 8.8,
        sizeMin: 0.09,
        sizeMax: 0.18,
        upBias: 4.8,
        life: 1.8,
      },
    );
    this.effects.spawnFlashBurst(pos, weapon.accentColor, 3.4, 0.35);
    this.effects.spawnShockRing(pos, 0xff4d6d, 5.0, 0.42);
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
      [theme.primary, theme.primary, theme.accent, 0xffffff],
      56,
      {
        speed: 10.2,
        sizeMin: 0.09,
        sizeMax: 0.18,
        upBias: 6.2,
        life: 2.6,
      },
    );
    this.effects.spawnFlashBurst(pos, 0xffe44d, 4.8, 0.55);
    this.effects.spawnShockRing(pos, 0xffd166, 7.2, 0.68);
    this.addShake(0.6);
  }

  public spawnJustDodgeEffect(dodgerIsLocal: boolean): void {
    const mesh = dodgerIsLocal ? this.localRobot : this.opponentRobot;
    const pos = mesh.getWorldTargetPosition("head");
    this.effects.spawnFlashBurst(pos, 0x00f5d4, 2.8, 0.32);
    this.effects.spawnShockRing(pos, 0x00f5d4, 5.0, 0.45);
  }

  public renderGarage(dt: number): void {
    this.clockTime += dt;
    this.garageAngle += dt * 0.42;

    this.localRobot.root.rotation.y = Math.sin(this.garageAngle) * 0.72;
    this.localRobot.animateGarageIdle(this.clockTime);

    const isPortrait =
      this.container.clientHeight > this.container.clientWidth;
    const camZ = isPortrait ? 6.4 : 5.25;
    const camY = isPortrait ? 2.15 : 2.0;

    this.camera.fov = isPortrait ? 52 : 45;
    this.camera.updateProjectionMatrix();
    this.camera.position.set(0, camY, camZ);
    // Look slightly lower so full spider-leg feet sit cleanly above the bottom garage panel
    this.camera.lookAt(0, isPortrait ? 0.55 : 0.72, 0);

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

    // Emit tumbling voxel cubes directly from every cell that just shattered!
    const localBroken = this.localRobot.consumeBrokenVoxelPositions();
    if (localBroken.length > 0) {
      const theme = COLOR_THEMES[localFighter.loadout.theme];
      this.effects.spawnVoxelScatter(localBroken, theme.primary, theme.accent);
    }
    const oppBroken = this.opponentRobot.consumeBrokenVoxelPositions();
    if (oppBroken.length > 0) {
      const theme = COLOR_THEMES[oppFighter.loadout.theme];
      this.effects.spawnVoxelScatter(oppBroken, theme.primary, theme.accent);
    }

    // Update target reticle on opponent
    const showReticle =
      snapshot.phase === "fighting" &&
      (isHolding || localFighter.justDodgeBuffTimer > 0);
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
      targetPos.z += 0.34;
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
    const baseFov = isPortrait ? 58 : 48;
    const wantSlowZoom =
      snapshot.slowMo.active && snapshot.slowMo.reason === "just_dodge" ? 1 : 0;
    this.slowMoBlend +=
      (wantSlowZoom - this.slowMoBlend) * Math.min(1, dt * 10);

    this.camera.fov = baseFov - this.slowMoBlend * 6;
    this.camera.updateProjectionMatrix();

    // Decay camera shake
    this.shakeIntensity = Math.max(0, this.shakeIntensity - dt * 2.2);
    const sx = (Math.random() - 0.5) * this.shakeIntensity;
    const sy = (Math.random() - 0.5) * this.shakeIntensity;

    if (snapshot.phase === "ko_slowmo" || snapshot.phase === "finished") {
      // Dramatic sweeping KO camera around the defeated voxel robot!
      this.koOrbitAngle += dt * 0.85;
      const focusMesh = oppKo ? this.opponentRobot : this.localRobot;
      const focusPos = focusMesh.root.position
        .clone()
        .add(new THREE.Vector3(0, 1.35, 0));
      const radius = isPortrait ? 4.8 : 3.9;
      this.camera.position.set(
        focusPos.x + Math.sin(this.koOrbitAngle) * radius + sx,
        2.35 + Math.sin(this.koOrbitAngle * 0.7) * 0.35 + sy,
        focusPos.z + Math.cos(this.koOrbitAngle) * radius,
      );
      this.camera.lookAt(focusPos);
    } else {
      // High 3rd-person over-the-back boxing camera matching original Block Puncher!
      // Shows player's golden T-voxel back + full spider legs cleanly above bottom HUD, opponent unobstructed above.
      const swayWorldX = localFighter.sway * 1.12;
      const camZ = isPortrait ? 5.85 : 5.25;
      const camY = isPortrait ? 4.35 : 3.92;

      this.camera.position.set(
        swayWorldX * 0.42 + sx,
        camY - Math.abs(localFighter.sway) * 0.08 + sy,
        camZ - this.slowMoBlend * 0.38,
      );
      this.camera.lookAt(swayWorldX * 0.18, 0.92, -0.35);
      this.camera.rotation.z = -localFighter.sway * 0.045;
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
