import * as THREE from "three";
import { getGlowTexture, getVoxelFaceTexture } from "./RobotMesh";

interface DebrisPiece {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  rotVel: THREE.Vector3;
  life: number;
  maxLife: number;
  halfSize: number;
}

interface ShockRing {
  mesh: THREE.Mesh;
  life: number;
  maxLife: number;
  maxScale: number;
}

interface GlowBurst {
  sprite: THREE.Sprite;
  life: number;
  maxLife: number;
  startScale: number;
  endScale: number;
}

export class EffectsManager {
  private readonly group = new THREE.Group();
  private debris: DebrisPiece[] = [];
  private rings: ShockRing[] = [];
  private bursts: GlowBurst[] = [];
  private sharedBoxGeo = new THREE.BoxGeometry(1, 1, 1);
  private sharedRingGeo = new THREE.RingGeometry(0.28, 0.42, 24);

  constructor(scene: THREE.Scene) {
    scene.add(this.group);
  }

  /** Spawns glowing mini-voxel cubes directly from shattered voxel world coordinates */
  public spawnVoxelScatter(
    positions: THREE.Vector3[],
    primaryColor: number,
    accentColor: number,
  ): void {
    const voxelTex = getVoxelFaceTexture();
    const maxCount = Math.min(positions.length, 32);

    for (let i = 0; i < maxCount; i++) {
      const origin = positions[i];
      const useAccent = Math.random() < 0.35;
      const color = useAccent ? accentColor : primaryColor;
      const size = 0.088 + Math.random() * 0.042;

      const mat = new THREE.MeshStandardMaterial({
        color,
        map: voxelTex,
        roughness: 0.25,
        metalness: 0.05,
        emissive: color,
        emissiveIntensity: useAccent ? 1.15 : 0.65,
      });

      const mesh = new THREE.Mesh(this.sharedBoxGeo, mat);
      mesh.scale.setScalar(size);
      mesh.position.copy(origin);
      mesh.rotation.set(
        Math.random() * Math.PI,
        Math.random() * Math.PI,
        Math.random() * Math.PI,
      );
      mesh.castShadow = true;
      this.group.add(mesh);

      const theta = Math.random() * Math.PI * 2;
      const horiz = 1.8 + Math.random() * 4.4;
      const vel = new THREE.Vector3(
        Math.cos(theta) * horiz,
        3.2 + Math.random() * 4.6,
        Math.sin(theta) * horiz,
      );

      const rotVel = new THREE.Vector3(
        (Math.random() - 0.5) * 16,
        (Math.random() - 0.5) * 16,
        (Math.random() - 0.5) * 16,
      );

      const maxLife = 1.15 + Math.random() * 0.55;
      this.debris.push({
        mesh,
        vel,
        rotVel,
        life: maxLife,
        maxLife,
        halfSize: size * 0.5,
      });
    }
  }

  public spawnBlockBurst(
    origin: THREE.Vector3,
    colors: number[],
    count: number,
    options?: {
      speed?: number;
      sizeMin?: number;
      sizeMax?: number;
      upBias?: number;
      life?: number;
    },
  ): void {
    const speed = options?.speed ?? 6.2;
    const sizeMin = options?.sizeMin ?? 0.08;
    const sizeMax = options?.sizeMax ?? 0.16;
    const upBias = options?.upBias ?? 3.8;
    const maxLife = options?.life ?? 1.4;
    const voxelTex = getVoxelFaceTexture();

    for (let i = 0; i < count; i++) {
      const size = sizeMin + Math.random() * (sizeMax - sizeMin);
      const color = colors[Math.floor(Math.random() * colors.length)];
      const mat = new THREE.MeshStandardMaterial({
        color,
        map: voxelTex,
        roughness: 0.25,
        metalness: 0.08,
        emissive: color,
        emissiveIntensity: 0.72,
      });

      const mesh = new THREE.Mesh(this.sharedBoxGeo, mat);
      mesh.scale.setScalar(size);
      mesh.position.copy(origin).add(
        new THREE.Vector3(
          (Math.random() - 0.5) * 0.35,
          (Math.random() - 0.5) * 0.35,
          (Math.random() - 0.5) * 0.35,
        ),
      );
      mesh.rotation.set(
        Math.random() * Math.PI,
        Math.random() * Math.PI,
        Math.random() * Math.PI,
      );
      mesh.castShadow = true;
      this.group.add(mesh);

      const theta = Math.random() * Math.PI * 2;
      const horiz = (0.35 + Math.random() * 0.85) * speed;
      const vel = new THREE.Vector3(
        Math.cos(theta) * horiz,
        upBias + Math.random() * speed * 0.75,
        Math.sin(theta) * horiz,
      );

      const rotVel = new THREE.Vector3(
        (Math.random() - 0.5) * 15,
        (Math.random() - 0.5) * 15,
        (Math.random() - 0.5) * 15,
      );

      this.debris.push({
        mesh,
        vel,
        rotVel,
        life: maxLife * (0.75 + Math.random() * 0.45),
        maxLife,
        halfSize: size * 0.5,
      });
    }
  }

