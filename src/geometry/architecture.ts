import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { AssetRegistry } from '../assets/registry';
import { getTerrainHeight } from '../world/terrain';

function normalizeGeom(raw: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = raw.index ? raw.toNonIndexed() : raw.clone();
  g.deleteAttribute('uv');
  if (!g.attributes.normal) g.computeVertexNormals();
  return g;
}

function buildBox(w: number, h: number, d: number, x: number, y: number, z: number, rotY = 0): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  if (rotY !== 0) g.rotateY(rotY);
  g.translate(x, y, z);
  return normalizeGeom(g);
}

function buildCyl(rt: number, rb: number, h: number, segs: number, x: number, y: number, z: number): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(rt, rb, h, segs);
  g.translate(x, y, z);
  return normalizeGeom(g);
}

function buildDome(r: number, x: number, y: number, z: number): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(r, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.55);
  g.translate(x, y, z);
  return normalizeGeom(g);
}

function buildClassicalPalace(
  marbleMat: THREE.Material,
  roofMat: THREE.Material,
  recessMat: THREE.Material,
  windowGlowMat: THREE.Material
): THREE.Group {
  // #1 Genesis Ring Valley grand wide classical palace spanning 245m across the valley floor (origin-centered)
  const group = new THREE.Group();
  const stoneParts: THREE.BufferGeometry[] = [];
  const roofParts: THREE.BufferGeometry[] = [];
  const recessParts: THREE.BufferGeometry[] = [];
  const glowParts: THREE.BufferGeometry[] = [];

  // Stepped grand plinth, projecting cornice ledges & wide colonnade wings
  stoneParts.push(buildBox(256, 7, 48, 0, 3.5, 0));
  stoneParts.push(buildBox(242, 2.2, 40, 0, 8.0, 0));
  stoneParts.push(buildBox(186, 20, 28, 0, 18.5, 0));
  stoneParts.push(buildBox(194, 2.5, 34, 0, 29.0, 0)); // classical entablature cornice
  stoneParts.push(buildBox(66, 34, 36, 0, 25, 0));
  stoneParts.push(buildBox(74, 3.0, 42, 0, 42.5, 0)); // central pediment cornice

  // Deep shaded colonnade portals & arched windows along both facades (gives true architectural depth!)
  for (let x = -108; x <= 108; x += 12) {
    recessParts.push(buildBox(5.5, 13, 2, x + 6, 16.5, 14.2));
    recessParts.push(buildBox(5.5, 13, 2, x + 6, 16.5, -14.2));
    glowParts.push(buildBox(3.4, 7.5, 1.2, x + 6, 16.0, 15.1));
  }
  recessParts.push(buildBox(18, 22, 3, 0, 19, 18.2));
  glowParts.push(buildBox(12, 14, 1.5, 0, 18.5, 19.3));

  // Flanking arched pavilion towers, stepped drums & classical colonnade pillars
  for (const sx of [-105, -62, 62, 105]) {
    stoneParts.push(buildBox(26, 30, 32, sx, 23, 0));
    stoneParts.push(buildBox(30, 2.4, 36, sx, 38.5, 0));
    stoneParts.push(buildCyl(13.5, 14.2, 6, 14, sx, 41.5, 0));
    roofParts.push(buildDome(13.2, sx, 44.5, 0));
    stoneParts.push(buildCyl(0.7, 1.2, 9, 6, sx, 56, 0));
  }
  stoneParts.push(buildCyl(23, 24.5, 8, 18, 0, 47, 0));
  roofParts.push(buildDome(22.5, 0, 51, 0));
  stoneParts.push(buildCyl(1.4, 2.4, 18, 8, 0, 74, 0));

  for (let x = -114; x <= 114; x += 12) {
    stoneParts.push(buildCyl(1.45, 1.85, 20, 8, x, 18.0, 18.5));
    stoneParts.push(buildCyl(1.45, 1.85, 20, 8, x, 18.0, -18.5));
  }

  const stoneMerged = mergeGeometries(stoneParts, false);
  const roofMerged = mergeGeometries(roofParts, false);
  const recessMerged = mergeGeometries(recessParts, false);
  const glowMerged = mergeGeometries(glowParts, false);
  stoneParts.forEach((g) => g.dispose());
  roofParts.forEach((g) => g.dispose());
  recessParts.forEach((g) => g.dispose());
  glowParts.forEach((g) => g.dispose());

  if (stoneMerged) {
    const m = new THREE.Mesh(stoneMerged, marbleMat);
    m.castShadow = true;
    m.receiveShadow = true;
    group.add(m);
  }
  if (roofMerged) {
    const m = new THREE.Mesh(roofMerged, roofMat);
    m.castShadow = true;
    m.receiveShadow = true;
    group.add(m);
  }
  if (recessMerged) {
    const m = new THREE.Mesh(recessMerged, recessMat);
    m.receiveShadow = true;
    group.add(m);
  }
  if (glowMerged) {
    const m = new THREE.Mesh(glowMerged, windowGlowMat);
    group.add(m);
  }

  group.name = 'Hero01_GenesisPalace';
  return group;
}

