import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { AssetRegistry } from '../assets/registry';
import type { Vec3 } from '../types/world';
import {
  STARSHIP_CORRIDORS,
  sampleCorridorPose,
  type StarshipClass,
  type StarshipCorridor,
} from './corridors';

function norm(raw: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = raw.index ? raw.toNonIndexed() : raw.clone();
  g.deleteAttribute('uv');
  if (!g.attributes.normal) g.computeVertexNormals();
  return g;
}

function buildShipPrototype(
  shipClass: StarshipClass,
  hullMat: THREE.Material,
  darkMat: THREE.Material,
  thrusterMat: THREE.Material
): THREE.Group {
  const g = new THREE.Group();
  const hullParts: THREE.BufferGeometry[] = [];
  const darkParts: THREE.BufferGeometry[] = [];
  const engineParts: THREE.BufferGeometry[] = [];

  if (shipClass === 'scout') {
    // Sleek 20m delta-wing atmospheric dart (+Z forward)
    const fuselage = new THREE.ConeGeometry(2.4, 20, 6);
    fuselage.rotateX(Math.PI / 2);
    fuselage.scale(1.15, 0.45, 1.0);
    hullParts.push(norm(fuselage));

    const wings = new THREE.BoxGeometry(16, 0.45, 6.5);
    wings.translate(0, 0, -2.5);
    hullParts.push(norm(wings));

    const canopy = new THREE.SphereGeometry(1.5, 10, 8);
    canopy.scale(0.85, 0.55, 2.2);
    canopy.translate(0, 0.9, 1.5);
    darkParts.push(norm(canopy));

    for (const sx of [-2.2, 2.2]) {
      const eng = new THREE.CylinderGeometry(0.65, 0.95, 2.4, 8);
      eng.rotateX(Math.PI / 2);
      eng.translate(sx, 0, -8.5);
      engineParts.push(norm(eng));
    }
  } else if (shipClass === 'cruiser') {
    // 58m twin-boom white atmospheric cruiser
    const core = new THREE.BoxGeometry(11, 5.2, 54);
    hullParts.push(norm(core));

    const prow = new THREE.ConeGeometry(7.2, 22, 6);
    prow.rotateX(Math.PI / 2);
    prow.scale(1.1, 0.52, 1.0);
    prow.translate(0, 0, 34);
    hullParts.push(norm(prow));

    const wing = new THREE.BoxGeometry(44, 1.4, 16);
    wing.translate(0, -0.5, -4);
    hullParts.push(norm(wing));

    const bridge = new THREE.BoxGeometry(7, 3.2, 12);
    bridge.translate(0, 3.6, 8);
    darkParts.push(norm(bridge));

    for (const sx of [-6.5, 0, 6.5]) {
      const eng = new THREE.CylinderGeometry(1.8, 2.4, 5, 10);
      eng.rotateX(Math.PI / 2);
      eng.translate(sx, 0, -28);
      engineParts.push(norm(eng));
    }
  } else {
    // 180m colossal Aurora Carrier megaship with signature ring hull
    const spine = new THREE.BoxGeometry(24, 16, 175);
    hullParts.push(norm(spine));

    const ring = new THREE.TorusGeometry(46, 7.5, 12, 36);
    ring.translate(0, 0, -10);
    hullParts.push(norm(ring));

    const upperDeck = new THREE.BoxGeometry(18, 9, 88);
    upperDeck.translate(0, 12, 15);
    darkParts.push(norm(upperDeck));

    for (const sx of [-14, 0, 14]) {
      const eng = new THREE.CylinderGeometry(4.5, 6.2, 12, 12);
      eng.rotateX(Math.PI / 2);
      eng.translate(sx, 0, -92);
      engineParts.push(norm(eng));
    }
  }

  const hm = mergeGeometries(hullParts, false);
  const dm = mergeGeometries(darkParts, false);
  const em = mergeGeometries(engineParts, false);
  hullParts.forEach((p) => p.dispose());
  darkParts.forEach((p) => p.dispose());
  engineParts.forEach((p) => p.dispose());

  if (hm) {
    const m = new THREE.Mesh(hm, hullMat);
    m.castShadow = true;
    g.add(m);
  }
  if (dm) g.add(new THREE.Mesh(dm, darkMat));
  if (em) g.add(new THREE.Mesh(em, thrusterMat));
  return g;
}

interface ActiveStarship {
  readonly object: THREE.Object3D;
  readonly corridor: StarshipCorridor;
  readonly phaseOffset: number;
  readonly lateralOffset: number;
  readonly verticalOffset: number;
  readonly contrailPositions: Float32Array;
  readonly contrailGeom: THREE.BufferGeometry;
  u: number;
  pos: Vec3;
  prevPos: Vec3;
}

export interface StarshipFleetSystem {
  readonly group: THREE.Group;
  readonly update: (dt: number, skyPhase: number) => void;
  readonly getNearestShipDistance: (pos: Vec3) => { distance: number; relativeSpeed: number };
  readonly dispose: () => void;
}