  public spawnFlashBurst(
    origin: THREE.Vector3,
    color: number,
    endScale = 2.4,
    duration = 0.24,
  ): void {
    const mat = new THREE.SpriteMaterial({
      map: getGlowTexture(),
      color,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.position.copy(origin);
    sprite.scale.setScalar(0.5);
    this.group.add(sprite);

    this.bursts.push({
      sprite,
      life: duration,
      maxLife: duration,
      startScale: 0.5,
      endScale,
    });
  }

  public spawnShockRing(
    origin: THREE.Vector3,
    color: number,
    maxScale = 3.2,
    duration = 0.32,
  ): void {
    const mat = new THREE.MeshBasicMaterial({
      color,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(this.sharedRingGeo, mat);
    mesh.position.copy(origin);
    mesh.scale.setScalar(0.25);
    this.group.add(mesh);

    this.rings.push({
      mesh,
      life: duration,
      maxLife: duration,
      maxScale,
    });
  }

  public update(dt: number, camera: THREE.Camera): void {
    const gravity = -15.5;

    for (let i = this.debris.length - 1; i >= 0; i--) {
      const p = this.debris[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.group.remove(p.mesh);
        (p.mesh.material as THREE.Material).dispose();
        this.debris.splice(i, 1);
        continue;
      }

      p.vel.y += gravity * dt;
      p.mesh.position.addScaledVector(p.vel, dt);
      p.mesh.rotation.x += p.rotVel.x * dt;
      p.mesh.rotation.y += p.rotVel.y * dt;
      p.mesh.rotation.z += p.rotVel.z * dt;

      if (p.mesh.position.y < p.halfSize) {
        p.mesh.position.y = p.halfSize;
        p.vel.y = Math.abs(p.vel.y) * 0.42;
        p.vel.x *= 0.78;
        p.vel.z *= 0.78;
        p.rotVel.multiplyScalar(0.8);
      }

      const remainRatio = p.life / p.maxLife;
      if (remainRatio < 0.25) {
        const s = (remainRatio / 0.25) * p.halfSize * 2;
        p.mesh.scale.setScalar(Math.max(0.001, s));
      }
    }

    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.life -= dt;
      if (r.life <= 0) {
        this.group.remove(r.mesh);
        (r.mesh.material as THREE.Material).dispose();
        this.rings.splice(i, 1);
        continue;
      }
      const progress = 1 - r.life / r.maxLife;
      const eased = 1 - Math.pow(1 - progress, 3);
      r.mesh.scale.setScalar(0.3 + r.maxScale * eased);
      r.mesh.quaternion.copy(camera.quaternion);
      (r.mesh.material as THREE.MeshBasicMaterial).opacity =
        (1 - progress) * 0.9;
    }

    for (let i = this.bursts.length - 1; i >= 0; i--) {
      const b = this.bursts[i];
      b.life -= dt;
      if (b.life <= 0) {
        this.group.remove(b.sprite);
        (b.sprite.material as THREE.Material).dispose();
        this.bursts.splice(i, 1);
        continue;
      }
      const progress = 1 - b.life / b.maxLife;
      const eased = 1 - Math.pow(1 - progress, 2);
      const scale = b.startScale + (b.endScale - b.startScale) * eased;
      b.sprite.scale.setScalar(scale);
      (b.sprite.material as THREE.SpriteMaterial).opacity =
        (1 - progress) * 0.95;
    }
  }

  public clear(): void {
    for (const p of this.debris) {
      this.group.remove(p.mesh);
      (p.mesh.material as THREE.Material).dispose();
    }
    this.debris = [];

    for (const r of this.rings) {
      this.group.remove(r.mesh);
      (r.mesh.material as THREE.Material).dispose();
    }
    this.rings = [];

    for (const b of this.bursts) {
      this.group.remove(b.sprite);
      (b.sprite.material as THREE.Material).dispose();
    }
    this.bursts = [];
  }
}