function buildCloudgateTemple(marbleMat: THREE.Material, roofMat: THREE.Material): THREE.Group {
  // #2 Cloudgate Sanctuary: curved cliff-carved temple facade + tall gothic-classical central spire
  const group = new THREE.Group();
  const parts: THREE.BufferGeometry[] = [];
  const roofs: THREE.BufferGeometry[] = [];

  for (let i = -8; i <= 8; i++) {
    const angle = (i / 8) * 0.95;
    const x = Math.sin(angle) * 118;
    const z = -Math.cos(angle) * 48 + 48;
    parts.push(buildBox(14, 56, 16, x, 28, z, -angle));
    parts.push(buildCyl(2.2, 2.6, 54, 8, x, 27, z + 10));
  }
  // Tall majestic central portal & spire
  parts.push(buildBox(34, 68, 30, 0, 34, 4));
  parts.push(buildCyl(9, 13, 44, 12, 0, 88, 4));
  roofs.push(buildCyl(0.8, 9.5, 58, 12, 0, 136, 4));

  const merged = mergeGeometries(parts, false);
  const roofMerged = mergeGeometries(roofs, false);
  parts.forEach((g) => g.dispose());
  roofs.forEach((g) => g.dispose());

  if (merged) {
    const m = new THREE.Mesh(merged, marbleMat);
    m.castShadow = true;
    m.receiveShadow = true;
    group.add(m);
  }
  if (roofMerged) {
    const m = new THREE.Mesh(roofMerged, roofMat);
    m.castShadow = true;
    group.add(m);
  }

  group.name = 'Hero02_CloudgateTemple';
  return group;
}

function buildTitanVillage(marbleMat: THREE.Material, roofMat: THREE.Material): THREE.Group {
  // #4 Perforated Titan Wall: ~60 tiny whitewashed cottages clustered organically at base (local Y relative to anchor)
  const group = new THREE.Group();
  const anchorY = getTerrainHeight(-1540, 1260);
  const walls: THREE.BufferGeometry[] = [];
  const roofs: THREE.BufferGeometry[] = [];

  for (let i = 0; i < 62; i++) {
    const a = i * 2.39996;
    const r = 14 + Math.sqrt(i) * 15;
    const lx = Math.cos(a) * r * 1.45;
    const lz = Math.sin(a) * r * 0.85;
    const wx = -1540 + lx;
    const wz = 1260 + lz;
    const ly = getTerrainHeight(wx, wz) - anchorY;

    const w = 5.5 + (i % 4) * 1.6;
    const h = 4.2 + (i % 3) * 1.5;
    const d = 6.0 + ((i * 7) % 3) * 1.8;
    const rot = (i * 0.71) % Math.PI;
    walls.push(buildBox(w, h, d, lx, ly + h * 0.5 - 0.5, lz, rot));

    const roof = new THREE.ConeGeometry(Math.max(w, d) * 0.72, 3.2, 4);
    roof.rotateY(rot + Math.PI * 0.25);
    roof.translate(lx, ly + h + 1.1, lz);
    roofs.push(normalizeGeom(roof));
  }

  const wallMerged = mergeGeometries(walls, false);
  const roofMerged = mergeGeometries(roofs, false);
  walls.forEach((g) => g.dispose());
  roofs.forEach((g) => g.dispose());

  if (wallMerged) {
    const m = new THREE.Mesh(wallMerged, marbleMat);
    m.castShadow = true;
    m.receiveShadow = true;
    group.add(m);
  }
  if (roofMerged) {
    const m = new THREE.Mesh(roofMerged, roofMat);
    m.castShadow = true;
    group.add(m);
  }

  group.name = 'Hero04_TitanVillage';
  return group;
}

