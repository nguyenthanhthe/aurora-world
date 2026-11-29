import * as THREE from 'three/webgpu';

export type CinemaShotId = 'chase' | 'quarter' | 'deck' | 'wide';

interface ShotSpec {
  azimuth: number; // radians relative to vessel stern (+Z behind ship = 0, Math.PI = bow front!)
  elevation: number; // radians above horizon
  distance: number; // meters from vessel focus
  targetOffset: [number, number, number]; // local offset (x right, y up, z aft)
  fov: number;
}

const SHOT_SPECS: Record<CinemaShotId, ShotSpec> = {
  // Exact Thunder Passage Ref 1 framing: full expedition vessel in lower-center third framed
  // by wide dark shimmering swells, lacy V-wake, and soaring wet basalt cliffs opening to sky!
  chase: {
    azimuth: 0.03,
    elevation: 0.145,
    distance: 36.5,
    targetOffset: [0, 6.2, -16.0],
    fov: 44,
  },
  // Exact Thunder Passage Ref 2 framing: dramatic low front-3/4 bow shot watching the dark
  // steel hull slice oncoming choppy dark waves beneath soaring basalt walls!
  quarter: {
    azimuth: Math.PI - 0.42,
    elevation: 0.055,
    distance: 29.0,
    targetOffset: [0, 4.4, 2.5],
    fov: 42,
  },
  // Clean port bridge-wing outlook looking past bow railings down the canyon (ZERO pole blocking center!)
  deck: {
    azimuth: 0.04,
    elevation: 0.03,
    distance: 1.0,
    targetOffset: [-3.4, 7.8, -4.6],
    fov: 50,
  },
  // Sweeping megalophobia telephoto shot dwarfing the ship beneath 220m walls & distant arch
  wide: {
    azimuth: 0.11,
    elevation: 0.17,
    distance: 58.0,
    targetOffset: [0, 11.5, -24.0],
    fov: 46,
  },
};

export interface PassageCameraHandle {
  shot: CinemaShotId;
  setShot: (shot: CinemaShotId, instant?: boolean) => void;
  setFov: (fov: number) => void;
  update: (
    dt: number,
    elapsed: number,
    vesselPos: THREE.Vector3,
    vesselYaw: number
  ) => void;
  dispose: () => void;
}

export function createPassageCamera(
  camera: THREE.PerspectiveCamera,
  domElement: HTMLElement
): PassageCameraHandle {
  let currentShot: CinemaShotId = 'chase';
  let targetAzimuth = SHOT_SPECS.chase.azimuth;
  let targetElevation = SHOT_SPECS.chase.elevation;
  let targetDistance = SHOT_SPECS.chase.distance;
  const targetOffset = new THREE.Vector3(...SHOT_SPECS.chase.targetOffset);

  let curAzimuth = targetAzimuth;
  let curElevation = targetElevation;
  let curDistance = targetDistance;
  const curOffset = targetOffset.clone();
  let targetFov = SHOT_SPECS.chase.fov;

  let isDragging = false;
  let lastX = 0;
  let lastY = 0;

  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    isDragging = true;
    lastX = e.clientX;
    lastY = e.clientY;
    domElement.setPointerCapture?.(e.pointerId);
  };

  const onPointerMove = (e: PointerEvent) => {
    if (!isDragging) return;
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    targetAzimuth -= dx * 0.0052;
    targetElevation = Math.max(-0.04, Math.min(0.85, targetElevation + dy * 0.0042));
  };

  const onPointerUp = (e: PointerEvent) => {
    if (!isDragging) return;
    isDragging = false;
    domElement.releasePointerCapture?.(e.pointerId);
  };

  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    targetDistance = Math.max(10.0, Math.min(95.0, targetDistance * (1 + e.deltaY * 0.0008)));
  };

  domElement.addEventListener('pointerdown', onPointerDown);
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp);
  domElement.addEventListener('wheel', onWheel, { passive: false });

  const setShot = (shot: CinemaShotId, instant = false) => {
    currentShot = shot;
    const spec = SHOT_SPECS[shot];
    targetAzimuth = spec.azimuth;
    targetElevation = spec.elevation;
    targetDistance = spec.distance;
    targetOffset.set(...spec.targetOffset);
    targetFov = spec.fov;
    if (instant) {
      curAzimuth = targetAzimuth;
      curElevation = targetElevation;
      curDistance = targetDistance;
      curOffset.copy(targetOffset);
      camera.fov = targetFov;
      camera.updateProjectionMatrix();
    }
  };

  const setFov = (fov: number) => {
    if (!Number.isFinite(fov)) return;
    targetFov = Math.max(28, Math.min(82, fov));
  };

  const lookTarget = new THREE.Vector3();
  const desiredPos = new THREE.Vector3();

  const update = (
    dt: number,
    elapsed: number,
    vesselPos: THREE.Vector3,
    vesselYaw: number
  ) => {
    const safeDt = Number.isFinite(dt) ? Math.min(0.05, Math.max(0, dt)) : 0.016;
    const damp = 1.0 - Math.exp(-safeDt * 6.5);

    curAzimuth += (targetAzimuth - curAzimuth) * damp;
    curElevation += (targetElevation - curElevation) * damp;
    curDistance += (targetDistance - curDistance) * damp;
    curOffset.lerp(targetOffset, damp);

    if (Math.abs(camera.fov - targetFov) > 0.05) {
      camera.fov += (targetFov - camera.fov) * damp;
      camera.updateProjectionMatrix();
    }

    const totalYaw = vesselYaw + curAzimuth;
    const cosEl = Math.cos(curElevation);
    const sinEl = Math.sin(curElevation);

    const swayX = Math.sin(elapsed * 0.65) * 0.18;
    const swayY = Math.cos(elapsed * 0.92) * 0.14;

    const sinV = Math.sin(vesselYaw);
    const cosV = Math.cos(vesselYaw);
    const ox = curOffset.x * cosV + curOffset.z * sinV;
    const oz = -curOffset.x * sinV + curOffset.z * cosV;

    lookTarget.set(vesselPos.x + ox, vesselPos.y + curOffset.y, vesselPos.z + oz);

    if (currentShot === 'deck') {
      // Positioned cleanly outboard on the port bridge wing overlooking bow & gorge — zero mast occlusion!
      desiredPos.set(
        vesselPos.x - 3.65 * cosV - 5.1 * sinV,
        vesselPos.y + 8.15 + swayY * 0.4,
        vesselPos.z + 3.65 * sinV - 5.1 * cosV
      );
      const lookAz = vesselYaw + curAzimuth;
      lookTarget.set(
        desiredPos.x - Math.sin(lookAz) * 110,
        desiredPos.y + Math.sin(curElevation) * 45 + 3.5,
        desiredPos.z - Math.cos(lookAz) * 110
      );
    } else {
      desiredPos.set(
        vesselPos.x + Math.sin(totalYaw) * cosEl * curDistance + swayX,
        Math.max(2.0, vesselPos.y + 2.8 + sinEl * curDistance + swayY),
        vesselPos.z + Math.cos(totalYaw) * cosEl * curDistance
      );
    }

    camera.position.copy(desiredPos);
    camera.lookAt(lookTarget);
  };

  const dispose = () => {
    domElement.removeEventListener('pointerdown', onPointerDown);
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', onPointerUp);
    domElement.removeEventListener('wheel', onWheel);
  };

  return {
    get shot() {
      return currentShot;
    },
    setShot,
    setFov,
    update,
    dispose,
  };
}
