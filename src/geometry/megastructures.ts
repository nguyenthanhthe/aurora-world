import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Vec3 } from '../types/world';
import { HORIZON_RING_SPEC } from '../world/landmarks';

function hash3(x: number, y: number, z: number): number {
  const s = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453;
  return s - Math.floor(s);
}

function organicNoise3(x: number, y: number, z: number): number {
  const a = Math.sin(x * 0.025 + z * 0.019) * Math.cos(y * 0.027 - x * 0.013);
  const b = Math.sin(x * 0.062 - y * 0.051 + z * 0.044) * 0.5;
  const c = Math.cos(x * 0.12 + y * 0.09 - z * 0.11) * 0.25;
  return (a + b + c) / 1.75;
}

function prepareVertexAoGeometry(
  rawGeom: THREE.BufferGeometry,
  aoBase = 0.92,
  wetness = 0.0,
  displaceAmp = 0.0
): THREE.BufferGeometry {
  // IMPORTANT: Weld duplicate seam vertices (including Icosahedron/Dodecahedron primitives) BEFORE displacement
  // so every cliff, buttress, and ring arch stays 100% smooth and watertight with ZERO triangle cracks!
  const clean = rawGeom.clone();
  clean.deleteAttribute('uv');
  clean.deleteAttribute('normal');
  const welded = mergeVertices(clean, 1e-2);
  clean.dispose();

  if (displaceAmp > 0) {
    welded.computeVertexNormals();
    const pos = welded.attributes.position;
    const norm = welded.attributes.normal;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      const n = organicNoise3(x, y, z) * displaceAmp;
      pos.setXYZ(
        i,
        x + norm.getX(i) * n,
        y + norm.getY(i) * n * 0.85,
        z + norm.getZ(i) * n
      );
    }
  }

  welded.computeVertexNormals();
  const geom = welded.index ? welded.toNonIndexed() : welded;
  const pos = geom.attributes.position;
  const norm = geom.attributes.normal;
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const ny = norm.getY(i);
    const ao = Math.min(Math.max(aoBase * (0.72 + ny * 0.28), 0.48), 1.0);
    colors[i * 3] = ao;
    colors[i * 3 + 1] = wetness;
    colors[i * 3 + 2] = 0;
  }
  geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geom;
}

function buildOrganicRingArch(
  center: Vec3,
  radius: number,
  tubeRadius: number,
  arcAngle: number,
  startAngle: number,
  rotY: number,
  rotX: number,
  displaceAmp: number,
  wetness = 0
): THREE.BufferGeometry {
  const raw = new THREE.TorusGeometry(radius, tubeRadius, 18, 56, arcAngle);
  raw.rotateZ(startAngle);
  if (rotX !== 0) raw.rotateX(rotX);
  if (rotY !== 0) raw.rotateY(rotY);
  raw.translate(center[0], center[1], center[2]);
  return prepareVertexAoGeometry(raw, 0.9, wetness, displaceAmp);
}

