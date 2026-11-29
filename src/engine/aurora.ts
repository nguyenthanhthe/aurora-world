import * as THREE from 'three/webgpu';
import {
  Fn,
  color,
  float,
  mix,
  sin,
  smoothstep,
  uniform,
  uv,
  vec3,
} from 'three/tsl';
import { computeAuroraVisibility } from './atmosphere';

export interface AuroraCurtains {
  readonly group: THREE.Group;
  readonly update: (time: number, skyPhase: number) => void;
  readonly dispose: () => void;
}

export function createAuroraCurtains(): AuroraCurtains {
  const group = new THREE.Group();
  group.name = 'AuroraBorealisCurtains';

  const uTime = uniform(0);
  const uVisibility = uniform(0);

  const ribbonConfigs = [
    { radius: 2450, height: 820, y: 740, zOffset: 650, arcStart: -1.15, arcLen: 2.3, phase: 0.0, scale: 1.0 },
    { radius: 3400, height: 1050, y: 980, zOffset: -450, arcStart: -1.35, arcLen: 2.7, phase: 2.1, scale: 1.25 },
    { radius: 4400, height: 1220, y: 1280, zOffset: -1850, arcStart: -1.25, arcLen: 2.5, phase: 4.3, scale: 0.9 },
  ];

  const emerald = color(0x28f5b8);
  const cyan = color(0x38bdf8);
  const violet = color(0x9b4dff);

  for (const cfg of ribbonConfigs) {
    const segU = 96;
    const segV = 12;
    const geom = new THREE.PlaneGeometry(1, cfg.height, segU, segV);
    const pos = geom.attributes.position;

    for (let i = 0; i < pos.count; i++) {
      const uNorm = pos.getX(i) + 0.5;
      const vLocal = pos.getY(i);
      const angle = cfg.arcStart + uNorm * cfg.arcLen;
      const waveR =
        cfg.radius +
        Math.sin(uNorm * Math.PI * 5 + cfg.phase) * 380 +
        Math.cos(uNorm * Math.PI * 9 - cfg.phase) * 160;
      const x = Math.sin(angle) * waveR;
      const z = cfg.zOffset - Math.cos(angle) * waveR * 0.65;
      const y = cfg.y + vLocal + Math.sin(uNorm * Math.PI * 3 + cfg.phase) * 120;
      pos.setXYZ(i, x, y, z);
    }
    geom.computeVertexNormals();

    const ribbonPhase = float(cfg.phase);
    const ribbonScale = float(cfg.scale);

    const auroraColorFn = Fn(() => {
      const uvCoord = uv();
      const t = uTime.mul(0.28);

      // Animated undulating vertical plasma folds
      const fold1 = sin(uvCoord.x.mul(22.0).mul(ribbonScale).add(t.mul(1.7)).add(ribbonPhase));
      const fold2 = sin(uvCoord.x.mul(47.0).sub(t.mul(2.3)).add(fold1.mul(1.4)));
      const fold3 = sin(uvCoord.x.mul(92.0).add(t.mul(3.4)).add(uvCoord.y.mul(3.5)));

      const rays = fold1.mul(0.45).add(fold2.mul(0.35)).add(fold3.mul(0.2)).mul(0.5).add(0.5);
      const sharpRays = rays.pow(2.2);

      // Vertical envelope: crisp glowing lower edge fading softly up into violet plasma
      const bottomEdge = smoothstep(0.0, 0.2, uvCoord.y);
      const topFade = float(1.0).sub(smoothstep(0.28, 1.0, uvCoord.y));
      const edgeMask = smoothstep(0.0, 0.14, uvCoord.x).mul(
        float(1.0).sub(smoothstep(0.86, 1.0, uvCoord.x))
      );

      const lowerBlend = mix(emerald, cyan, smoothstep(0.1, 0.55, uvCoord.y));
      const fullHue = mix(lowerBlend, violet, smoothstep(0.45, 0.92, uvCoord.y));

      const intensity = sharpRays.mul(bottomEdge).mul(topFade).mul(edgeMask).mul(uVisibility).mul(2.4);
      return vec3(fullHue.mul(intensity));
    });

    const auroraOpacityFn = Fn(() => {
      const uvCoord = uv();
      const t = uTime.mul(0.28);
      const wave = sin(uvCoord.x.mul(22.0).mul(ribbonScale).add(t.mul(1.7)).add(ribbonPhase))
        .mul(0.5)
        .add(0.5);
      const bottomEdge = smoothstep(0.0, 0.18, uvCoord.y);
      const topFade = float(1.0).sub(smoothstep(0.32, 1.0, uvCoord.y));
      const edgeMask = smoothstep(0.0, 0.15, uvCoord.x).mul(
        float(1.0).sub(smoothstep(0.85, 1.0, uvCoord.x))
      );
      return wave.mul(0.65).add(0.35).mul(bottomEdge).mul(topFade).mul(edgeMask).mul(uVisibility).mul(0.75);
    });

    const mat = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    mat.colorNode = auroraColorFn();
    mat.opacityNode = auroraOpacityFn();

    const mesh = new THREE.Mesh(geom, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 8;
    group.add(mesh);
  }

  group.visible = false;

  const update = (time: number, skyPhase: number) => {
    uTime.value = Number.isFinite(time) ? time : 0;
    const vis = computeAuroraVisibility(skyPhase);
    uVisibility.value = vis;
    group.visible = vis > 0.005;
  };

  const dispose = () => {
    group.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.isMesh) {
        mesh.geometry?.dispose();
        if (Array.isArray(mesh.material)) {
          mesh.material.forEach((m) => m.dispose());
        } else {
          mesh.material?.dispose();
        }
      }
    });
  };

  return { group, update, dispose };
}
