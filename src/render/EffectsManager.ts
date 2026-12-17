import * as THREE from "three";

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

export class EffectsManager {
  private readonly group = new THREE.Group();
  private debris: DebrisPiece[] = [];
  private rings: ShockRing[] = [];
  private sharedBoxGeo = new THREE.BoxGeometry(1, 1, 1);
  private sharedRingGeo = new THREE.RingGeometry(0.28, 0.42, 24);

  constructor(scene: THREE.Scene) {
    scene.add(this.group);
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
    const speed = options?.speed ?? 6.5;
    const sizeMin = options?.sizeMin ?? 0.1;
    const sizeMax = options?.sizeMax ?? 0.24;
    const upBias = options?.upBias ?? 3.6;
    const maxLife = options?.life ?? 1.4;

    for (let i = 0; i < count; i++) {
      const size = sizeMin + Math.random() * (sizeMax - sizeMin);
      const color = colors[Math.floor(Math.random() * colors.length)];
      const mat = new THREE.MeshStandardMaterial({
        color,
        roughness: 0.35,
        metalness: 0.25,
        emissive: color,
        emissiveIntensity: 0.15,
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
        (Math.random() - 0.5) * 14,
        (Math.random() - 0.5) * 14,
        (Math.random() - 0.5) * 14,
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

      // Floor bounce on boxing ring mat
      if (p.mesh.position.y < p.halfSize) {
        p.mesh.position.y = p.halfSize;
        p.vel.y = Math.abs(p.vel.y) * 0.42;
        p.vel.x *= 0.78;
        p.vel.z *= 0.78;
        p.rotVel.multiplyScalar(0.8);
      }

      // Shrink cleanly in last 25% of life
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
  }
}
