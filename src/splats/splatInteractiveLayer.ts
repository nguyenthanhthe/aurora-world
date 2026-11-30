import * as THREE from 'three';
import type { LandmarkId } from '../types/world';

export interface RelicSpec {
  readonly id: string;
  readonly label: string;
  readonly pos: readonly [number, number, number];
}

export interface WorldColliderEntry {
  readonly id: LandmarkId;
  readonly gridN: number;
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
  readonly scaleD: number;
  readonly heights: readonly number[];
  readonly relics: readonly RelicSpec[];
  readonly portalPos: readonly [number, number, number];
}

export interface ColliderManifest {
  readonly version: number;
  readonly worlds: Record<string, WorldColliderEntry>;
}

interface ActiveRelic {
  readonly id: string;
  readonly label: string;
  readonly mesh: THREE.Mesh;
  readonly halo: THREE.Mesh;
  readonly baseY: number;
  activated: boolean;
}

interface FloatingLantern {
  readonly mesh: THREE.Mesh;
  readonly vel: THREE.Vector3;
  age: number;
}

export class SplatInteractiveLayer {
  readonly group = new THREE.Group();
  private colliders: Record<string, WorldColliderEntry> = {};
  private activeEntry: WorldColliderEntry | null = null;

  private portalGroup = new THREE.Group();
  private portalOuter: THREE.Mesh | null = null;
  private portalInner: THREE.Mesh | null = null;

  private relics: ActiveRelic[] = [];
  private collectedRelics = new Set<string>();

  private gliders: { group: THREE.Group; phase: number; radius: number; height: number; speed: number }[] = [];
  private motes: THREE.Points | null = null;
  private lanterns: FloatingLantern[] = [];

  private readonly raycaster = new THREE.Raycaster();
  private readonly ndcScratch = new THREE.Vector2();
  private readonly originCenter = new THREE.Vector3();

  private readonly onRelicCollected: (label: string, totalCollected: number, totalRelics: number) => void;

  constructor(
    scene: THREE.Scene,
    onRelicCollected: (label: string, totalCollected: number, totalRelics: number) => void
  ) {
    this.onRelicCollected = onRelicCollected;
    this.group.name = 'splat-interactive-layer';
    scene.add(this.group);

    // Soft scene lights for 3D interactive meshes (SplatMesh is self-lit)
    const hemi = new THREE.HemisphereLight(0xdff4ff, 0x3b5c42, 1.35);
    const dir = new THREE.DirectionalLight(0xfff5e0, 1.5);
    dir.position.set(40, 80, 30);
    this.group.add(hemi, dir);

    this.buildMotes();
  }

  async loadColliders(): Promise<void> {
    try {
      const resp = await fetch('splats/colliders.json');
      if (!resp.ok) return;
      const data = (await resp.json()) as ColliderManifest;
      this.colliders = data.worlds ?? {};
    } catch {
      // Graceful fallback if colliders.json unavailable
    }
  }

  getCollider(worldId: LandmarkId): WorldColliderEntry | null {
    return this.colliders[String(worldId)] ?? null;
  }

  sampleGroundY(worldId: LandmarkId, wx: number, wz: number, fallbackY: number): number {
    const c = this.colliders[String(worldId)];
    if (!c) return fallbackY;
    const n = c.gridN;
    const u = THREE.MathUtils.clamp(((wx - c.minX) / (c.maxX - c.minX)) * (n - 1), 0, n - 1.001);
    const v = THREE.MathUtils.clamp(((wz - c.minZ) / (c.maxZ - c.minZ)) * (n - 1), 0, n - 1.001);
    const x0 = Math.floor(u);
    const z0 = Math.floor(v);
    const tx = u - x0;
    const tz = v - z0;
    const h00 = c.heights[z0 * n + x0];
    const h10 = c.heights[z0 * n + x0 + 1];
    const h01 = c.heights[(z0 + 1) * n + x0];
    const h11 = c.heights[(z0 + 1) * n + x0 + 1];
    const h = (h00 * (1 - tx) + h10 * tx) * (1 - tz) + (h01 * (1 - tx) + h11 * tx) * tz;
    return Number.isFinite(h) ? h : fallbackY;
  }

