import * as THREE from 'three';
import type { LandmarkId, MovementMode, Vec3 } from '../types/world';
import { findNearestLandmark, getLandmarkById } from '../world/landmarks';
import { EYE_HEIGHT, MAX_PHYSICS_DT, resolveFlightMove, resolveWalkMove } from '../world/collision';
import { getTerrainHeight } from '../world/terrain';

export interface InputState {
  forward: boolean;
  backward: boolean;
  left: boolean;
  right: boolean;
  up: boolean;
  down: boolean;
  sprint: boolean;
  lookDeltaX: number;
  lookDeltaY: number;
}

export interface ExplorerStepResult {
  readonly nearBoundary: boolean;
  readonly activeLandmarkId: LandmarkId | null;
  readonly speed: number;
  readonly bearingDeg: number;
}

interface VistaGlideState {
  readonly startPos: THREE.Vector3;
  readonly endPos: THREE.Vector3;
  readonly startQuat: THREE.Quaternion;
  readonly endQuat: THREE.Quaternion;
  readonly startFov: number;
  readonly endFov: number;
  readonly targetYaw: number;
  readonly targetPitch: number;
  elapsed: number;
  readonly duration: number;
}

const WALK_SPEED = 11;
const SPRINT_SPEED = 24;
const JUMP_VELOCITY = 10.5;
const MIN_FLIGHT_SPEED = 15;
const MAX_FLIGHT_SPEED = 280;
const LOOK_SENSITIVITY = 0.0021;

function extractYawPitch(from: Vec3, to: Vec3): { yaw: number; pitch: number; quat: THREE.Quaternion } {
  const m = new THREE.Matrix4().lookAt(
    new THREE.Vector3(from[0], from[1], from[2]),
    new THREE.Vector3(to[0], to[1], to[2]),
    new THREE.Vector3(0, 1, 0)
  );
  const quat = new THREE.Quaternion().setFromRotationMatrix(m);
  const euler = new THREE.Euler().setFromQuaternion(quat, 'YXZ');
  return { yaw: euler.y, pitch: THREE.MathUtils.clamp(euler.x, -1.48, 1.48), quat };
}

export class ExplorerController {
  public mode: MovementMode = 'walk';
  public flightSpeed = 75;
  public isPointerLocked = false;

  private readonly camera: THREE.PerspectiveCamera;
  private yaw = 0;
  private pitch = 0;
  private bankRoll = 0;
  private verticalVel = 0;
  private grounded = true;
  private bobTimer = 0;
  private walkVel = new THREE.Vector3();
  private flightVel = new THREE.Vector3();
  private glide: VistaGlideState | null = null;

  private readonly forwardVec = new THREE.Vector3();
  private readonly rightVec = new THREE.Vector3();
  private readonly wishVec = new THREE.Vector3();
  private readonly eulerScratch = new THREE.Euler(0, 0, 0, 'YXZ');

  constructor(camera: THREE.PerspectiveCamera) {
    this.camera = camera;
    this.snapToVista(1);
  }

  snapToVista(id: LandmarkId): void {
    const landmark = getLandmarkById(id);
    const ground = getTerrainHeight(landmark.vistaPos[0], landmark.vistaPos[2]);
    const groundedY = Math.max(landmark.vistaPos[1], ground + EYE_HEIGHT);
    const pos: Vec3 = [landmark.vistaPos[0], groundedY, landmark.vistaPos[2]];

    const { yaw, pitch, quat } = extractYawPitch(pos, landmark.vistaTarget);
    this.camera.position.set(pos[0], pos[1], pos[2]);
    this.camera.quaternion.copy(quat);
    this.camera.fov = landmark.vistaFov;
    this.camera.updateProjectionMatrix();

    this.yaw = yaw;
    this.pitch = pitch;
    this.bankRoll = 0;
    this.verticalVel = 0;
    this.walkVel.set(0, 0, 0);
    this.flightVel.set(0, 0, 0);
    this.grounded = true;
    this.glide = null;
  }

  warpToVista(id: LandmarkId, duration = 1.0): void {
    const landmark = getLandmarkById(id);
    const ground = getTerrainHeight(landmark.vistaPos[0], landmark.vistaPos[2]);
    const endPos = new THREE.Vector3(
      landmark.vistaPos[0],
      Math.max(landmark.vistaPos[1], ground + EYE_HEIGHT),
      landmark.vistaPos[2]
    );
    const { yaw, pitch, quat } = extractYawPitch(
      [endPos.x, endPos.y, endPos.z],
      landmark.vistaTarget
    );

    const safeDuration = Number.isFinite(duration) ? Math.max(duration, 0.05) : 1.0;

    this.glide = {
      startPos: this.camera.position.clone(),
      endPos,
      startQuat: this.camera.quaternion.clone(),
      endQuat: quat,
      startFov: this.camera.fov,
      endFov: landmark.vistaFov,
      targetYaw: yaw,
      targetPitch: pitch,
      elapsed: 0,
      duration: safeDuration,
    };
    this.walkVel.set(0, 0, 0);
    this.flightVel.set(0, 0, 0);
    this.verticalVel = 0;
  }

