import * as THREE from "three";
import CameraControls from "camera-controls";
import type { TownCameraControls } from "@/core/scene.js";
import { isPressed } from "@/control/keyboard.js";
import { getGroundHeightOnly } from "@/environment/terrain/height.js";

export interface CameraControllerOptions {
  speed?: number;
  sprintMultiplier?: number;
  minHeightOffset?: number;
}

export interface CameraController {
  update: (dt: number) => void;
}

export function initCameraController(
  camera: THREE.PerspectiveCamera,
  controls: TownCameraControls,
  options: CameraControllerOptions = {}
): CameraController {
  const {
    speed = 12,
    sprintMultiplier = 2.2,
    minHeightOffset = 1.2,
  } = options;

  const moveDir = new THREE.Vector3();
  const forward = new THREE.Vector3();
  const right = new THREE.Vector3();

  function update(dt: number): void {
    const isSprinting = isPressed("ShiftLeft", "ShiftRight");
    const moveSpeed = (isSprinting ? speed * sprintMultiplier : speed) * dt;

    moveDir.set(0, 0, 0);
    camera.getWorldDirection(forward);
    forward.y = 0;
    forward.normalize();
    right.crossVectors(forward, camera.up).normalize();

    if (isPressed("KeyW", "w", "ArrowUp")) moveDir.add(forward);
    if (isPressed("KeyS", "s", "ArrowDown")) moveDir.sub(forward);
    if (isPressed("KeyD", "d", "ArrowRight")) moveDir.add(right);
    if (isPressed("KeyA", "a", "ArrowLeft")) moveDir.sub(right);
    if (isPressed("KeyE", "e", "Space")) moveDir.y += 1;
    if (isPressed("KeyQ", "q")) moveDir.y -= 1;

    if (moveDir.lengthSq() > 0) {
      moveDir.normalize().multiplyScalar(moveSpeed);
      controls.raw.setPosition(
        camera.position.x + moveDir.x,
        camera.position.y + moveDir.y,
        camera.position.z + moveDir.z,
        false
      );
      controls.raw.setTarget(
        controls.target.x + moveDir.x,
        controls.target.y + moveDir.y,
        controls.target.z + moveDir.z,
        false
      );
    }

    // Clamp camera altitude above terrain dunes
    const minGroundY = getGroundHeightOnly(camera.position.x, camera.position.z) + minHeightOffset;
    if (camera.position.y < minGroundY) {
      const diff = minGroundY - camera.position.y;
      controls.raw.setPosition(camera.position.x, minGroundY, camera.position.z, false);
      controls.raw.setTarget(controls.target.x, controls.target.y + diff, controls.target.z, false);
    }
  }

  // Mobile dual-zone touch: left half = rotate, right half = pan/move camera, 2-finger = pinch zoom
  controls.raw.touches.one = CameraControls.ACTION.TOUCH_ROTATE;
  controls.raw.touches.two = CameraControls.ACTION.TOUCH_DOLLY_TRUCK;
  controls.domElement.addEventListener(
    "pointerdown",
    (e) => {
      if (!(e instanceof PointerEvent) || e.pointerType !== "touch") return;
      controls.raw.touches.one =
        e.clientX < window.innerWidth * 0.5
          ? CameraControls.ACTION.TOUCH_ROTATE
          : CameraControls.ACTION.TOUCH_TRUCK;
    },
    { capture: true }
  );

  let streetView = false;
  Object.assign(window, {
    __toggleCameraView: () => {
      streetView = !streetView;
      controls.setLookAt(
        10.0,
        streetView ? 1.8 : 11.5,
        streetView ? 5.0 : 30.0,
        streetView ? 10.0 : 9.5,
        streetView ? 1.6 : 4.5,
        streetView ? -10.0 : -16.0,
        true
      );
    },
  });

  return { update };
}