function buildAuroraCitadel(
  hullMat: THREE.Material,
  darkAlloyMat: THREE.Material,
  emissiveMat: THREE.MeshStandardMaterial
): THREE.Group {
  // #8 AURORA CITADEL — Colossal 600m futuristic white ringed saucer megastructure on sweeping curved pylons
  const group = new THREE.Group();
  const hullParts: THREE.BufferGeometry[] = [];
  const darkParts: THREE.BufferGeometry[] = [];
  const glowParts: THREE.BufferGeometry[] = [];

  // 4 colossal curved sweeping structural pylons arching from crater rim (y=145) up to saucer underside (y=340)
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI * 0.25;
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(Math.cos(a) * 230, 0, Math.sin(a) * 230),
      new THREE.Vector3(Math.cos(a) * 145, 78, Math.sin(a) * 145),
      new THREE.Vector3(Math.cos(a) * 165, 165, Math.sin(a) * 165),
      new THREE.Vector3(Math.cos(a) * 255, 212, Math.sin(a) * 255),
    ]);
    const tube = new THREE.TubeGeometry(curve, 24, 24, 12, false);
    hullParts.push(normalizeGeom(tube));
  }

  // Multi-tier concentric 600m-diameter white saucer rings
  const ringTiers = [
    { r: 295, tube: 22, y: 235 },
    { r: 255, tube: 18, y: 215 },
    { r: 215, tube: 15, y: 252 },
    { r: 168, tube: 13, y: 266 },
  ];
  for (const t of ringTiers) {
    const torus = new THREE.TorusGeometry(t.r, t.tube, 16, 72);
    torus.rotateX(Math.PI / 2);
    torus.scale(1, 0.55, 1);
    torus.translate(0, t.y, 0);
    hullParts.push(normalizeGeom(torus));
  }

  // Recessed dark structural observation window galleries & radial ribbing
  for (const y of [224, 242, 258]) {
    const r = y === 224 ? 276 : y === 242 ? 286 : 230;
    const gallery = new THREE.CylinderGeometry(r, r - 6, 10, 64, 1, true);
    gallery.translate(0, y, 0);
    darkParts.push(normalizeGeom(gallery));

    // Glowing twilight illumination ring strips
    const glow = new THREE.TorusGeometry(r + 1.5, 2.2, 8, 72);
    glow.rotateX(Math.PI / 2);
    glow.translate(0, y, 0);
    glowParts.push(normalizeGeom(glow));
  }

  // Radial hangar bay ribs connecting outer and inner saucer decks
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    const strut = buildBox(12, 16, 130, Math.sin(a) * 225, 232, Math.cos(a) * 225, a);
    hullParts.push(strut);
  }

  const hullMerged = mergeGeometries(hullParts, false);
  const darkMerged = mergeGeometries(darkParts, false);
  const glowMerged = mergeGeometries(glowParts, false);
  hullParts.forEach((g) => g.dispose());
  darkParts.forEach((g) => g.dispose());
  glowParts.forEach((g) => g.dispose());

  if (hullMerged) {
    const m = new THREE.Mesh(hullMerged, hullMat);
    m.castShadow = true;
    m.receiveShadow = true;
    group.add(m);
  }
  if (darkMerged) {
    const m = new THREE.Mesh(darkMerged, darkAlloyMat);
    m.receiveShadow = true;
    group.add(m);
  }
  if (glowMerged) {
    const m = new THREE.Mesh(glowMerged, emissiveMat);
    group.add(m);
  }

  group.name = 'Hero08_AuroraCitadel';
  return group;
}

function buildBayTerraceCities(marbleMat: THREE.Material, roofMat: THREE.Material): THREE.Group {
  // #9 Cloud Sea Bay: cliff-top terraced colonnade city + shoreline classical palace
  const group = new THREE.Group();
  const stoneParts: THREE.BufferGeometry[] = [];
  const roofParts: THREE.BufferGeometry[] = [];

  // Upper cliff overhang terrace city (y ~ 188m)
  for (let i = -5; i <= 5; i++) {
    const lx = i * 28;
    const lz = Math.sin(i * 0.45) * 18;
    stoneParts.push(buildBox(24, 16 + (Math.abs(i) % 3) * 6, 18, lx, 196, lz));
    if (i % 2 === 0) {
      roofParts.push(buildDome(8.5, lx, 206 + (Math.abs(i) % 3) * 6, lz));
    }
  }

  // Lower bay shore citadel (y ~ 6m)
  stoneParts.push(buildBox(74, 14, 24, 130, 12, 90));
  roofParts.push(buildDome(11, 108, 19, 90), buildDome(9, 152, 19, 90));

  const stoneMerged = mergeGeometries(stoneParts, false);
  const roofMerged = mergeGeometries(roofParts, false);
  stoneParts.forEach((g) => g.dispose());
  roofParts.forEach((g) => g.dispose());

  if (stoneMerged) {
    const m = new THREE.Mesh(stoneMerged, marbleMat);
    m.castShadow = true;
    m.receiveShadow = true;
    group.add(m);
  }
  if (roofMerged) {
    const m = new THREE.Mesh(roofMerged, roofMat);
    m.castShadow = true;
    group.add(m);
  }

  group.name = 'Hero09_BayTerraceCity';
  return group;
}