  setMode(mode: MovementMode): void {
    if (mode !== 'walk' && mode !== 'flight') return;
    if (this.mode === mode) return;
    this.mode = mode;
    this.verticalVel = 0;
    this.bankRoll = 0;
    this.walkVel.set(0, 0, 0);
    if (mode === 'flight') {
      // Gentle lift off when entering flight from ground
      this.camera.position.y += 2.2;
      this.flightVel.set(0, 8, 0);
      this.grounded = false;
    } else {
      this.flightVel.set(0, 0, 0);
    }
  }

  toggleMode(): MovementMode {
    this.setMode(this.mode === 'walk' ? 'flight' : 'walk');
    return this.mode;
  }

  adjustFlightSpeed(wheelDeltaY: number): number {
    if (!Number.isFinite(wheelDeltaY) || wheelDeltaY === 0) return this.flightSpeed;
    // Scroll up (negative deltaY) increases cruise speed smoothly
    const factor = wheelDeltaY < 0 ? 1.18 : 1 / 1.18;
    const steps = Math.min(Math.max(Math.abs(wheelDeltaY) / 100, 1), 22);
    const mult = Math.pow(factor, steps);
    this.flightSpeed = THREE.MathUtils.clamp(
      Math.round(this.flightSpeed * mult),
      MIN_FLIGHT_SPEED,
      MAX_FLIGHT_SPEED
    );
    return this.flightSpeed;
  }

  setPointerLocked(locked: boolean): void {
    this.isPointerLocked = locked;
    if (!locked) {
      this.flightVel.multiplyScalar(0.35);
    }
  }

  update(dtInput: number, input: InputState): ExplorerStepResult {
    const dt = Number.isFinite(dtInput) ? Math.min(Math.max(dtInput, 0), MAX_PHYSICS_DT) : 0;

    // Handle active smooth 1.0s Vista glide
    if (this.glide) {
      this.glide.elapsed += dt;
      const rawT = Math.min(this.glide.elapsed / this.glide.duration, 1);
      // Cubic ease-in-out
      const t = rawT < 0.5 ? 4 * rawT * rawT * rawT : 1 - Math.pow(-2 * rawT + 2, 3) / 2;

      this.camera.position.lerpVectors(this.glide.startPos, this.glide.endPos, t);
      this.camera.quaternion.slerpQuaternions(this.glide.startQuat, this.glide.endQuat, t);
      this.camera.fov = THREE.MathUtils.lerp(this.glide.startFov, this.glide.endFov, t);
      this.camera.updateProjectionMatrix();

      if (rawT >= 1) {
        this.yaw = this.glide.targetYaw;
        this.pitch = this.glide.targetPitch;
        this.mode = 'walk';
        this.grounded = true;
        this.glide = null;
      }

      return this.buildStepResult(false, 0);
    }

    // Apply mouse look strictly when Pointer Lock is active (guard Windows/Chrome pointer-lock spike jumps)
    let yawTurnRate = 0;
    if (this.isPointerLocked) {
      const lookX = Number.isFinite(input.lookDeltaX)
        ? THREE.MathUtils.clamp(input.lookDeltaX, -260, 260)
        : 0;
      const lookY = Number.isFinite(input.lookDeltaY)
        ? THREE.MathUtils.clamp(input.lookDeltaY, -260, 260)
        : 0;
      const dyaw = -lookX * LOOK_SENSITIVITY;
      const dpitch = -lookY * LOOK_SENSITIVITY;
      this.yaw += dyaw;
      this.pitch = THREE.MathUtils.clamp(this.pitch + dpitch, -1.48, 1.48);
      yawTurnRate = dt > 0 ? dyaw / dt : 0;
    }

    let nearBoundary = false;
    let speed = 0;

    if (this.mode === 'walk') {
      this.bankRoll = THREE.MathUtils.lerp(this.bankRoll, 0, Math.min(dt * 10, 1));
      this.eulerScratch.set(this.pitch, this.yaw, 0, 'YXZ');
      this.camera.quaternion.setFromEuler(this.eulerScratch);

      const moveZ = (input.forward ? 1 : 0) - (input.backward ? 1 : 0);
      const moveX = (input.right ? 1 : 0) - (input.left ? 1 : 0);

      this.forwardVec.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
      this.rightVec.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));

      this.wishVec.set(0, 0, 0);
      if (this.isPointerLocked) {
        this.wishVec.addScaledVector(this.forwardVec, moveZ);
        this.wishVec.addScaledVector(this.rightVec, moveX);
      }

