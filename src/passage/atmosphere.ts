import * as THREE from 'three/webgpu';
import {
  cameraPosition,
  cos,
  float,
  mix,
  positionLocal,
  positionWorld,
  sin,
  smoothstep,
  uniform,
  uv,
  vec3,
} from 'three/tsl';

export interface PassageAtmosphereHandle {
  group: THREE.Group;
  skyMesh: THREE.Mesh;
  lightningLight: THREE.DirectionalLight;
  update: (elapsed: number, dt: number, vesselPos: THREE.Vector3, vesselForward: THREE.Vector3) => void;
  setMoodParams: (params: {
    skyTop: number;
    skyHorizon: number;
    mieColor: number;
    mieIntensity: number;
    sunDir: THREE.Vector3;
    mistOpacity: number;
    rainIntensity: number;
    lightningEnabled: boolean;
    auroraIntensity: number;
    starsIntensity: number;
    fogColor: number;
  }) => void;
  dispose: () => void;
}

/**
 * Pass 4 Cinema Fjord Atmosphere:
 * - 5-octave domain-warped FBM Nordic cloud deck (kills Pass 3's smooth diagonal airbrush bar!)
 * - 100% exact horizon seam color matching water.ts at y <= 0 (kills the ruler-straight horizon cut!)
 * - Removed Pass 3's floating polka-dot bow-spray billboards (bow wave foam now renders crisply
 *   on the ocean surface itself!)
 * - True striated vertical-ray undulating Aurora Borealis curtains + crisp 5,000-star Arctic sky!
 */