function buildValleyCastle(marbleMat: THREE.Material, roofMat: THREE.Material): THREE.Group {
  // #10 Ribbed River Valley: sunlit white valley castle nestled beside the river
  const group = new THREE.Group();
  const stoneParts: THREE.BufferGeometry[] = [];
  const roofParts: THREE.BufferGeometry[] = [];

  stoneParts.push(buildBox(36, 16, 28, 0, 8, 0));
  stoneParts.push(buildCyl(5.5, 6.2, 34, 10, -14, 17, -10));
  stoneParts.push(buildCyl(5.5, 6.2, 30, 10, 15, 15, 10));
  stoneParts.push(buildCyl(7, 8, 42, 12, 0, 21, 0));
  roofParts.push(buildCyl(0.5, 6.5, 16, 10, -14, 41, -10));
  roofParts.push(buildCyl(0.5, 6.5, 14, 10, 15, 36, 10));
  roofParts.push(buildCyl(0.6, 8.2, 20, 12, 0, 51, 0));

  const sM = mergeGeometries(stoneParts, false);
  const rM = mergeGeometries(roofParts, false);
  stoneParts.forEach((g) => g.dispose());
  roofParts.forEach((g) => g.dispose());

  if (sM) {
    const m = new THREE.Mesh(sM, marbleMat);
    m.castShadow = true;
    m.receiveShadow = true;
    group.add(m);
  }
  if (rM) {
    const m = new THREE.Mesh(rM, roofMat);
    m.castShadow = true;
    group.add(m);
  }

  group.name = 'Hero10_ValleyCastle';
  return group;
}

function mountAtLandmark(
  model: THREE.Object3D,
  name: string,
  x: number,
  y: number,
  z: number,
  rotY = 0
): THREE.Group {
  const anchor = new THREE.Group();
  anchor.name = name;
  anchor.position.set(x, y, z);
  anchor.rotation.y = rotY;
  anchor.add(model);
  return anchor;
}

