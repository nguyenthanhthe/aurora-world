import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { ExplorerController, type InputState } from '../src/controls/explorer';
import { getLandmarkById } from '../src/world/landmarks';
import { getTerrainHeight } from '../src/world/terrain';

const IDLE_INPUT: InputState = {
  forward: false,
  backward: false,
  left: false,
  right: false,
  up: false,
  down: false,
  sprint: false,
  lookDeltaX: 0,
  lookDeltaY: 0,
};

describe('Aurora World first-person ExplorerController', () => {
  it('spawns grounded at Vista #1 Genesis Ring Valley looking North', () => {
    const camera = new THREE.PerspectiveCamera(58, 16 / 9, 0.5, 28000);
    const explorer = new ExplorerController(camera);
    const vista1 = getLandmarkById(1);
    expect(explorer.mode).toBe('walk');
    expect(camera.position.z).toBeCloseTo(vista1.vistaPos[2], 0);
    const forward = new THREE.Vector3();
    camera.getWorldDirection(forward);
    expect(forward.z).toBeLessThan(-0.7); // Looking North (-Z) through the 7 rings
  });

  it('toggles Walk <-> Flight and clamps scroll flight speed between 15 and 280 m/s', () => {
    const camera = new THREE.PerspectiveCamera(58, 16 / 9, 0.5, 28000);
    const explorer = new ExplorerController(camera);
    explorer.toggleMode();
    expect(explorer.mode).toBe('flight');

    explorer.adjustFlightSpeed(-10000);
    expect(explorer.flightSpeed).toBe(280);
    explorer.adjustFlightSpeed(10000);
    expect(explorer.flightSpeed).toBe(15);
  });

  it('ignores mouse look deltas when Pointer Lock is released (Escape / Tab drawer)', () => {
    const camera = new THREE.PerspectiveCamera(58, 16 / 9, 0.5, 28000);
    const explorer = new ExplorerController(camera);
    const initialQuat = camera.quaternion.clone();

    explorer.setPointerLocked(false);
    explorer.update(0.016, { ...IDLE_INPUT, lookDeltaX: 250, lookDeltaY: -120 });
    expect(camera.quaternion.angleTo(initialQuat)).toBeLessThan(1e-4);
  });

  it('smoothly glides to any of the 11 Vista Waypoints over ~1.0s and handles huge dt spikes safely', () => {
    const camera = new THREE.PerspectiveCamera(58, 16 / 9, 0.5, 28000);
    const explorer = new ExplorerController(camera);
    const vista8 = getLandmarkById(8);

    explorer.warpToVista(8);
    for (let i = 0; i < 70; i++) {
      explorer.update(0.016, IDLE_INPUT);
    }
    expect(camera.position.x).toBeCloseTo(vista8.vistaPos[0], 0);
    expect(camera.position.z).toBeCloseTo(vista8.vistaPos[2], 0);

    // Switch to high-speed flight and inject a 3.0s frame-hitch dt spike
    explorer.setMode('flight');
    explorer.setPointerLocked(true);
    explorer.adjustFlightSpeed(-10000); // 280 m/s
    explorer.update(3.0, { ...IDLE_INPUT, forward: true, down: true });
    const ground = getTerrainHeight(camera.position.x, camera.position.z);
    expect(camera.position.y).toBeGreaterThanOrEqual(ground + 2.5);
  });
});
