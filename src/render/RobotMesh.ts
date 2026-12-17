import * as THREE from "three";
import type {
  ArmSide,
  ArmState,
  ColorThemeSpec,
  FighterState,
  RobotLoadout,
  TargetZone,
  WeaponId,
} from "../../shared/types";
import { COLOR_THEMES, WEAPONS } from "../../shared/weapons";

function makeBox(
  w: number,
  h: number,
  d: number,
  color: number,
  options?: {
    emissive?: number;
    emissiveIntensity?: number;
    roughness?: number;
    metalness?: number;
  },
): THREE.Mesh {
  const geo = new THREE.BoxGeometry(w, h, d);
  const mat = new THREE.MeshStandardMaterial({
    color,
    roughness: options?.roughness ?? 0.35,
    metalness: options?.metalness ?? 0.25,
    emissive: options?.emissive ?? 0x000000,
    emissiveIntensity: options?.emissiveIntensity ?? 0,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

export class RobotMesh {
  public readonly root = new THREE.Group();
  public readonly upperBody = new THREE.Group();
  public readonly headGroup = new THREE.Group();
  public readonly leftShoulder = new THREE.Group();
  public readonly rightShoulder = new THREE.Group();
  public readonly leftArmGroup = new THREE.Group();
  public readonly rightArmGroup = new THREE.Group();

  private leftWeaponPivot = new THREE.Group();
  private rightWeaponPivot = new THREE.Group();
  private leftSpringCoil: THREE.Group | null = null;
  private rightSpringCoil: THREE.Group | null = null;
  private leftTelegraphMat: THREE.MeshStandardMaterial | null = null;
  private rightTelegraphMat: THREE.MeshStandardMaterial | null = null;

  private torsoGroup = new THREE.Group();
  private legsGroup = new THREE.Group();
  private currentLoadout: RobotLoadout;
  private isFirstPerson: boolean;
  private flashMaterials: THREE.MeshStandardMaterial[] = [];

  constructor(loadout: RobotLoadout, isFirstPerson = false) {
    this.currentLoadout = { ...loadout };
    this.isFirstPerson = isFirstPerson;

    this.root.add(this.legsGroup);
    this.root.add(this.upperBody);
    this.upperBody.position.set(0, 1.05, 0);

    this.upperBody.add(this.torsoGroup);
    this.upperBody.add(this.headGroup);
    this.upperBody.add(this.leftShoulder);
    this.upperBody.add(this.rightShoulder);

    // Shoulder anchor points (robot faces +Z in local coordinates)
    this.leftShoulder.position.set(0.74, 0.42, 0.05);
    this.rightShoulder.position.set(-0.74, 0.42, 0.05);

    this.leftShoulder.add(this.leftArmGroup);
    this.rightShoulder.add(this.rightArmGroup);

    this.rebuild(loadout);
  }

  public setFirstPerson(firstPerson: boolean): void {
    this.isFirstPerson = firstPerson;
    this.headGroup.visible = !firstPerson;
    this.torsoGroup.visible = !firstPerson;
    this.legsGroup.visible = !firstPerson;
  }

  public rebuild(loadout: RobotLoadout): void {
    this.currentLoadout = { ...loadout };
    this.flashMaterials = [];

    this.clearGroup(this.legsGroup);
    this.clearGroup(this.torsoGroup);
    this.clearGroup(this.headGroup);
    this.clearGroup(this.leftArmGroup);
    this.clearGroup(this.rightArmGroup);

    const theme = COLOR_THEMES[loadout.theme];

    // --- LEGS ---
    const hip = makeBox(0.88, 0.24, 0.56, theme.secondary, { metalness: 0.4 });
    hip.position.set(0, 0.94, 0);
    this.legsGroup.add(hip);

    for (const sign of [-1, 1]) {
      const thigh = makeBox(0.32, 0.48, 0.36, theme.primary);
      thigh.position.set(sign * 0.28, 0.62, 0);
      this.legsGroup.add(thigh);

      const shin = makeBox(0.36, 0.44, 0.44, theme.secondary);
      shin.position.set(sign * 0.28, 0.24, 0.04);
      this.legsGroup.add(shin);

      const foot = makeBox(0.40, 0.16, 0.60, theme.accent, { metalness: 0.35 });
      foot.position.set(sign * 0.28, 0.08, 0.10);
      this.legsGroup.add(foot);
    }

    // --- TORSO ---
    const waist = makeBox(0.76, 0.24, 0.48, theme.secondary, { metalness: 0.45 });
    waist.position.set(0, 0.08, 0);
    this.torsoGroup.add(waist);

    const chest = makeBox(1.16, 0.68, 0.68, theme.primary);
    chest.position.set(0, 0.44, 0);
    this.torsoGroup.add(chest);
    this.registerFlash(chest);

    const chestPlate = makeBox(0.92, 0.42, 0.12, theme.secondary, {
      metalness: 0.5,
    });
    chestPlate.position.set(0, 0.48, 0.34);
    this.torsoGroup.add(chestPlate);

    const core = makeBox(0.28, 0.24, 0.14, theme.visor, {
      emissive: theme.visor,
      emissiveIntensity: 0.85,
      roughness: 0.15,
    });
    core.position.set(0, 0.48, 0.36);
    this.torsoGroup.add(core);

    const backpack = makeBox(0.72, 0.52, 0.24, theme.secondary);
    backpack.position.set(0, 0.46, -0.40);
    this.torsoGroup.add(backpack);

    // Shoulder caps (remain visible even when arm breaks)
    for (const sign of [-1, 1]) {
      const cap = makeBox(0.36, 0.36, 0.44, theme.accent, { metalness: 0.35 });
      cap.position.set(sign * 0.72, 0.56, 0);
      this.torsoGroup.add(cap);
    }

    // --- HEAD ---
    this.headGroup.position.set(0, 0.94, 0);

    const neck = makeBox(0.34, 0.18, 0.34, theme.secondary);
    neck.position.set(0, 0.0, 0);
    this.headGroup.add(neck);

    const cranium = makeBox(0.74, 0.64, 0.68, theme.primary);
    cranium.position.set(0, 0.34, 0);
    this.headGroup.add(cranium);
    this.registerFlash(cranium);

    const brow = makeBox(0.80, 0.14, 0.74, theme.secondary, { metalness: 0.4 });
    brow.position.set(0, 0.54, 0.02);
    this.headGroup.add(brow);

    const visor = makeBox(0.58, 0.20, 0.10, theme.visor, {
      emissive: theme.visor,
      emissiveIntensity: 1.1,
      roughness: 0.1,
    });
    visor.position.set(0, 0.38, 0.33);
    this.headGroup.add(visor);

    const jaw = makeBox(0.56, 0.18, 0.16, theme.accent);
    jaw.position.set(0, 0.14, 0.30);
    this.headGroup.add(jaw);

    const crest = makeBox(0.14, 0.26, 0.56, theme.accent, { metalness: 0.4 });
    crest.position.set(0, 0.72, -0.02);
    this.headGroup.add(crest);

    // --- ARMS & WEAPONS ---
    this.buildArm("left", loadout.leftWeapon, theme);
    this.buildArm("right", loadout.rightWeapon, theme);

    this.setFirstPerson(this.isFirstPerson);
  }

  private buildArm(side: ArmSide, weaponId: WeaponId, theme: ColorThemeSpec): void {
    const armGroup = side === "left" ? this.leftArmGroup : this.rightArmGroup;
    this.clearGroup(armGroup);

    const pivot = new THREE.Group();
    armGroup.add(pivot);

    if (side === "left") {
      this.leftWeaponPivot = pivot;
      this.leftSpringCoil = null;
    } else {
      this.rightWeaponPivot = pivot;
      this.rightSpringCoil = null;
    }

    const spec = WEAPONS[weaponId];

    // Upper arm connector
    const upper = makeBox(0.28, 0.36, 0.28, theme.secondary, { metalness: 0.4 });
    upper.position.set(0, -0.18, 0.08);
    pivot.add(upper);

    // Forearm oriented forward along +Z (boxing guard pose)
    const forearm = makeBox(0.32, 0.32, 0.58, theme.primary);
    forearm.position.set(0, -0.26, 0.42);
    pivot.add(forearm);
    this.registerFlash(forearm);

    // Telegraph glow band (lights up bright red-orange during windup!)
    const bandGeo = new THREE.BoxGeometry(0.36, 0.36, 0.14);
    const bandMat = new THREE.MeshStandardMaterial({
      color: spec.accentColor,
      emissive: spec.accentColor,
      emissiveIntensity: 0.35,
      roughness: 0.2,
      metalness: 0.3,
    });
    const band = new THREE.Mesh(bandGeo, bandMat);
    band.position.set(0, -0.26, 0.62);
    pivot.add(band);

    if (side === "left") {
      this.leftTelegraphMat = bandMat;
    } else {
      this.rightTelegraphMat = bandMat;
    }

    // Weapon-specific 3D block geometry mounted at +Z tip
    const tipZ = 0.86;
    const tipY = -0.26;
    const mirror = side === "left" ? 1 : -1;

    switch (weaponId) {
      case "fist": {
        const glove = makeBox(0.48, 0.48, 0.50, theme.primary, { roughness: 0.28 });
        glove.position.set(0, tipY, tipZ + 0.08);
        pivot.add(glove);
        this.registerFlash(glove);

        const knuckles = makeBox(0.52, 0.18, 0.14, spec.accentColor, {
          metalness: 0.55,
          roughness: 0.2,
        });
        knuckles.position.set(0, tipY + 0.08, tipZ + 0.32);
        pivot.add(knuckles);

        const thumb = makeBox(0.18, 0.22, 0.26, theme.secondary);
        thumb.position.set(-mirror * 0.26, tipY - 0.08, tipZ + 0.06);
        pivot.add(thumb);
        break;
      }

      case "hook": {
        const base = makeBox(0.42, 0.42, 0.38, theme.secondary, { metalness: 0.5 });
        base.position.set(0, tipY, tipZ);
        pivot.add(base);

        // Curved horizontal hook segments sweeping inward
        const seg1 = makeBox(0.24, 0.32, 0.44, spec.accentColor, {
          metalness: 0.5,
          roughness: 0.2,
        });
        seg1.position.set(mirror * 0.20, tipY, tipZ + 0.28);
        seg1.rotation.y = -mirror * 0.45;
        pivot.add(seg1);

        const clawTip = makeBox(0.42, 0.26, 0.22, 0xffffff, {
          emissive: spec.accentColor,
          emissiveIntensity: 0.65,
          metalness: 0.6,
        });
        clawTip.position.set(-mirror * 0.04, tipY, tipZ + 0.48);
        clawTip.rotation.y = -mirror * 0.2;
        pivot.add(clawTip);
        break;
      }

      case "hammer": {
        const shaft = makeBox(0.22, 0.22, 0.62, theme.secondary, { metalness: 0.6 });
        shaft.position.set(0, tipY, tipZ + 0.16);
        pivot.add(shaft);

        const head = makeBox(0.76, 0.66, 0.52, 0x334155, {
          metalness: 0.65,
          roughness: 0.25,
        });
        head.position.set(0, tipY + 0.04, tipZ + 0.46);
        pivot.add(head);

        const faceFront = makeBox(0.62, 0.52, 0.12, spec.accentColor, {
          emissive: spec.accentColor,
          emissiveIntensity: 0.45,
          metalness: 0.4,
        });
        faceFront.position.set(0, tipY + 0.04, tipZ + 0.72);
        pivot.add(faceFront);

        const stripe = makeBox(0.80, 0.14, 0.26, theme.accent);
        stripe.position.set(0, tipY + 0.04, tipZ + 0.46);
        pivot.add(stripe);
        break;
      }

      case "sword": {
        const hilt = makeBox(0.36, 0.46, 0.24, theme.secondary, { metalness: 0.6 });
        hilt.position.set(0, tipY, tipZ);
        pivot.add(hilt);

        const blade = makeBox(0.14, 0.28, 1.18, 0xe0fbfc, {
          emissive: spec.accentColor,
          emissiveIntensity: 1.25,
          roughness: 0.1,
          metalness: 0.2,
        });
        blade.position.set(0, tipY + 0.02, tipZ + 0.68);
        pivot.add(blade);

        const edge = makeBox(0.20, 0.08, 1.05, spec.accentColor, {
          emissive: spec.accentColor,
          emissiveIntensity: 0.9,
        });
        edge.position.set(0, tipY + 0.14, tipZ + 0.62);
        pivot.add(edge);
        break;
      }

      case "shield": {
        const plate = makeBox(0.84, 0.96, 0.20, theme.primary, {
          metalness: 0.5,
          roughness: 0.25,
        });
        plate.position.set(-mirror * 0.08, tipY + 0.08, tipZ + 0.08);
        pivot.add(plate);
        this.registerFlash(plate);

        const trim = makeBox(0.92, 1.04, 0.12, theme.secondary, { metalness: 0.6 });
        trim.position.set(-mirror * 0.08, tipY + 0.08, tipZ + 0.02);
        pivot.add(trim);

        const shieldCore = makeBox(0.34, 0.42, 0.10, spec.accentColor, {
          emissive: spec.accentColor,
          emissiveIntensity: 0.85,
        });
        shieldCore.position.set(-mirror * 0.08, tipY + 0.10, tipZ + 0.16);
        pivot.add(shieldCore);
        break;
      }

      case "spring": {
        const coilGroup = new THREE.Group();
        coilGroup.position.set(0, tipY, tipZ - 0.12);
        pivot.add(coilGroup);

        for (let i = 0; i < 4; i++) {
          const ring = makeBox(0.34, 0.34, 0.09, spec.accentColor, {
            metalness: 0.7,
            roughness: 0.2,
          });
          ring.position.set(0, 0, i * 0.13);
          coilGroup.add(ring);
        }

        const rocketFist = makeBox(0.46, 0.46, 0.44, theme.accent, {
          metalness: 0.4,
          roughness: 0.25,
        });
        rocketFist.position.set(0, 0, 0.68);
        coilGroup.add(rocketFist);

        const nose = makeBox(0.28, 0.28, 0.16, 0xffffff, {
          emissive: spec.accentColor,
          emissiveIntensity: 0.8,
        });
        nose.position.set(0, 0, 0.92);
        coilGroup.add(nose);

        if (side === "left") {
          this.leftSpringCoil = coilGroup;
        } else {
          this.rightSpringCoil = coilGroup;
        }
        break;
      }
    }
  }

  private registerFlash(mesh: THREE.Mesh): void {
    const mat = mesh.material;
    if (mat instanceof THREE.MeshStandardMaterial) {
      this.flashMaterials.push(mat);
    }
  }

  private clearGroup(group: THREE.Group): void {
    while (group.children.length > 0) {
      const child = group.children[0];
      group.remove(child);
    }
  }

  public syncFromState(
    state: FighterState,
    timeSec: number,
    isKoLoser: boolean,
  ): void {
    // Rebuild if weapon changed (e.g. emergency arm regen) or loadout changed
    if (
      state.leftArm.weaponId !== this.currentLoadout.leftWeapon ||
      state.rightArm.weaponId !== this.currentLoadout.rightWeapon ||
      state.loadout.theme !== this.currentLoadout.theme
    ) {
      this.rebuild({
        ...state.loadout,
        leftWeapon: state.leftArm.weaponId,
        rightWeapon: state.rightArm.weaponId,
      });
    }

    // Sway positioning: local +X is fighter's LEFT, -X is fighter's RIGHT (since fighter faces +Z)
    // Wait: if fighter faces +Z, fighter's own LEFT is +X and fighter's own RIGHT is -X.
    // state.sway: -1 = fighter's own LEFT, +1 = fighter's own RIGHT -> localX = -state.sway * 1.15
    const swayX = -state.sway * 1.15;
    const idleBob = Math.sin(timeSec * 4.5 + state.id * 1.7) * 0.04;

    this.upperBody.position.x = swayX;
    this.upperBody.position.y = 1.05 + idleBob - Math.abs(state.sway) * 0.08;
    this.upperBody.rotation.z = state.sway * 0.24;

    // Stun wobble or KO stagger
    if (isKoLoser) {
      this.headGroup.visible = false;
      this.upperBody.rotation.x = -0.45;
      this.upperBody.position.z = -0.35;
    } else {
      this.headGroup.visible = !this.isFirstPerson;
      if (state.stunTimer > 0) {
        this.upperBody.rotation.x = -0.18 + Math.sin(timeSec * 22) * 0.06;
        this.upperBody.rotation.y = Math.sin(timeSec * 16) * 0.14;
      } else {
        this.upperBody.rotation.x = -state.hitFlash * 0.28;
        this.upperBody.rotation.y = -state.sway * 0.14;
      }
      this.upperBody.position.z = -state.hitFlash * 0.22;
    }

    // Hit flash emissive highlight
    for (const mat of this.flashMaterials) {
      if (state.hitFlash > 0.05) {
        mat.emissive.setHex(0xffffff);
        mat.emissiveIntensity = state.hitFlash * 0.75;
      } else if (state.justDodgeBuffTimer > 0) {
        mat.emissive.setHex(0x00f5d4);
        mat.emissiveIntensity = 0.25 + Math.sin(timeSec * 18) * 0.12;
      } else {
        mat.emissive.setHex(0x000000);
        mat.emissiveIntensity = 0;
      }
    }

    this.animateArm("left", state.leftArm, timeSec);
    this.animateArm("right", state.rightArm, timeSec);
  }

  private animateArm(side: ArmSide, arm: ArmState, timeSec: number): void {
    const group = side === "left" ? this.leftArmGroup : this.rightArmGroup;
    const pivot = side === "left" ? this.leftWeaponPivot : this.rightWeaponPivot;
    const springCoil = side === "left" ? this.leftSpringCoil : this.rightSpringCoil;
    const telegraphMat =
      side === "left" ? this.leftTelegraphMat : this.rightTelegraphMat;

    group.visible = !arm.broken;
    if (arm.broken) return;

    const spec = WEAPONS[arm.weaponId];
    const mirror = side === "left" ? 1 : -1;

    let posX = 0;
    let posY = Math.sin(timeSec * 5.2 + (side === "left" ? 0 : Math.PI)) * 0.03;
    let posZ = 0;
    let rotX = 0;
    let rotY = 0;
    let rotZ = 0;
    let springStretch = 1;

    // Slight aim offset toward targetZone (in fighter's facing +Z space:
    // opponent's leftArm is on attacker's right -> -X; opponent's rightArm is on attacker's left -> +X)
    const aimOffsetX =
      arm.targetZone === "rightArm" ? 0.55 : arm.targetZone === "leftArm" ? -0.55 : 0;
    const aimOffsetY = arm.targetZone === "head" ? 0.24 : -0.04;

    if (arm.phase === "idle") {
      if (arm.guardActive) {
        posX = -mirror * 0.26;
        posY = 0.08;
        posZ = 0.22;
        rotY = -mirror * 0.25;
      }
    } else if (arm.phase === "charging") {
      // Pull arm back while charging, with power tremble at high charge
      const tremble = arm.charge > 0.65 ? Math.sin(timeSec * 55) * 0.03 * arm.charge : 0;
      posX = mirror * 0.14 * arm.charge + tremble;
      posY = -0.06 * arm.charge + tremble;
      posZ = -0.55 * arm.charge;
      rotX = spec.trajectory === "overhead" ? -0.55 * arm.charge : 0.12 * arm.charge;
      rotY = mirror * 0.22 * arm.charge;
    } else if (arm.phase === "windup") {
      const t = Math.min(1, arm.phaseTimer / Math.max(0.01, arm.phaseDuration));
      // Cock back further before snapping forward
      const back = Math.sin(t * Math.PI * 0.5);
      posZ = -0.65 - 0.32 * back;
      if (spec.trajectory === "hook") {
        posX = mirror * (0.45 + 0.45 * back);
        rotY = mirror * 0.85 * back;
      } else if (spec.trajectory === "overhead") {
        posY = 0.55 * back;
        rotX = -1.05 * back;
      } else if (spec.trajectory === "slash") {
        posX = mirror * 0.35 * back;
        rotZ = mirror * 0.7 * back;
      } else {
        posX = mirror * 0.18 * back;
      }
    } else if (arm.phase === "active") {
      const t = Math.min(1, arm.phaseTimer / Math.max(0.01, arm.phaseDuration));
      const snap = Math.sin(Math.min(1, t * 2.2) * Math.PI * 0.5);
      const reach = 2.65 * spec.reach;

      posZ = -0.4 + reach * snap;
      posX = aimOffsetX * snap;
      posY = aimOffsetY * snap;

      if (spec.trajectory === "hook") {
        const arc = Math.sin(t * Math.PI);
        posX = mirror * 0.85 * (1 - snap) + aimOffsetX * snap - mirror * 0.25 * snap;
        posZ = -0.2 + reach * 0.92 * snap + arc * 0.25;
        rotY = mirror * (0.85 - 1.55 * snap);
      } else if (spec.trajectory === "overhead") {
        rotX = -1.0 + 1.45 * snap;
        posY = 0.5 * (1 - snap) + aimOffsetY * snap;
      } else if (spec.trajectory === "slash") {
        rotZ = mirror * (0.8 - 1.5 * snap);
        rotY = -mirror * 0.45 * snap;
      } else if (spec.trajectory === "spring") {
        springStretch = 1 + 1.55 * snap;
      }
    } else if (arm.phase === "recover") {
      const t = Math.min(1, arm.phaseTimer / Math.max(0.01, arm.phaseDuration));
      const ease = 1 - t;
      const overshoot = arm.wasJustDodged ? 1.25 : 1.0;
      posZ = 1.9 * spec.reach * ease * overshoot;
      posX = aimOffsetX * ease;
      posY = aimOffsetY * ease - (arm.wasJustDodged ? 0.18 * ease : 0);
      if (spec.trajectory === "spring") {
        springStretch = 1 + 1.1 * ease;
      }
    }

    // Low-HP arm damage jitter so player sees arm is about to shatter!
    const hpRatio = arm.hp / Math.max(1, arm.maxHp);
    if (hpRatio < 0.35) {
      posX += Math.sin(timeSec * 38) * 0.025;
      posY += Math.cos(timeSec * 44) * 0.025;
    }

    pivot.position.set(posX, posY, posZ);
    pivot.rotation.set(rotX, rotY, rotZ);

    if (springCoil) {
      springCoil.scale.set(1, 1, springStretch);
    }

    if (telegraphMat) {
      if (arm.phase === "windup") {
        // Bright warning flash on attacker windup so defender can read & Just Dodge!
        telegraphMat.color.setHex(arm.isCounter ? 0x00f5d4 : 0xff2a55);
        telegraphMat.emissive.setHex(arm.isCounter ? 0x00f5d4 : 0xff2a55);
        telegraphMat.emissiveIntensity = 1.8;
      } else if (arm.phase === "charging") {
        telegraphMat.color.setHex(spec.accentColor);
        telegraphMat.emissive.setHex(spec.accentColor);
        telegraphMat.emissiveIntensity = 0.5 + arm.charge * 1.4;
      } else if (hpRatio < 0.35) {
        telegraphMat.color.setHex(0xff3333);
        telegraphMat.emissive.setHex(0xff0000);
        telegraphMat.emissiveIntensity = 0.9;
      } else {
        telegraphMat.color.setHex(spec.accentColor);
        telegraphMat.emissive.setHex(spec.accentColor);
        telegraphMat.emissiveIntensity = 0.3;
      }
    }
  }

  public getWorldTargetPosition(zone: TargetZone): THREE.Vector3 {
    const out = new THREE.Vector3();
    if (zone === "head") {
      this.headGroup.getWorldPosition(out);
      out.y += 0.32;
      return out;
    }
    const armGroup = zone === "leftArm" ? this.leftShoulder : this.rightShoulder;
    armGroup.getWorldPosition(out);
    out.y -= 0.15;
    return out;
  }
}