export async function createAllHeroArchitecture(registry: AssetRegistry): Promise<{
  group: THREE.Group;
  updateEmissive: (skyPhase: number) => void;
  dispose: () => void;
}> {
  const group = new THREE.Group();
  group.name = 'AuroraHeroArchitecture';

  const marbleMat = new THREE.MeshStandardMaterial({
    color: 0xe3dccf,
    roughness: 0.78,
    metalness: 0.03,
  });

  const roofMat = new THREE.MeshStandardMaterial({
    color: 0x3a4f66,
    roughness: 0.58,
    metalness: 0.14,
  });

  const recessMat = new THREE.MeshStandardMaterial({
    color: 0x1b232d,
    roughness: 0.94,
    metalness: 0.02,
  });

  const palaceWindowGlowMat = new THREE.MeshStandardMaterial({
    color: 0x3f372b,
    emissive: new THREE.Color(0xffca7a),
    emissiveIntensity: 0.0,
    roughness: 0.35,
  });

  const citadelHullMat = new THREE.MeshStandardMaterial({
    color: 0xf4f6f8,
    roughness: 0.36,
    metalness: 0.22,
  });

  const darkAlloyMat = new THREE.MeshStandardMaterial({
    color: 0x26323e,
    roughness: 0.42,
    metalness: 0.55,
  });

  const citadelEmissiveMat = new THREE.MeshStandardMaterial({
    color: 0xd8f8ff,
    emissive: new THREE.Color(0x56f0da),
    emissiveIntensity: 0.35,
    roughness: 0.2,
  });

  const [palace, cloudgate, village, citadel, bayCity, castle] = await Promise.all([
    registry.loadHeroModel('palace_classical', () =>
      buildClassicalPalace(marbleMat, roofMat, recessMat, palaceWindowGlowMat)
    ),
    registry.loadHeroModel('cloudgate_temple', () => buildCloudgateTemple(marbleMat, roofMat)),
    registry.loadHeroModel('village_cluster', () => buildTitanVillage(marbleMat, roofMat)),
    registry.loadHeroModel('citadel_ring', () =>
      buildAuroraCitadel(citadelHullMat, darkAlloyMat, citadelEmissiveMat)
    ),
    registry.loadHeroModel('bay_terrace_city', () => buildBayTerraceCities(marbleMat, roofMat)),
    registry.loadHeroModel('valley_castle', () => buildValleyCastle(marbleMat, roofMat)),
  ]);

  const windowGlowMats = new Set<THREE.MeshStandardMaterial>([palaceWindowGlowMat]);
  const citadelEmissiveMats = new Set<THREE.MeshStandardMaterial>([citadelEmissiveMat]);
  const WINDOW_GLOW_RE = /^(WindowGlow_|Emissive_Window)/i;
  const EMISSIVE_RE = /^Emissive_/i;
  const RECESS_RE = /^Recess_/i;

  const configureArchitectureModel = (root: THREE.Object3D) => {
    root.traverse((obj: THREE.Object3D) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      let hasStructuralOpaque = false;

      for (const mat of materials) {
        if (!mat) continue;
        const name = mat.name ?? '';
        const isWindowGlow = WINDOW_GLOW_RE.test(name);
        const isEmissive = !isWindowGlow && EMISSIVE_RE.test(name);
        const isRecess = RECESS_RE.test(name);

        if (mat instanceof THREE.MeshStandardMaterial) {
          if (isWindowGlow) {
            if (mat.emissive.getHex() === 0) {
              mat.emissive.setHex(0xffca7a);
            }
            windowGlowMats.add(mat);
          } else if (isEmissive) {
            if (mat.emissive.getHex() === 0) {
              mat.emissive.setHex(0x56f0da);
            }
            citadelEmissiveMats.add(mat);
          } else if (mat.metalness < 0.25) {
            mat.roughness = Math.max(mat.roughness, 0.62);
            mat.envMapIntensity = 0.85;
          }
        }

        if (!isWindowGlow && !isEmissive && !isRecess) {
          hasStructuralOpaque = true;
        }
      }

      mesh.receiveShadow = true;
      mesh.castShadow = hasStructuralOpaque;
    });
  };

  for (const model of [palace, cloudgate, village, citadel, bayCity, castle]) {
    configureArchitectureModel(model);
  }

  // Apply world anchor transforms AFTER loadHeroModel so drop-in origin-centered .glb overrides align 1:1
  group.add(
    mountAtLandmark(palace, 'Anchor_Hero01_GenesisPalace', 0, getTerrainHeight(0, 2250) - 1.5, 2250),
    mountAtLandmark(
      cloudgate,
      'Anchor_Hero02_CloudgateTemple',
      -1750,
      getTerrainHeight(-1750, -1550) - 4,
      -1550,
      -0.35
    ),
    mountAtLandmark(
      village,
      'Anchor_Hero04_TitanVillage',
      -1540,
      getTerrainHeight(-1540, 1260),
      1260
    ),
    mountAtLandmark(citadel, 'Anchor_Hero08_AuroraCitadel', 0, 145, -1600),
    mountAtLandmark(bayCity, 'Anchor_Hero09_BayTerraceCity', -2060, 0, -420),
    mountAtLandmark(castle, 'Anchor_Hero10_ValleyCastle', -45, getTerrainHeight(-45, -535) - 1, -535)
  );

  const updateEmissive = (skyPhase: number) => {
    const safeSky = Number.isNaN(skyPhase) ? 0 : Math.min(Math.max(skyPhase, 0), 1);
    // Subtly brightens Aurora Citadel rings & classical palace windows as twilight falls
    const t = Math.min(Math.max((safeSky - 0.35) / 0.65, 0), 1);
    const citadelIntensity = 0.25 + t * 2.8;
    for (const mat of citadelEmissiveMats) {
      mat.emissiveIntensity = citadelIntensity;
    }
    const lanternT = Math.min(Math.max((safeSky - 0.52) / 0.4, 0), 1);
    const windowIntensity = lanternT * 2.2;
    for (const mat of windowGlowMats) {
      mat.emissiveIntensity = windowIntensity;
    }
  };

  const dispose = () => {
    const geoms = new Set<THREE.BufferGeometry>();
    const mats = new Set<THREE.Material>([
      marbleMat,
      roofMat,
      recessMat,
      palaceWindowGlowMat,
      citadelHullMat,
      darkAlloyMat,
      citadelEmissiveMat,
      ...windowGlowMats,
      ...citadelEmissiveMats,
    ]);
    const textures = new Set<THREE.Texture>();
    group.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.isMesh) {
        if (mesh.geometry) geoms.add(mesh.geometry);
        if (Array.isArray(mesh.material)) {
          mesh.material.forEach((m) => m && mats.add(m));
        } else if (mesh.material) {
          mats.add(mesh.material);
        }
      }
    });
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

  return { group, updateEmissive, dispose };
}