export function createAllMegastructures(
  terrainMaterial: THREE.Material,
  limestoneMaterial: THREE.Material,
  horizonMaterial: THREE.Material
): { group: THREE.Group; ringCenters: Vec3[] } {
  const group = new THREE.Group();
  group.name = 'AuroraMegastructures';

  const ringCenters: Vec3[] = [];
  const terrainParts: THREE.BufferGeometry[] = [];
  const limestoneParts: THREE.BufferGeometry[] = [];

  // #1 GENESIS RING VALLEY — 7 colossal concentric vegetated cliff rings receding North
  for (let i = 0; i < 7; i++) {
    const z = 2100 - i * 125;
    const radius = 325 - i * 15;
    const centerY = 195 + i * 7;
    const tube = 48 - i * 1.8;
    ringCenters.push([0, centerY, z]);

    const tiltX = (i % 2 === 0 ? 1 : -1) * 0.04;
    const tiltY = Math.sin(i * 0.8) * 0.05;
    // Full 360 ring deeply rooted into the valley floor slopes
    terrainParts.push(
      buildOrganicRingArch([0, centerY, z], radius, tube, Math.PI * 2, 0, tiltY, tiltX, 14)
    );
  }

  // #2 CLOUDGATE SANCTUARY — Curved amphitheater cliff wings flanking the sanctuary ridge
  for (const side of [-1, 1]) {
    const wing = new THREE.CylinderGeometry(85, 165, 220, 18, 6);
    wing.scale(1.6, 1.0, 0.7);
    wing.translate(-1750 + side * 235, 195, -1620);
    terrainParts.push(prepareVertexAoGeometry(wing, 0.88, 0, 16));
  }
  const ridgeArch = buildOrganicRingArch(
    [-1750, 265, -1645],
    225,
    38,
    Math.PI * 0.85,
    Math.PI * 0.075,
    0,
    0.1,
    12
  );
  limestoneParts.push(ridgeArch);

  // #3 SKYWELL FALLS — 3 concentric terraced circular waterfall cliffs wrapping the NORTH (-Z) bowl behind the lake
  for (let tier = 0; tier < 3; tier++) {
    const tierR = 250 + tier * 52;
    const tierY = 78 + tier * 88;
    const tierH = 98;
    const arc = new THREE.CylinderGeometry(tierR, tierR + 30, tierH, 36, 4, true, Math.PI * 0.62, Math.PI * 0.76);
    // Flip open-cylinder triangle winding so cliff normals face INWARD (South into the Skywell bowl toward Vista #3!)
    const arcIdx = arc.getIndex();
    if (arcIdx) {
      for (let k = 0; k < arcIdx.count; k += 3) {
        const b = arcIdx.getX(k + 1);
        const c = arcIdx.getX(k + 2);
        arcIdx.setX(k + 1, c);
        arcIdx.setX(k + 2, b);
      }
      arcIdx.needsUpdate = true;
    }
    arc.translate(0, tierY, 420);
    // Rotate -PI/2 around X so Torus +Y maps to -Z (North cliff wall behind waterfalls, NEVER blocking the foreground!)
    const ledge = new THREE.TorusGeometry(tierR, 26, 12, 36, Math.PI * 0.76);
    ledge.rotateX(-Math.PI / 2);
    ledge.rotateY(Math.PI * 0.12);
    ledge.translate(0, tierY + tierH * 0.46, 420);
    terrainParts.push(prepareVertexAoGeometry(arc, 0.88, 0.45, 10));
    terrainParts.push(prepareVertexAoGeometry(ledge, 0.9, 0.5, 9));
  }

  // #4 PERFORATED TITAN WALL — Sheer 620m emerald cliff wall pierced by 5 open circular sky-tunnels
  // Facing SE toward Vista #4 (-1180, 54, 1520), wall plane rotated ~38 deg around Y
  const wallCenter = new THREE.Vector3(-1650, 45, 1150);
  const wallRotY = 0.68;
  const wallHoles = [
    { ox: -155, oy: 195, r: 78, tube: 44 },
    { ox: -20, oy: 340, r: 64, tube: 42 },
    { ox: 120, oy: 175, r: 58, tube: 40 },
    { ox: 35, oy: 95, r: 46, tube: 36 },
    { ox: 225, oy: 280, r: 52, tube: 38 },
  ];
  const wallMat4 = new THREE.Matrix4()
    .makeTranslation(wallCenter.x, wallCenter.y, wallCenter.z)
    .multiply(new THREE.Matrix4().makeRotationY(wallRotY));

  for (const h of wallHoles) {
    const ring = new THREE.TorusGeometry(h.r + h.tube * 0.55, h.tube, 14, 32);
    ring.scale(1.0, 1.08, 2.3);
    ring.translate(h.ox, h.oy, 0);
    ring.applyMatrix4(wallMat4);
    terrainParts.push(prepareVertexAoGeometry(ring, 0.88, 0, 12));
  }
  // Massive flanking emerald mountain buttresses left, right, and crown of the pierced wall
  const wallButtresses = [
    { ox: -320, oy: 280, rx: 135, ry: 310, rz: 145 },
    { ox: 350, oy: 270, rx: 130, ry: 300, rz: 140 },
    { ox: 15, oy: 515, rx: 360, ry: 115, rz: 125 },
  ];
  for (const b of wallButtresses) {
    const box = new THREE.IcosahedronGeometry(1, 2);
    box.scale(b.rx, b.ry, b.rz);
    box.translate(b.ox, b.oy, 0);
    box.applyMatrix4(wallMat4);
    terrainParts.push(prepareVertexAoGeometry(box, 0.9, 0, 18));
  }

  // #5 CANOPY OCULUS — Overhanging white-limestone nested ring cavern arches framing blue sky oculus
  for (let i = 0; i < 3; i++) {
    const oculusR = 175 - i * 36;
    const oculusY = 175 + i * 38;
    const oculusZ = 580 - i * 48;
    limestoneParts.push(
      buildOrganicRingArch([1450, oculusY, oculusZ], oculusR, 34 - i * 3, Math.PI * 1.55, -Math.PI * 0.275, 0, 0.14, 11, 0.25)
    );
  }
  // Overhead horizontal oculus collar around waterfall opening at y = 265m
  const oculusRoof = new THREE.TorusGeometry(95, 36, 14, 36);
  oculusRoof.rotateX(Math.PI / 2);
  oculusRoof.translate(1455, 262, 555);
  limestoneParts.push(prepareVertexAoGeometry(oculusRoof, 0.9, 0.3, 9));

  // #6 HORIZON RING & BASALT MESA
  // Colossal 14 km tilted ribbed planetary arch looming across the northern sky
  const horizonArchGeom = new THREE.TorusGeometry(
    HORIZON_RING_SPEC.majorRadius,
    HORIZON_RING_SPEC.tubeRadius,
    24,
    120,
    Math.PI * 1.15
  );
  horizonArchGeom.rotateZ(-0.18);
  horizonArchGeom.rotateY(0.24);
  horizonArchGeom.rotateX(-0.14);
  horizonArchGeom.translate(
    HORIZON_RING_SPEC.center[0],
    HORIZON_RING_SPEC.center[1],
    HORIZON_RING_SPEC.center[2]
  );
  const horizonMesh = new THREE.Mesh(
    prepareVertexAoGeometry(horizonArchGeom, 0.95, 0, 32),
    horizonMaterial
  );
  horizonMesh.name = 'Landmark06_HorizonRing';
  horizonMesh.frustumCulled = false;
  group.add(horizonMesh);

  // Dark stepped basalt mesa in foreground of Vista #6
  const mesaBase = new THREE.CylinderGeometry(135, 210, 175, 24, 6);
  mesaBase.translate(HORIZON_RING_SPEC.mesaCenter[0], 118, HORIZON_RING_SPEC.mesaCenter[2]);
  const mesaCrown = new THREE.CylinderGeometry(108, 128, 72, 20, 4);
  mesaCrown.translate(HORIZON_RING_SPEC.mesaCenter[0] + 8, 224, HORIZON_RING_SPEC.mesaCenter[2] - 12);
  terrainParts.push(prepareVertexAoGeometry(mesaBase, 0.72, 0, 14));
  terrainParts.push(prepareVertexAoGeometry(mesaCrown, 0.68, 0, 10));

  // #7 CROWN SPIRE — Sculpted rocky vertical ridges reinforcing the snow-capped peak
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * Math.PI * 2;
    const spur = new THREE.ConeGeometry(135, 340, 12, 5);
    spur.translate(1850 + Math.cos(a) * 115, 240, -1640 + Math.sin(a) * 115);
    terrainParts.push(prepareVertexAoGeometry(spur, 0.88, 0, 16));
  }

  // #8 AURORA CITADEL PLATEAU — Stratified circular cliff collar rimming the crater
  const craterRim = new THREE.CylinderGeometry(355, 425, 115, 40, 4, true);
  craterRim.translate(0, 96, -1600);
  limestoneParts.push(prepareVertexAoGeometry(craterRim, 0.86, 0.25, 12));

  // #9 CLOUD SEA BAY — Dramatic overhanging forested cliff terrace jutting over the turquoise bay
  const overhangSlab = new THREE.CylinderGeometry(235, 130, 68, 26, 4);
  overhangSlab.scale(1.35, 1.0, 0.85);
  overhangSlab.translate(-2060, 164, -420);
  const overhangPillar = new THREE.CylinderGeometry(145, 195, 165, 20, 4);
  overhangPillar.translate(-2110, 78, -485);
  limestoneParts.push(prepareVertexAoGeometry(overhangSlab, 0.86, 0.25, 12));
  terrainParts.push(prepareVertexAoGeometry(overhangPillar, 0.82, 0.35, 15));

  // #10 RIBBED RIVER VALLEY — 6 monumental diagonal grass-and-rock arch ribs over the winding river
  for (let i = 0; i < 6; i++) {
    const z = -235 - i * 112;
    const spanR = 195 + (i % 2) * 28;
    const ribY = 44 + i * 6;
    const yaw = (i % 2 === 0 ? 0.26 : -0.22);
    terrainParts.push(
      buildOrganicRingArch([0, ribY, z], spanR, 30, Math.PI * 1.12, -0.06, yaw, 0.12, 11)
    );
  }

  // #11 WINDOW MONOLITH — Towering 440m pale-limestone mountain spire pierced by a 135m sky window
  const monoPos = new THREE.Vector3(1800, 75, -250);
  const monoRotY = -0.72;
  const monoMat = new THREE.Matrix4()
    .makeTranslation(monoPos.x, monoPos.y, monoPos.z)
    .multiply(new THREE.Matrix4().makeRotationY(monoRotY));

  const monoRing = new THREE.TorusGeometry(118, 52, 18, 36);
  monoRing.scale(0.92, 1.18, 1.55);
  monoRing.translate(0, 215, 0);
  monoRing.applyMatrix4(monoMat);

  const monoCrown = new THREE.DodecahedronGeometry(148, 2);
  monoCrown.scale(1.15, 0.92, 0.72);
  monoCrown.translate(-10, 365, 0);
  monoCrown.applyMatrix4(monoMat);

  const monoLeft = new THREE.CylinderGeometry(64, 115, 250, 14, 4);
  monoLeft.translate(-135, 115, 0);
  monoLeft.applyMatrix4(monoMat);

  const monoRight = new THREE.CylinderGeometry(58, 108, 230, 14, 4);
  monoRight.translate(132, 105, 0);
  monoRight.applyMatrix4(monoMat);

  limestoneParts.push(
    prepareVertexAoGeometry(monoRing, 0.92, 0, 14),
    prepareVertexAoGeometry(monoCrown, 0.94, 0, 16),
    prepareVertexAoGeometry(monoLeft, 0.88, 0, 12),
    prepareVertexAoGeometry(monoRight, 0.88, 0, 12)
  );

  // Merge into compact chunked batches so total megastructure draw calls stay < 20!
  const chunkSize = 4;
  for (let i = 0; i < terrainParts.length; i += chunkSize) {
    const slice = terrainParts.slice(i, i + chunkSize);
    const merged = mergeGeometries(slice, false);
    if (merged) {
      merged.computeBoundingSphere();
      const mesh = new THREE.Mesh(merged, terrainMaterial);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.name = `Megastructures_TerrainBatch_${Math.floor(i / chunkSize)}`;
      group.add(mesh);
    }
    slice.forEach((g) => g.dispose());
  }

  for (let i = 0; i < limestoneParts.length; i += chunkSize) {
    const slice = limestoneParts.slice(i, i + chunkSize);
    const merged = mergeGeometries(slice, false);
    if (merged) {
      merged.computeBoundingSphere();
      const mesh = new THREE.Mesh(merged, limestoneMaterial);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.name = `Megastructures_LimestoneBatch_${Math.floor(i / chunkSize)}`;
      group.add(mesh);
    }
    slice.forEach((g) => g.dispose());
  }

  // Ensure deterministic hash helper doesn't get flagged unused if kept for future micro-detail
  void hash3;

  return { group, ringCenters };
}