      const maxSpd = input.sprint ? SPRINT_SPEED : WALK_SPEED;
      if (this.wishVec.lengthSq() > 0) {
        this.wishVec.normalize().multiplyScalar(maxSpd);
      }
      this.walkVel.lerp(this.wishVec, Math.min(dt * 15, 1));
      if (this.walkVel.lengthSq() < 0.01 && this.wishVec.lengthSq() === 0) {
        this.walkVel.set(0, 0, 0);
      }
      speed = Math.hypot(this.walkVel.x, this.walkVel.z);

      if (this.isPointerLocked && input.up && this.grounded) {
        this.verticalVel = JUMP_VELOCITY;
        this.grounded = false;
      }

      const prevPos: Vec3 = [this.camera.position.x, this.camera.position.y, this.camera.position.z];
      const desiredXZ: readonly [number, number] = [
        prevPos[0] + this.walkVel.x * dt,
        prevPos[2] + this.walkVel.z * dt,
      ];

      const resolved = resolveWalkMove(prevPos, desiredXZ, this.verticalVel, dt);
      this.verticalVel = resolved.verticalVel;
      this.grounded = resolved.grounded;

      // Subtle natural walking head-bob
      let bobOffset = 0;
      if (resolved.grounded && speed > 0.5) {
        this.bobTimer += dt * (input.sprint ? 11.5 : 8.2);
        bobOffset = Math.sin(this.bobTimer) * (input.sprint ? 0.08 : 0.045);
      }

      this.camera.position.set(resolved.pos[0], resolved.pos[1] + bobOffset, resolved.pos[2]);
    } else {
      // Smooth inertial 3D Free Flight with aerodynamic banking roll
      const strafeAxis = (input.right ? 1 : 0) - (input.left ? 1 : 0);
      const targetRoll = this.isPointerLocked
        ? THREE.MathUtils.clamp(-strafeAxis * 0.14 + yawTurnRate * 0.045, -0.26, 0.26)
        : 0;
      this.bankRoll = THREE.MathUtils.lerp(this.bankRoll, targetRoll, Math.min(dt * 6, 1));

      this.eulerScratch.set(this.pitch, this.yaw, this.bankRoll, 'YXZ');
      this.camera.quaternion.setFromEuler(this.eulerScratch);

      this.camera.getWorldDirection(this.forwardVec);
      this.rightVec.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));

      this.wishVec.set(0, 0, 0);
      if (this.isPointerLocked) {
        const moveFwd = (input.forward ? 1 : 0) - (input.backward ? 1 : 0);
        const moveVert = (input.up ? 1 : 0) - (input.down ? 1 : 0);
        this.wishVec.addScaledVector(this.forwardVec, moveFwd);
        this.wishVec.addScaledVector(this.rightVec, strafeAxis);
        this.wishVec.y += moveVert;
      }

      const cruise = input.sprint ? Math.min(this.flightSpeed * 1.45, MAX_FLIGHT_SPEED) : this.flightSpeed;
      if (this.wishVec.lengthSq() > 0) {
        this.wishVec.normalize().multiplyScalar(cruise);
      }

      const accel = this.wishVec.lengthSq() > 0 ? 4.8 : 3.4;
      this.flightVel.lerp(this.wishVec, Math.min(dt * accel, 1));

      const resolved = resolveFlightMove(
        [this.camera.position.x, this.camera.position.y, this.camera.position.z],
        [this.flightVel.x, this.flightVel.y, this.flightVel.z],
        dt
      );
      this.camera.position.set(resolved.pos[0], resolved.pos[1], resolved.pos[2]);
      this.flightVel.set(resolved.velocity[0], resolved.velocity[1], resolved.velocity[2]);
      nearBoundary = resolved.nearBoundary;
      speed = this.flightVel.length();
    }

    return this.buildStepResult(nearBoundary, speed);
  }

  private buildStepResult(nearBoundary: boolean, speed: number): ExplorerStepResult {
    const nearest = findNearestLandmark(this.camera.position.x, this.camera.position.z);
    const activeLandmarkId =
      nearest.distance <= Math.max(nearest.landmark.radius * 1.45, 580)
        ? nearest.landmark.id
        : null;

    // Bearing degrees: 0 = North (-Z), 90 = East (+X), 180 = South (+Z), 270 = West (-X)
    this.camera.getWorldDirection(this.forwardVec);
    const bearingRad = Math.atan2(this.forwardVec.x, -this.forwardVec.z);
    const bearingDeg = ((bearingRad * 180) / Math.PI + 360) % 360;

    return {
      nearBoundary,
      activeLandmarkId,
      speed,
      bearingDeg,
    };
  }
}