export function createPassageAtmosphere(): PassageAtmosphereHandle {
  const group = new THREE.Group();
  group.name = 'PassageAtmosphereGroup';

  const uTime = uniform(0);
  const uSkyTop = uniform(new THREE.Color(0x1c2834));
  const uSkyHorizon = uniform(new THREE.Color(0x8ea2b2));
  const uMieColor = uniform(new THREE.Color(0xe6eff6));
  const uMieIntensity = uniform(1.48);
  const uSunDir = uniform(new THREE.Vector3(-0.04, 0.20, -0.98).normalize());
  const uMistOpacity = uniform(0.34);
  const uMistColor = uniform(new THREE.Color(0x2b3742));
  const uAuroraIntensity = uniform(0.0);
  const uStarsIntensity = uniform(0.0);
  const uRainOpacity = uniform(0.14);

  const disposables: Array<{ dispose: () => void }> = [];

  // 1. 5-Octave Domain-Warped Nordic Cloud Deck & Exact Horizon-Matched Sky Dome
  const skyGeom = new THREE.SphereGeometry(2800, 48, 32);
  const skyMat = new THREE.MeshBasicNodeMaterial({
    side: THREE.BackSide,
    depthWrite: false,
  });
  const skyDir = positionLocal.normalize();
  const elev = skyDir.y.clamp(0.0, 1.0);
  const baseSky = mix(uSkyHorizon, uSkyTop, elev.pow(0.45));

  // Isotropic rotated 5-octave turbulent Nordic clouds (37 deg per octave -> ZERO parallel diagonal bands!)
  const projScale = float(1.0).div(elev.add(0.24));
  const ux = skyDir.x.mul(projScale).mul(1.65).add(uTime.mul(0.008));
  const uz = skyDir.z.mul(projScale).mul(1.65).sub(uTime.mul(0.006));
  // 37-degree rotation matrix (cos 37 = 0.7986, sin 37 = 0.6018) applied between octaves
  const r1x = ux.mul(0.80).sub(uz.mul(0.60));
  const r1z = ux.mul(0.60).add(uz.mul(0.80));
  const r2x = r1x.mul(0.80).sub(r1z.mul(0.60));
  const r2z = r1x.mul(0.60).add(r1z.mul(0.80));
  const r3x = r2x.mul(0.80).sub(r2z.mul(0.60));
  const r3z = r2x.mul(0.60).add(r2z.mul(0.80));

  const n1 = sin(ux.mul(1.7).add(cos(uz.mul(1.9)))).mul(0.5).add(0.5);
  const n2 = cos(r1x.mul(3.5).add(sin(r1z.mul(3.9)))).mul(0.5).add(0.5);
  const n3 = sin(r2x.mul(7.2).sub(cos(r2z.mul(6.8)).add(uTime.mul(0.02)))).mul(0.5).add(0.5);
  const n4 = cos(r3x.mul(14.6).add(sin(r3z.mul(13.8)))).mul(0.5).add(0.5);
  const n5 = sin(ux.mul(26.0).sub(uz.mul(29.0))).mul(0.5).add(0.5);
  const fbmCloud = n1.mul(0.34).add(n2.mul(0.28)).add(n3.mul(0.18)).add(n4.mul(0.12)).add(n5.mul(0.08));

  const cloudFade = smoothstep(0.04, 0.26, elev).mul(float(1.0).sub(uStarsIntensity.mul(0.86)).clamp(0.08, 1.0));
  const cloudShaded = mix(uSkyTop.mul(0.72), uSkyHorizon.mul(1.04), smoothstep(0.30, 0.74, fbmCloud));
  const cloudedSky = mix(baseSky, cloudShaded, cloudFade.mul(0.46));

  // Backlit canyon-gap Mie scattering glow
  const sunDot = skyDir.dot(uSunDir).clamp(0.0, 1.0);
  const mieBroad = sunDot.pow(3.8).mul(0.36);
  const mieCore = sunDot.pow(22.0).mul(0.82);
  const mieDisk = sunDot.pow(160.0).mul(1.25);
  const skyWithMie = cloudedSky.add(uMieColor.mul(mieBroad.add(mieCore).add(mieDisk)).mul(uMieIntensity));

  // Exact 100% continuous horizon fog veil (matches water.ts horizonExact = mix(uFogColor, uSkyHorizon, 0.55)!)
  const horizonExact = mix(uMistColor, uSkyHorizon, 0.55);
  const horizonVeil = float(1.0).sub(smoothstep(0.0, 0.19, elev));
  skyMat.colorNode = mix(skyWithMie, horizonExact, horizonVeil);

  const skyMesh = new THREE.Mesh(skyGeom, skyMat);
  skyMesh.name = 'PassageSkyDome';
  skyMesh.frustumCulled = false;
  group.add(skyMesh);
  disposables.push(skyGeom, skyMat);

  // 2. Crisp 5,000-Star Arctic Night Sky
  const starCount = 5000;
  const starPos = new Float32Array(starCount * 3);
  const starCol = new Float32Array(starCount * 3);
  let seed = 1337;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < starCount; i++) {
    const theta = rand() * Math.PI * 2;
    const phi = Math.acos(0.05 + rand() * 0.95);
    const r = 2350;
    starPos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
    starPos[i * 3 + 1] = r * Math.cos(phi);
    starPos[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
    const bright = 0.55 + Math.pow(rand(), 2.6) * 2.5;
    const tint = rand();
    starCol[i * 3] = bright * (tint < 0.25 ? 0.74 : tint > 0.8 ? 1.0 : 0.92);
    starCol[i * 3 + 1] = bright * (tint > 0.8 ? 0.90 : 0.96);
    starCol[i * 3 + 2] = bright * (tint < 0.25 ? 1.0 : tint > 0.8 ? 0.75 : 0.98);
  }
  const starGeom = new THREE.BufferGeometry();
  starGeom.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
  starGeom.setAttribute('color', new THREE.BufferAttribute(starCol, 3));
  const starMat = new THREE.PointsNodeMaterial({
    size: 2.3,
    sizeAttenuation: false,
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  starMat.opacityNode = uStarsIntensity.mul(0.95);
  const starPoints = new THREE.Points(starGeom, starMat);
  starPoints.name = 'PassageStars';
  starPoints.frustumCulled = false;
  group.add(starPoints);
  disposables.push(starGeom, starMat);

  // 3. True Striated Vertical-Ray Undulating Aurora Borealis Curtains
  const auroraGroup = new THREE.Group();
  auroraGroup.name = 'PassageAuroraCurtains';
  const auroraMat = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
  const aUv = uv();
  const foldWave = sin(aUv.x.mul(9.5).add(uTime.mul(0.22))).mul(0.08)
    .add(sin(aUv.x.mul(19.0).sub(uTime.mul(0.31))).mul(0.04));
  const yShifted = aUv.y.sub(foldWave).clamp(0.0, 1.0);
  const r1 = sin(aUv.x.mul(38.0).add(uTime.mul(0.35))).mul(0.5).add(0.5);
  const r2 = sin(aUv.x.mul(86.0).sub(uTime.mul(0.55))).mul(0.5).add(0.5);
  const r3 = sin(aUv.x.mul(145.0).add(uTime.mul(0.78))).mul(0.5).add(0.5);
  const verticalRays = r1.mul(0.45).add(r2.mul(0.35)).add(r3.mul(0.20)).pow(2.4);

  const lowerEdge = smoothstep(0.06, 0.16, yShifted).mul(float(1.0).sub(smoothstep(0.16, 0.86, yShifted)).pow(1.4));
  const edgeFade = smoothstep(0.0, 0.14, aUv.x).mul(float(1.0).sub(smoothstep(0.86, 1.0, aUv.x)));
  const auroraCol = mix(
    mix(vec3(0.04, 1.35, 0.62), vec3(0.08, 0.94, 0.90), smoothstep(0.14, 0.42, yShifted)),
    vec3(0.50, 0.16, 1.15),
    smoothstep(0.38, 0.82, yShifted)
  );
  auroraMat.colorNode = auroraCol.mul(verticalRays.mul(2.3).add(0.35));
  auroraMat.opacityNode = lowerEdge.mul(edgeFade).mul(verticalRays.mul(0.82).add(0.18)).mul(uAuroraIntensity).mul(0.72);
  disposables.push(auroraMat);

  const ribbonSpecs = [
    { x: -15, z: -480, y: 175, span: 640, height: 150, curve: 145, rotY: 0.12 },
    { x: 35, z: -690, y: 240, span: 880, height: 190, curve: -185, rotY: -0.15 },
    { x: -30, z: -920, y: 290, span: 1120, height: 220, curve: 210, rotY: 0.07 },
  ];
  for (const rs of ribbonSpecs) {
    const g = new THREE.PlaneGeometry(rs.span, rs.height, 96, 12);
    const p = g.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const lx = p.getX(i);
      const t = lx / (rs.span * 0.5);
      p.setZ(i, Math.sin(t * Math.PI * 1.65) * rs.curve + Math.cos(t * Math.PI * 3.1) * rs.curve * 0.22);
    }
    p.needsUpdate = true;
    const m = new THREE.Mesh(g, auroraMat);
    m.position.set(rs.x, rs.y, rs.z);
    m.rotation.y = rs.rotY;
    auroraGroup.add(m);
    disposables.push(g);
  }
  group.add(auroraGroup);

  // 4. Distant Canyon-Exit Volumetric Mist Veils (deep background z < -440m only!)
  const mistMat = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const mUv = uv();
  const radial = mUv.sub(0.5).mul(2.0).length();
  const softOval = float(1.0).sub(smoothstep(0.12, 0.96, radial)).pow(2.2);
  const wisp1 = sin(mUv.x.mul(6.5).add(uTime.mul(0.12)).add(sin(mUv.y.mul(4.5)))).mul(0.5).add(0.5);
  const wisp2 = cos(mUv.x.mul(12.0).sub(uTime.mul(0.08)).add(mUv.y.mul(8.0))).mul(0.5).add(0.5);
  const wisp = wisp1.mul(0.6).add(wisp2.mul(0.4));
  const mistCamDist = positionWorld.sub(cameraPosition).length();
  const farOnlyFade = smoothstep(180.0, 380.0, mistCamDist);
  const mistLitColor = mix(uMistColor, uMieColor, float(0.62));
  mistMat.colorNode = mistLitColor.mul(float(0.82).add(wisp.mul(0.20)));
  mistMat.opacityNode = softOval.mul(wisp.mul(0.5).add(0.5)).mul(farOnlyFade).mul(uMistOpacity).mul(0.24);
  disposables.push(mistMat);

  const mistGeom = new THREE.PlaneGeometry(1, 1);
  disposables.push(mistGeom);
  const mistSpecs: Array<[number, number, number, number, number]> = [
    [0, 52, -520, 260, 145],
    [-25, 74, -650, 360, 200],
    [28, 66, -790, 440, 230],
    [-75, 134, -440, 190, 78],
    [80, 142, -470, 200, 82],
  ];
  for (const [mx, my, mz, mw, mh] of mistSpecs) {
    const m = new THREE.Mesh(mistGeom, mistMat);
    m.position.set(mx, my, mz);
    m.scale.set(mw, mh, 1);
    group.add(m);
  }

  // 5. Subtle Vessel Funnel Exhaust Wisps (floating bow polka-dot billboards completely removed!)
  const smokeCount = 14;
  const smokeMeshes: Array<{ mesh: THREE.Mesh; phase: number; stack: number }> = [];
  const smokeMat = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const sUv = uv();
  const sRad = sUv.sub(0.5).mul(2.0).length();
  const sAlpha = float(1.0).sub(smoothstep(0.1, 0.94, sRad)).pow(2.4);
  smokeMat.colorNode = mix(uMistColor, uMieColor, 0.22).mul(0.52);
  smokeMat.opacityNode = sAlpha.mul(0.08);
  disposables.push(smokeMat);

  for (let i = 0; i < smokeCount; i++) {
    const sm = new THREE.Mesh(mistGeom, smokeMat);
    group.add(sm);
    smokeMeshes.push({ mesh: sm, phase: i / smokeCount, stack: i % 2 === 0 ? -1.32 : 1.32 });
  }

  // 6. Subtle Wind-Slanted Atmospheric Storm Rain Streaks
  const rainCount = 520;
  const rainPositions = new Float32Array(rainCount * 6);
  for (let i = 0; i < rainCount; i++) {
    const rx = (rand() - 0.5) * 70;
    const ry = rand() * 34;
    const rz = (rand() - 0.5) * 70;
    rainPositions[i * 6] = rx;
    rainPositions[i * 6 + 1] = ry;
    rainPositions[i * 6 + 2] = rz;
    rainPositions[i * 6 + 3] = rx - 0.36;
    rainPositions[i * 6 + 4] = ry - 0.54;
    rainPositions[i * 6 + 5] = rz + 0.22;
  }
  const rainGeom = new THREE.BufferGeometry();
  rainGeom.setAttribute('position', new THREE.BufferAttribute(rainPositions, 3));
  const rainMat = new THREE.LineBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
  });
  rainMat.colorNode = mix(uMistColor, uMieColor, 0.35).mul(0.60);
  rainMat.opacityNode = uRainOpacity.mul(0.10);
  const rainLines = new THREE.LineSegments(rainGeom, rainMat);
  rainLines.name = 'PassageRainStreaks';
  rainLines.frustumCulled = false;
  group.add(rainLines);
  disposables.push(rainGeom, rainMat);

  // 7. Storm Lightning Directional Flash Rig
  const lightningLight = new THREE.DirectionalLight(0xc8e0ff, 0);
  lightningLight.position.set(140, 260, -280);
  group.add(lightningLight);

  let lightningEnabled = false;
  let lightningCooldown = 2.8;
  let lightningFlash = 0;

  const update = (
    elapsed: number,
    dt: number,
    vesselPos: THREE.Vector3,
    _vesselForward: THREE.Vector3
  ) => {
    uTime.value = elapsed;
    skyMesh.position.set(vesselPos.x, 0, vesselPos.z);
    starPoints.position.set(vesselPos.x, 0, vesselPos.z);

    for (let i = 0; i < smokeMeshes.length; i++) {
      const s = smokeMeshes[i];
      const age = (s.phase + elapsed * 0.22) % 1.0;
      const sx = vesselPos.x + s.stack + Math.sin(elapsed * 1.4 + i) * age * 1.8 + age * 1.1;
      const sy = vesselPos.y + 10.3 + age * 14.0;
      const sz = vesselPos.z + 1.9 + age * 16.0;
      s.mesh.position.set(sx, sy, sz);
      const scale = 1.1 + age * 6.4;
      s.mesh.scale.set(scale, scale * 0.85, 1);
      s.mesh.lookAt(vesselPos.x, sy, vesselPos.z + 60);
    }

    const rainOn = uRainOpacity.value > 0.02;
    rainLines.visible = rainOn;
    if (rainOn) {
      rainLines.position.set(vesselPos.x, 0, vesselPos.z);
      const posAttr = rainGeom.attributes.position as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;
      const fallStep = Math.min(dt, 0.05) * 38.0;
      for (let i = 0; i < rainCount; i++) {
        let y0 = arr[i * 6 + 1] - fallStep;
        if (y0 < 0.2) y0 += 34.0;
        arr[i * 6 + 1] = y0;
        arr[i * 6 + 4] = y0 - 0.54;
      }
      posAttr.needsUpdate = true;
    }

    if (lightningEnabled) {
      lightningCooldown -= dt;
      if (lightningCooldown <= 0) {
        lightningFlash = 1.0;
        lightningCooldown = 3.2 + Math.abs(Math.sin(elapsed * 1.93)) * 5.2;
        lightningLight.position.set(Math.sin(elapsed * 3.1) * 180, 240, vesselPos.z - 260);
      }
      if (lightningFlash > 0.001) {
        const flicker = lightningFlash > 0.55 ? 1.0 : Math.sin(lightningFlash * 28.0) * 0.4 + 0.6;
        lightningLight.intensity = lightningFlash * flicker * 10.0;
        lightningFlash = Math.max(0, lightningFlash - dt * 2.8);
      } else {
        lightningLight.intensity = 0;
      }
    } else {
      lightningLight.intensity = 0;
      lightningFlash = 0;
    }
  };

  const setMoodParams: PassageAtmosphereHandle['setMoodParams'] = (p) => {
    uSkyTop.value.setHex(p.skyTop);
    uSkyHorizon.value.setHex(p.skyHorizon);
    uMieColor.value.setHex(p.mieColor);
    uMieIntensity.value = p.mieIntensity;
    uSunDir.value.copy(p.sunDir).normalize();
    uMistOpacity.value = p.mistOpacity;
    uMistColor.value.setHex(p.fogColor);
    uRainOpacity.value = p.rainIntensity;
    uAuroraIntensity.value = p.auroraIntensity;
    uStarsIntensity.value = p.starsIntensity;
    auroraGroup.visible = p.auroraIntensity > 0.01;
    starPoints.visible = p.starsIntensity > 0.01;
    lightningEnabled = p.lightningEnabled;
  };

  const dispose = () => {
    for (const d of disposables) d.dispose();
  };

  return {
    group,
    skyMesh,
    lightningLight,
    update,
    setMoodParams,
    dispose,
  };
}
