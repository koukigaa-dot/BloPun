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

export type BodyStyle = "catT" | "tall" | "boss";

const VOXEL_PITCH = 0.11;
const VOXEL_SIZE = 0.104;
const HIP_BASE_Y = 0.88;

// --- Shared procedural textures (created once lazily) ---
let cachedVoxelTex: THREE.CanvasTexture | null = null;
let cachedGlowTex: THREE.CanvasTexture | null = null;

export function getVoxelFaceTexture(): THREE.CanvasTexture {
  if (cachedVoxelTex) return cachedVoxelTex;
  const size = 64;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    // Subtle crisp seam around the perimeter + bright satin plastic face
    ctx.fillStyle = "#b4b8c2";
    ctx.fillRect(0, 0, size, size);

    ctx.fillStyle = "#e2e5ec";
    ctx.fillRect(2, 2, size - 4, size - 4);

    const grad = ctx.createLinearGradient(4, 4, size - 4, size - 4);
    grad.addColorStop(0, "#ffffff");
    grad.addColorStop(0.75, "#f9fafc");
    grad.addColorStop(1, "#eceff5");
    ctx.fillStyle = grad;
    ctx.fillRect(4, 4, size - 8, size - 8);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  cachedVoxelTex = tex;
  return tex;
}

export function getGlowTexture(): THREE.CanvasTexture {
  if (cachedGlowTex) return cachedGlowTex;
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const c = size / 2;
    const grad = ctx.createRadialGradient(c, c, 2, c, c, c);
    grad.addColorStop(0.0, "rgba(255, 255, 255, 1.0)");
    grad.addColorStop(0.24, "rgba(255, 255, 255, 0.82)");
    grad.addColorStop(0.55, "rgba(255, 255, 255, 0.25)");
    grad.addColorStop(1.0, "rgba(255, 255, 255, 0.0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  cachedGlowTex = tex;
  return tex;
}

// Deterministic pseudo-random for organic crater-like voxel damage ordering
function hash3(x: number, y: number, z: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
  return n - Math.floor(n);
}

interface VoxelCell {
  localPos: THREE.Vector3;
  threshold: number; // Breaks when hpRatio < threshold (higher = breaks earlier)
  isHead: boolean;
  sideTag: -1 | 0 | 1; // +1 = left eye side (+X), -1 = right eye side (-X)
  alive: boolean;
}

interface LegRig {
  sideSign: 1 | -1; // +1 = left (+X), -1 = right (-X)
  hipJoint: THREE.Mesh;
  thighBar: THREE.Mesh;
  kneeJoint: THREE.Mesh;
  shinBar: THREE.Mesh;
  ankleJoint: THREE.Mesh;
  footMesh: THREE.Mesh;
}

interface SpringLinkRig {
  segments: THREE.Mesh[];
  joints: THREE.Mesh[];
  tipGroup: THREE.Group;
  mirror: 1 | -1;
}

interface EyeRig {
  group: THREE.Group;
  pupil: THREE.Mesh;
  basePos: THREE.Vector3;
  sideTag: 1 | -1;
}

const SHARED_BOX_GEO = new THREE.BoxGeometry(1, 1, 1);
const SHARED_VOXEL_GEO = new THREE.BoxGeometry(VOXEL_SIZE, VOXEL_SIZE, VOXEL_SIZE);
const SHARED_CYL_Z_GEO = (() => {
  const g = new THREE.CylinderGeometry(1, 1, 1, 16);
  g.rotateX(Math.PI / 2);
  return g;
})();
const SHARED_SPHERE_GEO = new THREE.SphereGeometry(1, 20, 16);
const SHARED_CYL_Y_GEO = new THREE.CylinderGeometry(1, 1, 1, 22);

function makePlasticMat(
  color: number,
  options?: {
    useVoxelTex?: boolean;
    emissive?: number;
    emissiveIntensity?: number;
    roughness?: number;
    metalness?: number;
    transparent?: boolean;
    opacity?: number;
  },
): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color,
    map: options?.useVoxelTex ? getVoxelFaceTexture() : null,
    roughness: options?.roughness ?? 0.34,
    metalness: options?.metalness ?? 0.08,
    emissive: options?.emissive ?? 0x000000,
    emissiveIntensity: options?.emissiveIntensity ?? 0,
    transparent: options?.transparent ?? false,
    opacity: options?.opacity ?? 1,
  });
}