export async function createStarshipFleet(registry: AssetRegistry): Promise<StarshipFleetSystem> {
  const group = new THREE.Group();
  group.name = 'AuroraStarshipFleet';

  const hullMat = new THREE.MeshStandardMaterial({
    color: 0xf1f4f8,
    roughness: 0.34,
    metalness: 0.35,
  });
  const darkMat = new THREE.MeshStandardMaterial({
    color: 0x1a2634,
    roughness: 0.25,
    metalness: 0.72,
  });
  const thrusterMat = new THREE.MeshStandardMaterial({
    color: 0xbcf7ff,
    emissive: new THREE.Color(0x3af5e1),
    emissiveIntensity: 2.2,
    roughness: 0.15,
  });

  const contrailMat = new THREE.LineBasicMaterial({
    color: 0xdff6ff,
    transparent: true,
    opacity: 0.38,
    depthWrite: false,
  });

  const [scoutProto, cruiserProto, carrierProto] = await Promise.all([
    registry.loadHeroModel('starship_scout', () =>
      buildShipPrototype('scout', hullMat, darkMat, thrusterMat)
    ),
    registry.loadHeroModel('starship_cruiser', () =>
      buildShipPrototype('cruiser', hullMat, darkMat, thrusterMat)
    ),
    registry.loadHeroModel('starship_carrier', () =>
      buildShipPrototype('carrier', hullMat, darkMat, thrusterMat)
    ),
  ]);

  const thrusterMats = new Set<THREE.MeshStandardMaterial>([thrusterMat]);
  const THRUSTER_MAT_RE = /^(Thruster_|Emissive_Thruster|Emissive_)/i;

  const configureShipPrototype = (root: THREE.Object3D) => {
    root.traverse((obj: THREE.Object3D) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      let hasStructuralOpaque = false;

      for (const mat of materials) {
        if (!mat) continue;
        const name = mat.name ?? '';
        const isThruster = mat === thrusterMat || THRUSTER_MAT_RE.test(name);
        if (isThruster && mat instanceof THREE.MeshStandardMaterial) {
          if (mat.emissive.getHex() === 0) {
            mat.emissive.setHex(0x3af5e1);
          }
          thrusterMats.add(mat);
        } else {
          hasStructuralOpaque = true;
        }
      }

      mesh.receiveShadow = true;
      mesh.castShadow = hasStructuralOpaque;
    });
  };

  for (const proto of [scoutProto, cruiserProto, carrierProto]) {
    configureShipPrototype(proto);
  }

  const protoByClass: Record<StarshipClass, THREE.Object3D> = {
    scout: scoutProto,
    cruiser: cruiserProto,
    carrier: carrierProto,
  };

  const ships: ActiveStarship[] = [];
  const TRAIL_POINTS = 22;

  for (const corridor of STARSHIP_CORRIDORS) {
    for (let i = 0; i < corridor.count; i++) {
      const shipObj = protoByClass[corridor.shipClass].clone(true);
      const u0 = i / corridor.count;
      // Trio formation spacing for Genesis scouts
      const lateralOffset = corridor.shipClass === 'scout' ? ((i % 3) - 1) * 26 : 0;
      const verticalOffset = corridor.shipClass === 'scout' ? (i % 2) * 14 : 0;

      const pose = sampleCorridorPose(corridor, u0);
      const trailArray = new Float32Array(TRAIL_POINTS * 3);
      for (let t = 0; t < TRAIL_POINTS; t++) {
        const backPose = sampleCorridorPose(corridor, u0 - t * 0.0028);
        trailArray[t * 3] = backPose.pos[0] + lateralOffset;
        trailArray[t * 3 + 1] = backPose.pos[1] + verticalOffset;
        trailArray[t * 3 + 2] = backPose.pos[2];
      }
      const trailGeom = new THREE.BufferGeometry();
      trailGeom.setAttribute('position', new THREE.BufferAttribute(trailArray, 3));
      const trailLine = new THREE.Line(trailGeom, contrailMat);
      trailLine.frustumCulled = false;

      group.add(shipObj, trailLine);
      ships.push({
        object: shipObj,
        corridor,
        phaseOffset: u0,
        lateralOffset,
        verticalOffset,
        contrailPositions: trailArray,
        contrailGeom: trailGeom,
        u: u0,
        pos: pose.pos,
        prevPos: pose.pos,
      });
    }
  }

  const forwardVec = new THREE.Vector3();
  const upVec = new THREE.Vector3(0, 1, 0);
  const rightVec = new THREE.Vector3();
  const bankedUp = new THREE.Vector3();
  const rotMat = new THREE.Matrix4();
  let lastDt = 0.016;

  const update = (dtInput: number, skyPhase: number) => {
    const dt = Number.isFinite(dtInput) ? Math.min(Math.max(dtInput, 0), 0.05) : 0;
    const safeSky = Number.isNaN(skyPhase) ? 0 : Math.min(Math.max(skyPhase, 0), 1);
    lastDt = Math.max(dt, 0.001);

    // Thruster engines glow brighter against Aurora twilight skies
    const thrusterIntensity = 1.9 + safeSky * 3.0;
    for (const mat of thrusterMats) {
      mat.emissiveIntensity = thrusterIntensity;
    }
    contrailMat.opacity = 0.34 - safeSky * 0.14;

    for (let i = 0; i < ships.length; i++) {
      const s = ships[i];
      s.prevPos = s.pos;
      s.u = (s.u + s.corridor.speed * dt) % 1;
      const pose = sampleCorridorPose(s.corridor, s.u);

      forwardVec.set(pose.tangent[0], pose.tangent[1], pose.tangent[2]).normalize();
      rightVec.crossVectors(upVec, forwardVec);
      if (rightVec.lengthSq() < 1e-5) rightVec.set(1, 0, 0);
      else rightVec.normalize();

      const wx = pose.pos[0] + rightVec.x * s.lateralOffset;
      const wy = pose.pos[1] + s.verticalOffset;
      const wz = pose.pos[2] + rightVec.z * s.lateralOffset;
      s.pos = [wx, wy, wz];

      // Aerodynamic banking around forward axis
      bankedUp.crossVectors(forwardVec, rightVec).normalize();
      const cosB = Math.cos(pose.bankAngle);
      const sinB = Math.sin(pose.bankAngle);
      const bRightX = rightVec.x * cosB - bankedUp.x * sinB;
      const bRightY = rightVec.y * cosB - bankedUp.y * sinB;
      const bRightZ = rightVec.z * cosB - bankedUp.z * sinB;
      const bUpX = rightVec.x * sinB + bankedUp.x * cosB;
      const bUpY = rightVec.y * sinB + bankedUp.y * cosB;
      const bUpZ = rightVec.z * sinB + bankedUp.z * cosB;

      rotMat.makeBasis(
        rightVec.set(bRightX, bRightY, bRightZ),
        bankedUp.set(bUpX, bUpY, bUpZ),
        forwardVec
      );
      s.object.position.set(wx, wy, wz);
      s.object.quaternion.setFromRotationMatrix(rotMat);

      // Update contrail ribbon along corridor wake
      const arr = s.contrailPositions;
      for (let t = 0; t < TRAIL_POINTS; t++) {
        const backU = s.u - t * 0.0024;
        const bp = sampleCorridorPose(s.corridor, backU);
        arr[t * 3] = bp.pos[0] + rightVec.x * s.lateralOffset;
        arr[t * 3 + 1] = bp.pos[1] + s.verticalOffset;
        arr[t * 3 + 2] = bp.pos[2] + rightVec.z * s.lateralOffset;
      }
      s.contrailGeom.attributes.position.needsUpdate = true;
    }
  };

  const getNearestShipDistance = (pos: Vec3): { distance: number; relativeSpeed: number } => {
    let bestDist = Infinity;
    let relSpeed = 0;
    for (let i = 0; i < ships.length; i++) {
      const s = ships[i];
      const d = Math.hypot(pos[0] - s.pos[0], pos[1] - s.pos[1], pos[2] - s.pos[2]);
      if (d < bestDist) {
        bestDist = d;
        const prevD = Math.hypot(
          pos[0] - s.prevPos[0],
          pos[1] - s.prevPos[1],
          pos[2] - s.prevPos[2]
        );
        relSpeed = (prevD - d) / lastDt; // positive = approaching
      }
    }
    return { distance: bestDist, relativeSpeed: relSpeed };
  };

  const dispose = () => {
    const geoms = new Set<THREE.BufferGeometry>();
    const mats = new Set<THREE.Material>([hullMat, darkMat, thrusterMat, contrailMat, ...thrusterMats]);
    const textures = new Set<THREE.Texture>();
    for (const root of [group, scoutProto, cruiserProto, carrierProto]) {
      root.traverse((obj) => {
        const mesh = obj as THREE.Mesh | THREE.Line;
        if ((mesh as THREE.Mesh).isMesh || (mesh as THREE.Line).isLine) {
          if (mesh.geometry) geoms.add(mesh.geometry);
          if (Array.isArray(mesh.material)) {
            mesh.material.forEach((m) => m && mats.add(m));
          } else if (mesh.material) {
            mats.add(mesh.material);
          }
        }
      });
    }
    for (const m of mats) {
      const std = m as THREE.MeshStandardMaterial;
      for (const tex of [std.map, std.normalMap, std.roughnessMap, std.aoMap, std.metalnessMap, std.emissiveMap]) {
        if (tex) textures.add(tex);
      }
      m.dispose();
    }
    geoms.forEach((g) => g.dispose());
    textures.forEach((t) => t.dispose());
  };

  return { group, update, getNearestShipDistance, dispose };
}