  canWalkStep(worldId: LandmarkId, fromX: number, fromZ: number, toX: number, toZ: number, fallbackY: number): boolean {
    const dist = Math.hypot(toX - fromX, toZ - fromZ);
    if (dist < 1e-4) return true;
    const h0 = this.sampleGroundY(worldId, fromX, fromZ, fallbackY);
    const h1 = this.sampleGroundY(worldId, toX, toZ, fallbackY);
    const slope = (h1 - h0) / dist;
    // Block sheer uphill walls (> ~58 deg) while allowing smooth slopes & descents
    return slope <= 1.65;
  }

  getTotalRelicsCount(): number {
    return Object.values(this.colliders).reduce((acc, c) => acc + c.relics.length, 0) || 33;
  }

  getCollectedCount(): number {
    return this.collectedRelics.size;
  }

  setActiveWorld(worldId: LandmarkId, origin: THREE.Vector3, scaleD: number): void {
    this.activeEntry = this.colliders[String(worldId)] ?? null;
    this.originCenter.copy(origin);
    this.clearWorldEntities();

    if (!this.activeEntry) return;

    // 1. Subtle ethereal 3D Horizon Portal Gate (delicate holographic ring that never blocks the vista)
    const [px, py, pz] = this.activeEntry.portalPos;
    const portalRadius = THREE.MathUtils.clamp(scaleD * 0.018, 0.9, 1.9);
    this.portalGroup = new THREE.Group();
    this.portalGroup.position.set(px, py - 1.2, pz);

    const outerGeo = new THREE.TorusGeometry(portalRadius, portalRadius * 0.026, 12, 48);
    const outerMat = new THREE.MeshBasicMaterial({
      color: 0x7ef5e4,
      transparent: true,
      opacity: 0.48,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.portalOuter = new THREE.Mesh(outerGeo, outerMat);

    const innerGeo = new THREE.TorusGeometry(portalRadius * 0.82, portalRadius * 0.014, 10, 40);
    const innerMat = new THREE.MeshBasicMaterial({
      color: 0xffe49e,
      transparent: true,
      opacity: 0.36,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.portalInner = new THREE.Mesh(innerGeo, innerMat);

    const coreGeo = new THREE.CircleGeometry(portalRadius * 0.78, 32);
    const coreMat = new THREE.MeshBasicMaterial({
      color: 0x9efcf0,
      transparent: true,
      opacity: 0.09,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const core = new THREE.Mesh(coreGeo, coreMat);

    this.portalGroup.add(this.portalOuter, this.portalInner, core);
    this.group.add(this.portalGroup);

    // 2. Interactive Relic Crystal Beacons anchored on real 3DGS terrain
    const relicRadius = THREE.MathUtils.clamp(scaleD * 0.008, 0.32, 0.78);
    const crystalGeo = new THREE.OctahedronGeometry(relicRadius, 0);
    const haloGeo = new THREE.RingGeometry(relicRadius * 1.25, relicRadius * 1.5, 24);
    haloGeo.rotateX(-Math.PI / 2);

    for (const r of this.activeEntry.relics) {
      const done = this.collectedRelics.has(r.id);
      const mat = new THREE.MeshStandardMaterial({
        color: done ? 0xffd166 : 0x67f3dc,
        emissive: done ? 0xffaa2b : 0x18c4b0,
        emissiveIntensity: done ? 1.2 : 0.85,
        metalness: 0.3,
        roughness: 0.15,
        transparent: true,
        opacity: 0.76,
      });
      const mesh = new THREE.Mesh(crystalGeo, mat);
      mesh.position.set(r.pos[0], r.pos[1], r.pos[2]);
      mesh.userData = { relicId: r.id };

      const haloMat = new THREE.MeshBasicMaterial({
        color: done ? 0xffd166 : 0x67f3dc,
        transparent: true,
        opacity: 0.34,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const halo = new THREE.Mesh(haloGeo, haloMat);
      halo.position.set(r.pos[0], r.pos[1] - relicRadius * 1.1, r.pos[2]);

      this.group.add(mesh, halo);
      this.relics.push({ id: r.id, label: r.label, mesh, halo, baseY: r.pos[1], activated: done });
    }

    // 3. Autonomous Sky Gliders orbiting inside the 3DGS sky/arches
    for (let i = 0; i < 2; i++) {
      const glider = this.createGliderMesh(THREE.MathUtils.clamp(scaleD * 0.025, 1.0, 2.8));
      this.group.add(glider);
      this.gliders.push({
        group: glider,
        phase: i * Math.PI + 0.6,
        radius: scaleD * (0.34 + i * 0.14),
        height: origin.y + scaleD * (0.16 + i * 0.09),
        speed: 0.16 - i * 0.04,
      });
    }
  }

  private createGliderMesh(scale: number): THREE.Group {
    const g = new THREE.Group();
    const bodyGeo = new THREE.ConeGeometry(scale * 0.22, scale * 1.6, 5);
    bodyGeo.rotateX(Math.PI / 2);
    const bodyMat = new THREE.MeshStandardMaterial({
      color: 0xf4f8ff,
      emissive: 0x3b6e8c,
      emissiveIntensity: 0.35,
      metalness: 0.55,
      roughness: 0.25,
    });
    const wingGeo = new THREE.BoxGeometry(scale * 2.2, scale * 0.06, scale * 0.42);
    const wingMat = new THREE.MeshStandardMaterial({
      color: 0xe6f2ff,
      metalness: 0.45,
      roughness: 0.3,
    });
    const tailGlow = new THREE.Mesh(
      new THREE.SphereGeometry(scale * 0.16, 8, 8),
      new THREE.MeshBasicMaterial({ color: 0x67f3dc })
    );
    tailGlow.position.set(0, 0, scale * 0.85);
    g.add(new THREE.Mesh(bodyGeo, bodyMat), new THREE.Mesh(wingGeo, wingMat), tailGlow);
    return g;
  }

  private buildMotes(): void {
    const count = 160;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      positions[i * 3] = (Math.random() - 0.5) * 44;
      positions[i * 3 + 1] = (Math.random() - 0.5) * 18;
      positions[i * 3 + 2] = (Math.random() - 0.5) * 44;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.PointsMaterial({
      color: 0xfff8dc,
      size: 0.14,
      transparent: true,
      opacity: 0.52,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.motes = new THREE.Points(geo, mat);
    this.motes.frustumCulled = false;
    this.group.add(this.motes);
  }

  spawnLantern(camera: THREE.PerspectiveCamera): void {
    const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion).normalize();
    const geo = new THREE.SphereGeometry(0.08, 10, 10);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xffe8a3,
      transparent: true,
      opacity: 0.82,
      blending: THREE.AdditiveBlending,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.copy(camera.position).addScaledVector(dir, 5.0);

    const halo = new THREE.Mesh(
      new THREE.SphereGeometry(0.18, 10, 10),
      new THREE.MeshBasicMaterial({
        color: 0x67f3dc,
        transparent: true,
        opacity: 0.24,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    );
    mesh.add(halo);
    this.group.add(mesh);

    const vel = dir.multiplyScalar(7.5);
    vel.y += 1.6;
    this.lanterns.push({ mesh, vel, age: 0 });

    if (this.lanterns.length > 16) {
      const oldest = this.lanterns.shift()!;
      this.group.remove(oldest.mesh);
      oldest.mesh.geometry.dispose();
      (oldest.mesh.material as THREE.Material).dispose();
    }
  }

  tryInteractAtScreen(clientX: number, clientY: number, camera: THREE.PerspectiveCamera): boolean {
    this.ndcScratch.set(
      (clientX / Math.max(window.innerWidth, 1)) * 2 - 1,
      -(clientY / Math.max(window.innerHeight, 1)) * 2 + 1
    );
    this.raycaster.setFromCamera(this.ndcScratch, camera);
    const targets = this.relics.map((r) => r.mesh);
    const hits = this.raycaster.intersectObjects(targets, false);
    if (hits.length > 0) {
      const rid = hits[0].object.userData?.relicId as string | undefined;
      const relic = this.relics.find((r) => r.id === rid);
      if (relic && !relic.activated) {
        this.activateRelic(relic);
        return true;
      }
    }
    return false;
  }

  private activateRelic(relic: ActiveRelic): void {
    relic.activated = true;
    this.collectedRelics.add(relic.id);
    const mat = relic.mesh.material as THREE.MeshStandardMaterial;
    mat.color.setHex(0xffd166);
    mat.emissive.setHex(0xffaa2b);
    mat.emissiveIntensity = 1.8;
    const hMat = relic.halo.material as THREE.MeshBasicMaterial;
    hMat.color.setHex(0xffd166);
    this.onRelicCollected(relic.label, this.collectedRelics.size, this.getTotalRelicsCount());
  }

  update(dt: number, simTime: number, camera: THREE.PerspectiveCamera): { enteredPortal: boolean } {
    let enteredPortal = false;

    // 1. Animate Horizon Portal & check proximity trigger
    if (this.portalOuter && this.portalInner && this.activeEntry) {
      this.portalOuter.rotation.z = simTime * 0.55;
      this.portalInner.rotation.z = -simTime * 0.85;
      this.portalGroup.lookAt(camera.position.x, this.portalGroup.position.y, camera.position.z);

      const triggerDist = THREE.MathUtils.clamp(this.activeEntry.scaleD * 0.065, 3.2, 6.5);
      if (camera.position.distanceTo(this.portalGroup.position) < triggerDist) {
        enteredPortal = true;
      }
    }

    // 2. Animate Relic Beacons & proximity auto-scan
    const scanDist = this.activeEntry ? THREE.MathUtils.clamp(this.activeEntry.scaleD * 0.055, 2.8, 5.5) : 3.5;
    for (let i = 0; i < this.relics.length; i++) {
      const r = this.relics[i];
      r.mesh.rotation.y = simTime * (r.activated ? 1.8 : 0.9) + i;
      r.mesh.position.y = r.baseY + Math.sin(simTime * 2.1 + i * 1.4) * 0.22;
      r.halo.rotation.z = -simTime * 0.6;
      if (!r.activated && camera.position.distanceTo(r.mesh.position) < scanDist) {
        this.activateRelic(r);
      }
    }

    // 3. Orbit Sky Gliders across the 3DGS valley
    for (const g of this.gliders) {
      const a = simTime * g.speed + g.phase;
      const nx = this.originCenter.x + Math.cos(a) * g.radius;
      const nz = this.originCenter.z - g.radius * 0.65 + Math.sin(a) * g.radius * 0.65;
      const ny = g.height + Math.sin(a * 2.0) * 2.5;
      const tx = this.originCenter.x + Math.cos(a + 0.05) * g.radius;
      const tz = this.originCenter.z - g.radius * 0.65 + Math.sin(a + 0.05) * g.radius * 0.65;
      g.group.position.set(nx, ny, nz);
      g.group.lookAt(tx, ny, tz);
    }

    // 4. Keep drifting sunlight motes centered around camera
    if (this.motes) {
      this.motes.position.set(
        camera.position.x,
        camera.position.y + Math.sin(simTime * 0.4) * 0.4,
        camera.position.z
      );
      this.motes.rotation.y = simTime * 0.02;
    }

    // 5. Update user-launched Aurora Lanterns
    for (let i = this.lanterns.length - 1; i >= 0; i--) {
      const l = this.lanterns[i];
      l.age += dt;
      l.vel.multiplyScalar(Math.pow(0.55, dt));
      l.vel.y = THREE.MathUtils.lerp(l.vel.y, 0.85, dt * 1.2);
      l.mesh.position.addScaledVector(l.vel, dt);
      l.mesh.position.x += Math.sin(simTime * 1.8 + i) * dt * 0.35;
      if (l.age > 24) {
        this.group.remove(l.mesh);
        l.mesh.geometry.dispose();
        (l.mesh.material as THREE.Material).dispose();
        this.lanterns.splice(i, 1);
      }
    }

    return { enteredPortal };
  }

  private clearWorldEntities(): void {
    if (this.portalGroup.parent) {
      this.group.remove(this.portalGroup);
    }
    this.portalOuter = null;
    this.portalInner = null;

    for (const r of this.relics) {
      this.group.remove(r.mesh, r.halo);
    }
    this.relics = [];

    for (const g of this.gliders) {
      this.group.remove(g.group);
    }
    this.gliders = [];

    for (const l of this.lanterns) {
      this.group.remove(l.mesh);
    }
    this.lanterns = [];
  }

  dispose(): void {
    this.clearWorldEntities();
    if (this.motes) {
      this.group.remove(this.motes);
      this.motes.geometry.dispose();
      (this.motes.material as THREE.Material).dispose();
      this.motes = null;
    }
  }
}