function makeGlowSprite(
  color: number,
  scale: number,
  opacity = 0.85,
): THREE.Sprite {
  const mat = new THREE.SpriteMaterial({
    map: getGlowTexture(),
    color,
    transparent: true,
    opacity,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(scale, scale, 1);
  return sprite;
}

export class RobotMesh {
  public readonly root = new THREE.Group();
  public readonly upperBody = new THREE.Group();
  public readonly headGroup = new THREE.Group();
  public readonly leftShoulder = new THREE.Group();
  public readonly rightShoulder = new THREE.Group();
  public readonly leftArmGroup = new THREE.Group();
  public readonly rightArmGroup = new THREE.Group();

  private torsoGroup = new THREE.Group();
  private legsGroup = new THREE.Group();
  private crownGroup: THREE.Group | null = null;

  private leftWeaponPivot = new THREE.Group();
  private rightWeaponPivot = new THREE.Group();
  private leftSpringRig: SpringLinkRig | null = null;
  private rightSpringRig: SpringLinkRig | null = null;

  private leftTelegraphMat: THREE.MeshStandardMaterial | null = null;
  private rightTelegraphMat: THREE.MeshStandardMaterial | null = null;
  private leftTelegraphSprite: THREE.Sprite | null = null;
  private rightTelegraphSprite: THREE.Sprite | null = null;
  private leftBaseGlowColor = 0xffe44d;
  private rightBaseGlowColor = 0xffe44d;
  private leftBaseGlowScale = 0.9;
  private rightBaseGlowScale = 0.9;

  // Voxel instanced mesh for crisp block seams + real-time crater destruction
  private voxelInstanced: THREE.InstancedMesh | null = null;
  private voxelCells: VoxelCell[] = [];
  private brokenVoxelQueue: THREE.Vector3[] = [];
  private lastHeadHpRatio = 1;
  private voxelTempMatrix = new THREE.Matrix4();
  private voxelZeroScale = new THREE.Vector3(0, 0, 0);
  private voxelOneScale = new THREE.Vector3(1, 1, 1);
  private voxelIdentityQuat = new THREE.Quaternion();

  // Googly eyes
  private eyes: EyeRig[] = [];

  // Articulated 2-link mechanical legs
  private hipBarMesh: THREE.Mesh | null = null;
  private legRigs: LegRig[] = [];
  private legUpperLen = 0.64;
  private legLowerLen = 0.64;

  private currentLoadout: RobotLoadout;
  private bodyStyle: BodyStyle = "catT";
  private isFirstPerson: boolean;
  private flashMaterials: THREE.MeshStandardMaterial[] = [];
  private headCenterLocalY = 0.92;

  constructor(
    loadout: RobotLoadout,
    isFirstPerson = false,
    bodyStyle: BodyStyle = "catT",
  ) {
    this.currentLoadout = { ...loadout };
    this.isFirstPerson = isFirstPerson;
    this.bodyStyle = bodyStyle;

    this.root.add(this.legsGroup);
    this.root.add(this.upperBody);
    this.upperBody.position.set(0, HIP_BASE_Y, 0);

    this.upperBody.add(this.torsoGroup);
    this.upperBody.add(this.headGroup);
    this.upperBody.add(this.leftShoulder);
    this.upperBody.add(this.rightShoulder);

    this.leftShoulder.add(this.leftArmGroup);
    this.rightShoulder.add(this.rightArmGroup);

    this.rebuild(loadout);
  }

  public setBodyStyle(style: BodyStyle): void {
    if (this.bodyStyle === style) return;
    this.bodyStyle = style;
    this.rebuild(this.currentLoadout);
  }

  public setFirstPerson(firstPerson: boolean): void {
    this.isFirstPerson = firstPerson;
    this.headGroup.visible = !firstPerson;
    this.torsoGroup.visible = !firstPerson;
    this.legsGroup.visible = !firstPerson;
  }

  /** Returns world positions of newly shattered voxels since last call */
  public consumeBrokenVoxelPositions(): THREE.Vector3[] {
    if (this.brokenVoxelQueue.length === 0) return [];
    const out = this.brokenVoxelQueue;
    this.brokenVoxelQueue = [];
    return out;
  }

  public rebuild(loadout: RobotLoadout): void {
    this.currentLoadout = { ...loadout };
    this.flashMaterials = [];
    this.eyes = [];
    this.legRigs = [];
    this.crownGroup = null;
    this.voxelInstanced = null;
    this.voxelCells = [];
    this.brokenVoxelQueue = [];
    this.lastHeadHpRatio = 1;

    this.clearGroup(this.legsGroup);
    this.clearGroup(this.torsoGroup);
    this.clearGroup(this.headGroup);
    this.clearGroup(this.leftArmGroup);
    this.clearGroup(this.rightArmGroup);

    const theme = COLOR_THEMES[loadout.theme];

    // Configure body scale & shoulder anchors by bodyStyle
    const isBoss = this.bodyStyle === "boss";
    const isTall = this.bodyStyle === "tall";
    const shoulderX = isBoss ? 0.36 : 0.28;
    const shoulderY = isBoss ? 0.54 : 0.48;
    this.leftShoulder.position.set(shoulderX, shoulderY, 0.02);
    this.rightShoulder.position.set(-shoulderX, shoulderY, 0.02);

    this.legUpperLen = isBoss ? 0.72 : 0.64;
    this.legLowerLen = isBoss ? 0.72 : 0.64;

    // 1. Voxel Upper Body (T-shape w/ cat-ears, tall domino, or crowned boss)
    this.buildVoxelBody(theme);

    // 2. Shoulder cylindrical hinge sockets (remain even when arm breaks)
    const hingeMat = makePlasticMat(theme.primary, {
      roughness: 0.3,
      metalness: 0.12,
    });
    this.flashMaterials.push(hingeMat);
    for (const sign of [-1, 1]) {
      const socket = new THREE.Mesh(SHARED_CYL_Z_GEO, hingeMat);
      socket.scale.set(0.085, 0.085, 0.17);
      socket.position.set(sign * (shoulderX - 0.03), shoulderY, 0.01);
      socket.castShadow = true;
      this.torsoGroup.add(socket);
    }

    // 3. Googly Eyes on the front face (+Z)
    this.buildGooglyEyes(isBoss, isTall);

    // 4. Floating Golden Crown for Boss style
    if (isBoss) {
      this.buildBossCrown();
    }

    // 5. Thin Articulated Mechanical Legs (2-link IK spider/boxing stance)
    this.buildMechanicalLegs(theme, isBoss);

    // 6. Signature Block Puncher Arms & Weapons
    this.buildArm("left", loadout.leftWeapon, theme);
    this.buildArm("right", loadout.rightWeapon, theme);

    // Initial leg pose
    this.updateMechanicalLegs(0, HIP_BASE_Y, 0);
    this.setFirstPerson(this.isFirstPerson);
  }

  private buildVoxelBody(theme: ColorThemeSpec): void {
    const cells: VoxelCell[] = [];
    const p = VOXEL_PITCH;

    const addGrid = (
      xIndices: number[],
      yIndices: number[],
      zIndices: number[],
      isHead: boolean,
    ) => {
      for (const ix of xIndices) {
        for (const iy of yIndices) {
          for (const iz of zIndices) {
            const lx = ix * p;
            const ly = iy * p + p * 0.5;
            const lz = iz * p;

            // Compute organic destruction order:
            // Upper corners, cat-ears, and outer edges crumble first, leaving jagged craters!
            const n1 = hash3(ix + 11, iy + 3, iz + 7);
            const clusterA = Math.hypot(ix - 3.2, iy - 10.2) * 0.11;
            const clusterB = Math.hypot(ix + 3.0, iy - 9.4) * 0.11;
            const clusterBias = Math.min(clusterA, clusterB);

            let threshold: number;
            if (isHead) {
              // Range ~ 0.12 .. 0.96 so visible chunks fly off on every single hit
              const heightBias = (iy - 5) * 0.055;
              const edgeBias = Math.abs(ix) * 0.045;
              const raw = 0.52 + heightBias + edgeBias - clusterBias * 0.55 + (n1 - 0.5) * 0.32;
              threshold = Math.max(0.08, Math.min(0.96, raw));
            } else {
              // Torso mostly stays intact until very low HP (only top corners chip slightly)
              const topChip = iy >= 4 ? (iy - 3) * 0.08 + Math.abs(ix) * 0.05 : 0;
              threshold = Math.max(0.0, Math.min(0.45, topChip + n1 * 0.12 - 0.1));
            }

            const sideTag: -1 | 0 | 1 = ix > 0.6 ? 1 : ix < -0.6 ? -1 : 0;
            cells.push({
              localPos: new THREE.Vector3(lx, ly, lz),
              threshold,
              isHead,
              sideTag,
              alive: true,
            });
          }
        }
      }
    };

    if (this.bodyStyle === "tall") {
      // Iconic Tall Narrow Magenta Domino (4 x 14 x 2)
      addGrid([-1.5, -0.5, 0.5, 1.5], [0, 1, 2, 3, 4, 5], [-0.5, 0.5], false);
      addGrid(
        [-1.5, -0.5, 0.5, 1.5],
        [6, 7, 8, 9, 10, 11, 12, 13],
        [-0.5, 0.5],
        true,
      );
      this.headCenterLocalY = 10.5 * p;
    } else if (this.bodyStyle === "boss") {
      // Towering Heavy Boss Slab (5 x 6 x 3 torso + 9 x 5 x 3 head + corner horns)
      addGrid([-2, -1, 0, 1, 2], [0, 1, 2, 3, 4, 5], [-1, 0, 1], false);
      addGrid(
        [-4, -3, -2, -1, 0, 1, 2, 3, 4],
        [6, 7, 8, 9, 10],
        [-1, 0, 1],
        true,
      );
      addGrid([-4, -3, 3, 4], [11], [-1, 0, 1], true);
      this.headCenterLocalY = 8.8 * p;
    } else {
      // Iconic Block Puncher T-Body with Two Boxy Cat-Ears (matches Assemble! & Gameplay)
      // Slim torso column: 4 wide x 6 tall x 2 deep
      addGrid([-1.5, -0.5, 0.5, 1.5], [0, 1, 2, 3, 4, 5], [-0.5, 0.5], false);
      // Wide rectangular T-head: 10 wide x 4 tall x 2 deep
      addGrid(
        [-4.5, -3.5, -2.5, -1.5, -0.5, 0.5, 1.5, 2.5, 3.5, 4.5],
        [6, 7, 8, 9],
        [-0.5, 0.5],
        true,
      );
      // Left & right cat-ear / crown corner protrusions: 3 wide x 2 tall x 2 deep
      addGrid([-4.5, -3.5, -2.5, 2.5, 3.5, 4.5], [10, 11], [-0.5, 0.5], true);
      this.headCenterLocalY = 8.6 * p;
    }

    const voxelMat = makePlasticMat(theme.primary, {
      useVoxelTex: true,
      roughness: 0.34,
      metalness: 0.06,
    });
    this.flashMaterials.push(voxelMat);

    const inst = new THREE.InstancedMesh(SHARED_VOXEL_GEO, voxelMat, cells.length);
    inst.castShadow = true;
    inst.receiveShadow = true;

    for (let i = 0; i < cells.length; i++) {
      this.voxelTempMatrix.compose(
        cells[i].localPos,
        this.voxelIdentityQuat,
        this.voxelOneScale,
      );
      inst.setMatrixAt(i, this.voxelTempMatrix);
    }
    inst.instanceMatrix.needsUpdate = true;

    this.voxelInstanced = inst;
    this.voxelCells = cells;
    this.torsoGroup.add(inst);

    // Position headGroup anchor at head center for getWorldTargetPosition("head")
    this.headGroup.position.set(0, this.headCenterLocalY, 0);
  }

  private buildGooglyEyes(isBoss: boolean, isTall: boolean): void {
    const eyeSpacing = isTall ? 0.145 : isBoss ? 0.25 : 0.23;
    const eyeY = isTall ? 0.26 : isBoss ? 0.06 : 0.04;
    const eyeZ = isBoss ? 0.175 : 0.12;
    const scleraRadius = isBoss ? 0.155 : isTall ? 0.125 : 0.138;
    const pupilRadius = scleraRadius * 0.48;

    const scleraMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0xffffff,
      emissiveIntensity: 0.22,
      roughness: 0.18,
      metalness: 0.0,
    });
    const pupilMat = new THREE.MeshStandardMaterial({
      color: 0x0b0d14,
      roughness: 0.12,
      metalness: 0.1,
    });

    for (const sideTag of [1, -1] as const) {
      const eyeGroup = new THREE.Group();
      const basePos = new THREE.Vector3(sideTag * eyeSpacing, eyeY, eyeZ);
      eyeGroup.position.copy(basePos);

      const sclera = new THREE.Mesh(SHARED_SPHERE_GEO, scleraMat);
      sclera.scale.set(scleraRadius, scleraRadius, scleraRadius * 0.72);
      sclera.castShadow = true;
      eyeGroup.add(sclera);

      const pupil = new THREE.Mesh(SHARED_SPHERE_GEO, pupilMat);
      pupil.scale.set(pupilRadius, pupilRadius, pupilRadius * 0.62);
      pupil.position.set(0, 0, scleraRadius * 0.65);
      eyeGroup.add(pupil);

      this.headGroup.add(eyeGroup);
      this.eyes.push({ group: eyeGroup, pupil, basePos, sideTag });
    }
  }

  private buildBossCrown(): void {
    const crown = new THREE.Group();
    crown.position.set(0.24, 0.56, 0.04);
    crown.rotation.z = -0.26;

    const crownMat = new THREE.MeshStandardMaterial({
      color: 0xffd60a,
      emissive: 0xffb703,
      emissiveIntensity: 0.55,
      roughness: 0.25,
      metalness: 0.2,
    });

    const base = new THREE.Mesh(SHARED_BOX_GEO, crownMat);
    base.scale.set(0.42, 0.12, 0.08);
    crown.add(base);

    for (const x of [-0.15, 0, 0.15]) {
      const spike = new THREE.Mesh(SHARED_BOX_GEO, crownMat);
      spike.scale.set(0.09, x === 0 ? 0.19 : 0.15, 0.08);
      spike.position.set(x, x === 0 ? 0.12 : 0.10, 0);
      crown.add(spike);
    }

    this.headGroup.add(crown);
    this.crownGroup = crown;
  }

  private buildMechanicalLegs(theme: ColorThemeSpec, isBoss: boolean): void {
    const strutMat = makePlasticMat(theme.primary, {
      roughness: 0.32,
      metalness: 0.1,
    });
    const jointMat = makePlasticMat(theme.secondary, {
      roughness: 0.28,
      metalness: 0.16,
    });
    this.flashMaterials.push(strutMat, jointMat);

    const barThick = isBoss ? 0.082 : 0.068;
    const jointR = isBoss ? 0.072 : 0.062;
    const jointD = isBoss ? 0.15 : 0.125;

    // Horizontal pelvis bar at base of voxel torso
    const hipBar = new THREE.Mesh(SHARED_BOX_GEO, strutMat);
    hipBar.scale.set(isBoss ? 0.56 : 0.46, barThick, barThick * 1.25);
    hipBar.castShadow = true;
    this.legsGroup.add(hipBar);
    this.hipBarMesh = hipBar;

    for (const sideSign of [1, -1] as const) {
      const hipJoint = new THREE.Mesh(SHARED_CYL_Z_GEO, jointMat);
      hipJoint.scale.set(jointR, jointR, jointD);
      hipJoint.castShadow = true;
      this.legsGroup.add(hipJoint);

      const thighBar = new THREE.Mesh(SHARED_BOX_GEO, strutMat);
      thighBar.scale.set(barThick, this.legUpperLen, barThick);
      thighBar.castShadow = true;
      this.legsGroup.add(thighBar);

      const kneeJoint = new THREE.Mesh(SHARED_CYL_Z_GEO, jointMat);
      kneeJoint.scale.set(jointR * 0.96, jointR * 0.96, jointD);
      kneeJoint.castShadow = true;
      this.legsGroup.add(kneeJoint);

      const shinBar = new THREE.Mesh(SHARED_BOX_GEO, strutMat);
      shinBar.scale.set(barThick * 0.92, this.legLowerLen, barThick * 0.92);
      shinBar.castShadow = true;
      this.legsGroup.add(shinBar);

      const ankleJoint = new THREE.Mesh(SHARED_CYL_Z_GEO, jointMat);
      ankleJoint.scale.set(jointR * 0.85, jointR * 0.85, jointD * 0.9);
      ankleJoint.castShadow = true;
      this.legsGroup.add(ankleJoint);

      const footMesh = new THREE.Mesh(SHARED_BOX_GEO, strutMat);
      footMesh.scale.set(0.11, 0.075, 0.26);
      footMesh.castShadow = true;
      footMesh.receiveShadow = true;
      this.legsGroup.add(footMesh);

      this.legRigs.push({
        sideSign,
        hipJoint,
        thighBar,
        kneeJoint,
        shinBar,
        ankleJoint,
        footMesh,
      });
    }
  }

  private updateMechanicalLegs(
    swayX: number,
    bodyY: number,
    bodyRotZ: number,
  ): void {
    const hipHalfW = this.bodyStyle === "boss" ? 0.27 : 0.22;
    const footBaseSpread = this.bodyStyle === "boss" ? 0.56 : 0.46;

    if (this.hipBarMesh) {
      this.hipBarMesh.position.set(swayX, bodyY, 0);
      this.hipBarMesh.rotation.z = bodyRotZ;
    }

    const cosR = Math.cos(bodyRotZ);
    const sinR = Math.sin(bodyRotZ);

    for (const rig of this.legRigs) {
      const s = rig.sideSign;
      // Hip joint attached to rotated bottom corners of upperBody
      const hx = swayX + s * hipHalfW * cosR;
      const hy = bodyY + s * hipHalfW * sinR;

      // Wide spider/boxing stance foot anchored on the ring floor
      let fx = s * footBaseSpread + swayX * 0.34;
      const fy = 0.055;

      // Clamp reach so legs never detach even at extreme sway
      const maxReach = (this.legUpperLen + this.legLowerLen) * 0.95;
      let dx = fx - hx;
      let dy = fy - hy;
      let dist = Math.hypot(dx, dy);
      if (dist > maxReach) {
        const pull = maxReach / dist;
        fx = hx + dx * pull;
        dx = fx - hx;
        dist = maxReach;
      }
      dist = Math.max(0.18, dist);

      // 2-link IK knee bending sharply outward (< > diamond stance)
      const L1 = this.legUpperLen;
      const L2 = this.legLowerLen;
      const a = (L1 * L1 - L2 * L2 + dist * dist) / (2 * dist);
      const h = Math.sqrt(Math.max(0.001, L1 * L1 - a * a));

      const ux = dx / dist;
      const uy = dy / dist;
      // Perpendicular pointing outward (+X for left leg, -X for right leg)
      let nx = -uy;
      let ny = ux;
      if (nx * s < 0) {
        nx = -nx;
        ny = -ny;
      }

      const kx = hx + ux * a + nx * h;
      const ky = hy + uy * a + ny * h;

      rig.hipJoint.position.set(hx, hy, 0);
      rig.kneeJoint.position.set(kx, ky, 0);
      rig.ankleJoint.position.set(fx, fy, 0);
      rig.footMesh.position.set(fx, 0.038, 0.05);

      // Place thigh bar from hip -> knee
      const tdx = kx - hx;
      const tdy = ky - hy;
      const tLen = Math.hypot(tdx, tdy);
      rig.thighBar.position.set((hx + kx) * 0.5, (hy + ky) * 0.5, 0);
      rig.thighBar.scale.y = tLen;
      rig.thighBar.rotation.z = Math.atan2(tdy, tdx) - Math.PI / 2;

      // Place shin bar from knee -> ankle
      const sdx = fx - kx;
      const sdy = fy - ky;
      const sLen = Math.hypot(sdx, sdy);
      rig.shinBar.position.set((kx + fx) * 0.5, (ky + fy) * 0.5, 0);
      rig.shinBar.scale.y = sLen;
      rig.shinBar.rotation.z = Math.atan2(sdy, sdx) - Math.PI / 2;
    }
  }

  private buildArm(side: ArmSide, weaponId: WeaponId, theme: ColorThemeSpec): void {
    const armGroup = side === "left" ? this.leftArmGroup : this.rightArmGroup;
    this.clearGroup(armGroup);

    const pivot = new THREE.Group();
    armGroup.add(pivot);

    if (side === "left") {
      this.leftWeaponPivot = pivot;
      this.leftSpringRig = null;
      this.leftTelegraphMat = null;
      this.leftTelegraphSprite = null;
    } else {
      this.rightWeaponPivot = pivot;
      this.rightSpringRig = null;
      this.rightTelegraphMat = null;
      this.rightTelegraphSprite = null;
    }

    const spec = WEAPONS[weaponId];
    const mirror: 1 | -1 = side === "left" ? 1 : -1;

    const armMat = makePlasticMat(theme.primary, {
      roughness: 0.3,
      metalness: 0.1,
    });
    const jointMat = makePlasticMat(theme.secondary, {
      roughness: 0.26,
      metalness: 0.16,
    });
    this.flashMaterials.push(armMat, jointMat);

    // Helper for placing a cylindrical hinge oriented along X/Y/Z
    const addHinge = (
      parent: THREE.Object3D,
      x: number,
      y: number,
      z: number,
      r = 0.075,
      len = 0.15,
    ) => {
      const m = new THREE.Mesh(SHARED_CYL_Z_GEO, jointMat);
      m.scale.set(r, r, len);
      m.position.set(x, y, z);
      m.castShadow = true;
      parent.add(m);
      return m;
    };

    const registerTelegraph = (
      mat: THREE.MeshStandardMaterial,
      sprite: THREE.Sprite,
      baseColor: number,
      baseScale: number,
    ) => {
      if (side === "left") {
        this.leftTelegraphMat = mat;
        this.leftTelegraphSprite = sprite;
        this.leftBaseGlowColor = baseColor;
        this.leftBaseGlowScale = baseScale;
      } else {
        this.rightTelegraphMat = mat;
        this.rightTelegraphSprite = sprite;
        this.rightBaseGlowColor = baseColor;
        this.rightBaseGlowScale = baseScale;
      }
    };

    // Shoulder mount joint
    addHinge(pivot, mirror * 0.08, 0, 0.02, 0.082, 0.16);

    switch (weaponId) {
      case "fist": {
        // Classic Block Puncher Ball-Punch Arm: twin slim truss rods + elbow hinge + big glowing sphere!
        const elbowX = mirror * 0.22;
        const elbowY = -0.14;
        const elbowZ = 0.42;

        // Twin parallel upper arm rods
        for (const offsetY of [-0.045, 0.045]) {
          const rod = new THREE.Mesh(SHARED_BOX_GEO, armMat);
          rod.scale.set(0.055, 0.048, 0.46);
          rod.position.set(mirror * 0.15, -0.07 + offsetY, 0.22);
          rod.rotation.y = mirror * 0.30;
          rod.rotation.x = 0.28;
          rod.castShadow = true;
          pivot.add(rod);
        }

        addHinge(pivot, elbowX, elbowY, elbowZ, 0.078, 0.16);

        // Forearm mechanical rod extending forward
        const forearm = new THREE.Mesh(SHARED_BOX_GEO, armMat);
        forearm.scale.set(0.085, 0.085, 0.56);
        forearm.position.set(elbowX * 0.65, elbowY, elbowZ + 0.28);
        forearm.rotation.y = -mirror * 0.14;
        forearm.castShadow = true;
        pivot.add(forearm);

        // Big smooth glowing fist sphere (signature Block Puncher visual!)
        const glowColor = theme.accent;
        const sphereMat = new THREE.MeshStandardMaterial({
          color: glowColor,
          emissive: glowColor,
          emissiveIntensity: 0.95,
          roughness: 0.18,
          metalness: 0.08,
        });
        const sphere = new THREE.Mesh(SHARED_SPHERE_GEO, sphereMat);
        sphere.scale.setScalar(0.195);
        sphere.position.set(elbowX * 0.35, elbowY, elbowZ + 0.62);
        sphere.castShadow = true;
        pivot.add(sphere);

        const glow = makeGlowSprite(glowColor, 0.88, 0.72);
        glow.position.copy(sphere.position);
        pivot.add(glow);

        registerTelegraph(sphereMat, glow, glowColor, 0.88);
        break;
      }

      case "hook": {
        // Exact "NEW PARTS! HOOK ARM": thick 2-segment L-bent mechanical arm + bright glowing sphere tip
        const elbowX = mirror * 0.56;
        const elbowY = -0.10;
        const elbowZ = 0.56;

        // Thick outer upper segment swinging wide
        const seg1 = new THREE.Mesh(SHARED_BOX_GEO, armMat);
        seg1.scale.set(0.11, 0.11, 0.70);
        seg1.position.set(mirror * 0.32, -0.05, 0.29);
        seg1.rotation.y = mirror * 0.72;
        seg1.castShadow = true;
        pivot.add(seg1);

        // Prominent cylindrical elbow hinge
        addHinge(pivot, elbowX, elbowY, elbowZ, 0.095, 0.18);

        // L-bent forearm sweeping sharply inward
        const tipPos = new THREE.Vector3(mirror * 0.02, elbowY, elbowZ + 0.56);
        const fdx = tipPos.x - elbowX;
        const fdz = tipPos.z - elbowZ;
        const fLen = Math.hypot(fdx, fdz);
        const seg2 = new THREE.Mesh(SHARED_BOX_GEO, armMat);
        seg2.scale.set(0.105, 0.105, fLen);
        seg2.position.set((elbowX + tipPos.x) * 0.5, elbowY, (elbowZ + tipPos.z) * 0.5);
        seg2.rotation.y = Math.atan2(fdx, fdz);
        seg2.castShadow = true;
        pivot.add(seg2);

        // Bright glowing sphere tip
        const glowColor = spec.accentColor;
        const sphereMat = new THREE.MeshStandardMaterial({
          color: glowColor,
          emissive: glowColor,
          emissiveIntensity: 1.05,
          roughness: 0.16,
          metalness: 0.08,
        });
        const sphere = new THREE.Mesh(SHARED_SPHERE_GEO, sphereMat);
        sphere.scale.setScalar(0.19);
        sphere.position.copy(tipPos);
        sphere.castShadow = true;
        pivot.add(sphere);

        const glow = makeGlowSprite(glowColor, 0.92, 0.76);
        glow.position.copy(tipPos);
        pivot.add(glow);

        registerTelegraph(sphereMat, glow, glowColor, 0.92);
        break;
      }

      case "hammer": {
        // Signature matte-grey heavy cylindrical drum hammer from Block Puncher screenshots!
        const elbowX = mirror * 0.24;
        const elbowY = -0.14;
        const elbowZ = 0.40;

        const upper = new THREE.Mesh(SHARED_BOX_GEO, armMat);
        upper.scale.set(0.11, 0.11, 0.44);
        upper.position.set(mirror * 0.16, -0.07, 0.20);
        upper.rotation.y = mirror * 0.35;
        upper.castShadow = true;
        pivot.add(upper);

        addHinge(pivot, elbowX, elbowY, elbowZ, 0.095, 0.18);

        const shaft = new THREE.Mesh(SHARED_BOX_GEO, armMat);
        shaft.scale.set(0.10, 0.10, 0.56);
        shaft.position.set(elbowX * 0.72, elbowY, elbowZ + 0.28);
        shaft.castShadow = true;
        pivot.add(shaft);

        // Voxel collar clamp at base of cylinder
        const clampMat = makePlasticMat(theme.primary, { useVoxelTex: true });
        this.flashMaterials.push(clampMat);
        const clamp = new THREE.Mesh(SHARED_BOX_GEO, clampMat);
        clamp.scale.set(0.28, 0.28, 0.16);
        clamp.position.set(elbowX * 0.65, elbowY, elbowZ + 0.54);
        clamp.castShadow = true;
        pivot.add(clamp);

        // Massive smooth matte-grey cylinder drum mallet
        const drumMat = new THREE.MeshStandardMaterial({
          color: 0x7c8494,
          roughness: 0.42,
          metalness: 0.22,
        });
        const drum = new THREE.Mesh(SHARED_CYL_Y_GEO, drumMat);
        drum.rotation.z = Math.PI / 2;
        drum.scale.set(0.28, 0.66, 0.28);
        drum.position.set(elbowX * 0.65, elbowY, elbowZ + 0.84);
        drum.castShadow = true;
        pivot.add(drum);

        // Glowing warning core strip around drum center
        const bandMat = new THREE.MeshStandardMaterial({
          color: 0xffffff,
          emissive: spec.accentColor,
          emissiveIntensity: 0.9,
          roughness: 0.2,
          metalness: 0.2,
        });
        const band = new THREE.Mesh(SHARED_CYL_Y_GEO, bandMat);
        band.rotation.z = Math.PI / 2;
        band.scale.set(0.295, 0.12, 0.295);
        band.position.copy(drum.position);
        pivot.add(band);

        const glow = makeGlowSprite(spec.accentColor, 0.95, 0.55);
        glow.position.copy(drum.position);
        pivot.add(glow);

        registerTelegraph(bandMat, glow, spec.accentColor, 0.95);
        break;
      }

      case "sword": {
        // Massive white-hot core + golden/cyan neon bloom rectangular energy blade (from boss screenshot!)
        const elbowX = mirror * 0.22;
        const elbowY = -0.14;
        const elbowZ = 0.36;

        // Twin narrow linkage rods leading into the hilt
        for (const offsetX of [-0.05, 0.05]) {
          const rod = new THREE.Mesh(SHARED_BOX_GEO, armMat);
          rod.scale.set(0.045, 0.05, 0.44);
          rod.position.set(mirror * 0.14 + offsetX, -0.07, 0.19);
          rod.rotation.y = mirror * 0.26;
          rod.castShadow = true;
          pivot.add(rod);
        }

        addHinge(pivot, elbowX, elbowY, elbowZ, 0.088, 0.16);

        // Metallic hilt & guard grounding the beam blade
        const hiltMat = new THREE.MeshStandardMaterial({
          color: 0x3b4252,
          roughness: 0.35,
          metalness: 0.55,
        });
        const hilt = new THREE.Mesh(SHARED_BOX_GEO, hiltMat);
        hilt.scale.set(0.16, 0.24, 0.20);
        hilt.position.set(elbowX * 0.85, elbowY, elbowZ + 0.13);
        hilt.castShadow = true;
        pivot.add(hilt);

        const guard = new THREE.Mesh(SHARED_BOX_GEO, hiltMat);
        guard.scale.set(0.22, 0.34, 0.07);
        guard.position.set(elbowX * 0.85, elbowY, elbowZ + 0.24);
        guard.castShadow = true;
        pivot.add(guard);

        // White-hot core beam blade
        const bladeColor = spec.accentColor;
        const bladeMat = new THREE.MeshStandardMaterial({
          color: 0xffffff,
          emissive: 0xffffff,
          emissiveIntensity: 1.8,
          roughness: 0.05,
          metalness: 0.0,
        });
        const bladeCore = new THREE.Mesh(SHARED_BOX_GEO, bladeMat);
        bladeCore.scale.set(0.10, 0.26, 1.22);
        bladeCore.position.set(elbowX * 0.85, elbowY, elbowZ + 0.86);
        pivot.add(bladeCore);

        // Outer neon bloom shell
        const auraMat = new THREE.MeshBasicMaterial({
          color: bladeColor,
          transparent: true,
          opacity: 0.42,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        });
        const aura = new THREE.Mesh(SHARED_BOX_GEO, auraMat);
        aura.scale.set(0.19, 0.36, 1.30);
        aura.position.copy(bladeCore.position);
        pivot.add(aura);

        const glow = makeGlowSprite(bladeColor, 1.38, 0.72);
        glow.position.set(elbowX * 0.85, elbowY, elbowZ + 0.94);
        pivot.add(glow);

        registerTelegraph(bladeMat, glow, bladeColor, 1.38);
        break;
      }

      case "shield": {
        // Mechanical linkage arm + multi-voxel block shield plate + glowing center core
        const elbowX = mirror * 0.20;
        const elbowY = -0.10;
        const elbowZ = 0.40;

        const armBar = new THREE.Mesh(SHARED_BOX_GEO, armMat);
        armBar.scale.set(0.095, 0.095, 0.48);
        armBar.position.set(mirror * 0.13, -0.05, 0.21);
        armBar.rotation.y = mirror * 0.26;
        armBar.castShadow = true;
        pivot.add(armBar);

        addHinge(pivot, elbowX, elbowY, elbowZ, 0.088, 0.16);

        // Voxel-grid shield plate (5x6 voxels) matching the character's block aesthetic
        const shieldGroup = new THREE.Group();
        shieldGroup.position.set(elbowX * 0.55 - mirror * 0.06, elbowY + 0.08, elbowZ + 0.30);
        pivot.add(shieldGroup);

        const plateMat = makePlasticMat(theme.primary, {
          useVoxelTex: true,
          roughness: 0.32,
          metalness: 0.1,
        });
        this.flashMaterials.push(plateMat);

        const cols = 5;
        const rows = 6;
        const shieldInst = new THREE.InstancedMesh(
          SHARED_VOXEL_GEO,
          plateMat,
          cols * rows,
        );
        shieldInst.castShadow = true;
        shieldInst.receiveShadow = true;
        let idx = 0;
        for (let cx = 0; cx < cols; cx++) {
          for (let cy = 0; cy < rows; cy++) {
            const m = new THREE.Matrix4().makeTranslation(
              (cx - (cols - 1) / 2) * VOXEL_PITCH * 1.15,
              (cy - (rows - 1) / 2) * VOXEL_PITCH * 1.15,
              0,
            );
            shieldInst.setMatrixAt(idx++, m);
          }
        }
        shieldInst.instanceMatrix.needsUpdate = true;
        shieldGroup.add(shieldInst);

        const coreMat = new THREE.MeshStandardMaterial({
          color: 0xffffff,
          emissive: spec.accentColor,
          emissiveIntensity: 1.15,
          roughness: 0.15,
          metalness: 0.1,
        });
        const core = new THREE.Mesh(SHARED_SPHERE_GEO, coreMat);
        core.scale.set(0.14, 0.14, 0.07);
        core.position.set(0, 0, 0.075);
        shieldGroup.add(core);

        const glow = makeGlowSprite(spec.accentColor, 0.92, 0.72);
        glow.position.set(0, 0, 0.12);
        shieldGroup.add(glow);

        registerTelegraph(coreMat, glow, spec.accentColor, 0.92);
        break;
      }

      case "spring": {
        // Signature W-shaped Zig-Zag Accordion Linkage Arm (seen on purple enemy in Block Puncher!)
        const segments: THREE.Mesh[] = [];
        const joints: THREE.Mesh[] = [];

        for (let i = 0; i < 4; i++) {
          const seg = new THREE.Mesh(SHARED_BOX_GEO, armMat);
          seg.scale.set(0.068, 0.068, 0.42);
          seg.castShadow = true;
          pivot.add(seg);
          segments.push(seg);

          const j = new THREE.Mesh(SHARED_CYL_Z_GEO, jointMat);
          j.scale.set(0.064, 0.064, 0.13);
          j.castShadow = true;
          pivot.add(j);
          joints.push(j);
        }

        const tipGroup = new THREE.Group();
        pivot.add(tipGroup);

        const glowColor = spec.accentColor;
        const sphereMat = new THREE.MeshStandardMaterial({
          color: glowColor,
          emissive: glowColor,
          emissiveIntensity: 1.0,
          roughness: 0.18,
          metalness: 0.1,
        });
        const sphere = new THREE.Mesh(SHARED_SPHERE_GEO, sphereMat);
        sphere.scale.setScalar(0.195);
        sphere.castShadow = true;
        tipGroup.add(sphere);

        const glow = makeGlowSprite(glowColor, 0.9, 0.72);
        tipGroup.add(glow);

        const springRig: SpringLinkRig = { segments, joints, tipGroup, mirror };
        if (side === "left") {
          this.leftSpringRig = springRig;
        } else {
          this.rightSpringRig = springRig;
        }
        this.updateSpringAccordion(springRig, 0.92);
        registerTelegraph(sphereMat, glow, glowColor, 0.9);
        break;
      }
    }
  }

  private updateSpringAccordion(rig: SpringLinkRig, stretch: number): void {
    // 4-segment W-shaped zig-zag that unfolds straighter as stretch increases
    const segLen = 0.42;
    const zStep = Math.min(segLen * 0.95, 0.185 * stretch);
    const xAmp = Math.sqrt(Math.max(0.004, segLen * segLen - zStep * zStep));
    const baseY = -0.12;
    const startX = rig.mirror * 0.12;
    const startZ = 0.06;

    const pts: Array<{ x: number; z: number }> = [{ x: startX, z: startZ }];
    for (let i = 1; i <= 4; i++) {
      const zig = i % 2 === 1 ? rig.mirror * xAmp : 0;
      pts.push({
        x: startX + zig,
        z: startZ + i * zStep,
      });
    }

    for (let i = 0; i < 4; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const len = Math.hypot(dx, dz);

      const seg = rig.segments[i];
      seg.position.set((a.x + b.x) * 0.5, baseY, (a.z + b.z) * 0.5);
      seg.scale.z = len;
      seg.rotation.y = Math.atan2(dx, dz);

      const joint = rig.joints[i];
      joint.position.set(b.x, baseY, b.z);
    }

    const end = pts[4];
    rig.tipGroup.position.set(end.x, baseY, end.z + 0.16);
  }

  private updateVoxelDamage(hpRatio: number, isKoLoser: boolean): void {
    if (!this.voxelInstanced) return;

    // Ensure world matrix is up to date before sampling broken voxel world positions
    this.upperBody.updateWorldMatrix(true, false);

    let changed = false;

    for (let i = 0; i < this.voxelCells.length; i++) {
      const cell = this.voxelCells[i];
      const shouldBeAlive = isKoLoser
        ? !cell.isHead && cell.localPos.y < VOXEL_PITCH * 3.5
        : hpRatio >= cell.threshold;

      if (cell.alive !== shouldBeAlive) {
        if (cell.alive && !shouldBeAlive && hpRatio < this.lastHeadHpRatio) {
          // Record world position of the shattered cube for juicy block burst!
          const wp = cell.localPos.clone().applyMatrix4(this.torsoGroup.matrixWorld);
          this.brokenVoxelQueue.push(wp);
        }
        cell.alive = shouldBeAlive;
        this.voxelTempMatrix.compose(
          cell.localPos,
          this.voxelIdentityQuat,
          shouldBeAlive ? this.voxelOneScale : this.voxelZeroScale,
        );
        this.voxelInstanced.setMatrixAt(i, this.voxelTempMatrix);
        changed = true;
      }
    }

    if (changed) {
      this.voxelInstanced.instanceMatrix.needsUpdate = true;
    }
    this.lastHeadHpRatio = hpRatio;

    // Strict local voxel support check directly behind each eye so eyes never float in empty craters!
    for (const eye of this.eyes) {
      if (isKoLoser) {
        eye.group.visible = false;
        continue;
      }
      const eyeTargetX = eye.basePos.x;
      const eyeTargetY = this.headCenterLocalY + eye.basePos.y;
      let directSupport = 0;
      for (let i = 0; i < this.voxelCells.length; i++) {
        const cell = this.voxelCells[i];
        if (!cell.alive || !cell.isHead) continue;
        if (
          Math.abs(cell.localPos.x - eyeTargetX) < VOXEL_PITCH * 1.45 &&
          Math.abs(cell.localPos.y - eyeTargetY) < VOXEL_PITCH * 1.45
        ) {
          directSupport++;
        }
      }
      eye.group.visible = directSupport >= 2;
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

    const swayX = -state.sway * 1.12;
    const idleBob = Math.sin(timeSec * 4.8 + state.id * 1.7) * 0.045;
    const bodyY = HIP_BASE_Y + idleBob - Math.abs(state.sway) * 0.11;
    const bodyRotZ = state.sway * 0.28;

    this.upperBody.position.x = swayX;
    this.upperBody.position.y = bodyY;
    this.upperBody.rotation.z = bodyRotZ;

    if (isKoLoser) {
      this.upperBody.rotation.x = -0.52;
      this.upperBody.position.z = -0.32;
    } else {
      if (state.stunTimer > 0) {
        this.upperBody.rotation.x = -0.20 + Math.sin(timeSec * 24) * 0.07;
        this.upperBody.rotation.y = Math.sin(timeSec * 18) * 0.18;
      } else {
        this.upperBody.rotation.x = -state.hitFlash * 0.30;
        this.upperBody.rotation.y = -state.sway * 0.16;
      }
      this.upperBody.position.z = -state.hitFlash * 0.22;
    }

    // Update 2-link mechanical spider legs every frame to track sway & bounce!
    this.updateMechanicalLegs(swayX, bodyY, bodyRotZ);

    // Real-time voxel cratering based on headHp
    const hpRatio = Math.max(0, state.headHp / Math.max(1, state.maxHeadHp));
    this.updateVoxelDamage(hpRatio, isKoLoser);

    // Expressive googly eye pupil motion (sway tracking, stun swirl, hit shock)
    for (const eye of this.eyes) {
      if (!eye.group.visible) continue;
      if (state.stunTimer > 0) {
        const a = timeSec * 12 * eye.sideTag;
        eye.pupil.position.x = Math.cos(a) * 0.036;
        eye.pupil.position.y = Math.sin(a) * 0.036;
      } else if (state.hitFlash > 0.15) {
        eye.pupil.position.x = eye.sideTag * 0.028;
        eye.pupil.position.y = 0.022;
      } else {
        eye.pupil.position.x = -state.sway * 0.025 + Math.sin(timeSec * 3.1) * 0.008;
        eye.pupil.position.y = Math.cos(timeSec * 2.4 + eye.sideTag) * 0.008;
      }
    }

    // Floating Boss Crown wobble
    if (this.crownGroup) {
      this.crownGroup.visible = !isKoLoser;
      this.crownGroup.position.y = 0.56 + Math.sin(timeSec * 5.0) * 0.045;
      this.crownGroup.rotation.z = -0.26 + Math.sin(timeSec * 3.2) * 0.08;
    }

    // Hit flash / Just Dodge glow highlight
    for (const mat of this.flashMaterials) {
      if (state.hitFlash > 0.05) {
        mat.emissive.setHex(0xffffff);
        mat.emissiveIntensity = state.hitFlash * 0.7;
      } else if (state.justDodgeBuffTimer > 0) {
        mat.emissive.setHex(0x00f5d4);
        mat.emissiveIntensity = 0.28 + Math.sin(timeSec * 18) * 0.14;
      } else {
        mat.emissive.setHex(0x000000);
        mat.emissiveIntensity = 0;
      }
    }

    this.animateArm("left", state.leftArm, timeSec);
    this.animateArm("right", state.rightArm, timeSec);
  }

  /** Idle bounce animation for Garage showcase */
  public animateGarageIdle(timeSec: number): void {
    const idleBob = Math.sin(timeSec * 3.4) * 0.045;
    const swayX = Math.sin(timeSec * 1.4) * 0.14;
    const bodyY = HIP_BASE_Y + idleBob;
    const bodyRotZ = -swayX * 0.22;

    this.upperBody.position.set(swayX, bodyY, 0);
    this.upperBody.rotation.set(0, 0, bodyRotZ);
    this.updateMechanicalLegs(swayX, bodyY, bodyRotZ);

    for (const eye of this.eyes) {
      eye.group.visible = true;
      eye.pupil.position.x = Math.sin(timeSec * 1.8) * 0.02;
      eye.pupil.position.y = Math.cos(timeSec * 2.2) * 0.01;
    }
    if (this.crownGroup) {
      this.crownGroup.position.y = 0.56 + Math.sin(timeSec * 4.5) * 0.04;
    }

    this.leftWeaponPivot.position.set(0, Math.sin(timeSec * 3.8) * 0.03, 0);
    this.leftWeaponPivot.rotation.set(0, 0, 0);
    this.rightWeaponPivot.position.set(
      0,
      Math.sin(timeSec * 3.8 + Math.PI) * 0.03,
      0,
    );
    this.rightWeaponPivot.rotation.set(0, 0, 0);
  }

  private animateArm(side: ArmSide, arm: ArmState, timeSec: number): void {
    const group = side === "left" ? this.leftArmGroup : this.rightArmGroup;
    const pivot = side === "left" ? this.leftWeaponPivot : this.rightWeaponPivot;
    const springRig = side === "left" ? this.leftSpringRig : this.rightSpringRig;
    const telegraphMat =
      side === "left" ? this.leftTelegraphMat : this.rightTelegraphMat;
    const telegraphSprite =
      side === "left" ? this.leftTelegraphSprite : this.rightTelegraphSprite;
    const baseGlowColor =
      side === "left" ? this.leftBaseGlowColor : this.rightBaseGlowColor;
    const baseGlowScale =
      side === "left" ? this.leftBaseGlowScale : this.rightBaseGlowScale;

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

    const aimOffsetX =
      arm.targetZone === "rightArm" ? 0.52 : arm.targetZone === "leftArm" ? -0.52 : 0;
    const aimOffsetY = arm.targetZone === "head" ? 0.34 : 0.02;

    if (arm.phase === "idle") {
      if (arm.guardActive) {
        posX = -mirror * 0.16;
        posY = 0.14;
        posZ = 0.18;
        rotY = -mirror * 0.28;
      }
    } else if (arm.phase === "charging") {
      const tremble = arm.charge > 0.65 ? Math.sin(timeSec * 55) * 0.03 * arm.charge : 0;
      posX = mirror * 0.16 * arm.charge + tremble;
      posY = -0.05 * arm.charge + tremble;
      posZ = -0.52 * arm.charge;
      rotX = spec.trajectory === "overhead" ? -0.6 * arm.charge : 0.12 * arm.charge;
      rotY = mirror * 0.25 * arm.charge;
      if (spec.trajectory === "spring") {
        springStretch = Math.max(0.55, 1 - 0.42 * arm.charge);
      }
    } else if (arm.phase === "windup") {
      const t = Math.min(1, arm.phaseTimer / Math.max(0.01, arm.phaseDuration));
      const back = Math.sin(t * Math.PI * 0.5);
      posZ = -0.58 - 0.30 * back;
      if (spec.trajectory === "hook") {
        posX = mirror * (0.42 + 0.45 * back);
        rotY = mirror * 0.92 * back;
      } else if (spec.trajectory === "overhead") {
        posY = 0.58 * back;
        rotX = -1.1 * back;
      } else if (spec.trajectory === "slash") {
        posX = mirror * 0.36 * back;
        rotZ = mirror * 0.78 * back;
      } else if (spec.trajectory === "spring") {
        springStretch = 0.55;
        posX = mirror * 0.14 * back;
      } else {
        posX = mirror * 0.16 * back;
      }
    } else if (arm.phase === "active") {
      const t = Math.min(1, arm.phaseTimer / Math.max(0.01, arm.phaseDuration));
      const snap = Math.sin(Math.min(1, t * 2.2) * Math.PI * 0.5);
      const reach = 2.45 * spec.reach;

      posZ = -0.3 + reach * snap;
      posX = aimOffsetX * snap;
      posY = aimOffsetY * snap;

      if (spec.trajectory === "hook") {
        const arc = Math.sin(t * Math.PI);
        posX = mirror * 0.85 * (1 - snap) + aimOffsetX * snap - mirror * 0.24 * snap;
        posZ = -0.15 + reach * 0.9 * snap + arc * 0.26;
        rotY = mirror * (0.9 - 1.65 * snap);
      } else if (spec.trajectory === "overhead") {
        rotX = -1.05 + 1.52 * snap;
        posY = 0.52 * (1 - snap) + aimOffsetY * snap;
      } else if (spec.trajectory === "slash") {
        rotZ = mirror * (0.85 - 1.6 * snap);
        rotY = -mirror * 0.48 * snap;
      } else if (spec.trajectory === "spring") {
        springStretch = 1 + 1.12 * snap;
        posZ = -0.15 + reach * 0.72 * snap;
      }
    } else if (arm.phase === "recover") {
      const t = Math.min(1, arm.phaseTimer / Math.max(0.01, arm.phaseDuration));
      const ease = 1 - t;
      const overshoot = arm.wasJustDodged ? 1.24 : 1.0;
      posZ = 1.75 * spec.reach * ease * overshoot;
      posX = aimOffsetX * ease;
      posY = aimOffsetY * ease - (arm.wasJustDodged ? 0.18 * ease : 0);
      if (spec.trajectory === "spring") {
        springStretch = 1 + 0.75 * ease;
      }
    }

    // Low-HP arm damage jitter
    const hpRatio = arm.hp / Math.max(1, arm.maxHp);
    if (hpRatio < 0.35) {
      posX += Math.sin(timeSec * 38) * 0.028;
      posY += Math.cos(timeSec * 44) * 0.028;
    }

    pivot.position.set(posX, posY, posZ);
    pivot.rotation.set(rotX, rotY, rotZ);

    if (springRig) {
      this.updateSpringAccordion(springRig, springStretch);
    }

    // Telegraph & Charge Glow Feedback
    if (telegraphMat && telegraphSprite) {
      const spriteMat = telegraphSprite.material as THREE.SpriteMaterial;
      if (arm.phase === "windup") {
        const warnHex = arm.isCounter ? 0x00f5d4 : 0xff2a55;
        telegraphMat.emissive.setHex(warnHex);
        telegraphMat.emissiveIntensity = 2.2;
        spriteMat.color.setHex(warnHex);
        spriteMat.opacity = 0.98;
        telegraphSprite.scale.setScalar(baseGlowScale * 1.48);
      } else if (arm.phase === "active") {
        const hitHex = arm.isCounter ? 0x00f5d4 : baseGlowColor;
        telegraphMat.emissive.setHex(hitHex);
        telegraphMat.emissiveIntensity = 2.0;
        spriteMat.color.setHex(hitHex);
        spriteMat.opacity = 0.95;
        telegraphSprite.scale.setScalar(baseGlowScale * 1.32);
      } else if (arm.phase === "charging") {
        telegraphMat.emissive.setHex(baseGlowColor);
        telegraphMat.emissiveIntensity = 1.1 + arm.charge * 1.3;
        spriteMat.color.setHex(baseGlowColor);
        spriteMat.opacity = 0.78 + arm.charge * 0.22;
        telegraphSprite.scale.setScalar(baseGlowScale * (1.0 + arm.charge * 0.42));
      } else if (hpRatio < 0.35) {
        telegraphMat.emissive.setHex(0xff3333);
        telegraphMat.emissiveIntensity = 1.1;
        spriteMat.color.setHex(0xff3333);
        spriteMat.opacity = 0.75;
        telegraphSprite.scale.setScalar(baseGlowScale * 0.95);
      } else {
        telegraphMat.emissive.setHex(baseGlowColor);
        telegraphMat.emissiveIntensity = arm.weaponId === "sword" ? 1.65 : 1.05;
        spriteMat.color.setHex(baseGlowColor);
        spriteMat.opacity = 0.72;
        telegraphSprite.scale.setScalar(baseGlowScale);
      }
    }
  }

  public getWorldTargetPosition(zone: TargetZone): THREE.Vector3 {
    const out = new THREE.Vector3();
    if (zone === "head") {
      this.headGroup.getWorldPosition(out);
      return out;
    }
    const armGroup = zone === "leftArm" ? this.leftShoulder : this.rightShoulder;
    armGroup.getWorldPosition(out);
    out.y -= 0.08;
    return out;
  }
}
