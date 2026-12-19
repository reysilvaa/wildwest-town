import * as THREE from "three";
import CameraControls from "camera-controls";
import type { TownCameraControls } from "@/core/scene.js";
import { isPressed } from "@/control/keyboard.js";
import { BaseWorldSystem } from "@/core/system.js";
import { getGroundHeightOnly } from "@/environment/terrain/height.js";

export interface CameraControllerOptions {
  speed?: number;
  sprintMultiplier?: number;
  minHeightOffset?: number;
}

export class CameraController extends BaseWorldSystem {
  private readonly speed: number;
  private readonly sprintMultiplier: number;
  private readonly minHeightOffset: number;
  private readonly moveDir = new THREE.Vector3();
  private readonly forward = new THREE.Vector3();
  private readonly right = new THREE.Vector3();
  private streetView = false;

  constructor(
    private readonly camera: THREE.PerspectiveCamera,
    private readonly controls: TownCameraControls,
    options: CameraControllerOptions = {}
  ) {
    super();
    this.speed = options.speed ?? 12;
    this.sprintMultiplier = options.sprintMultiplier ?? 2.2;
    this.minHeightOffset = options.minHeightOffset ?? 1.2;

    controls.raw.touches.one = CameraControls.ACTION.TOUCH_ROTATE;
    controls.raw.touches.two = CameraControls.ACTION.TOUCH_DOLLY_TRUCK;
    controls.domElement.addEventListener("pointerdown", this.onTouchDown, { capture: true });

    Object.assign(window, { __toggleCameraView: () => this.toggleCameraView() });
  }

  private readonly onTouchDown = (e: Event): void => {
    if (!(e instanceof PointerEvent) || e.pointerType !== "touch") return;
    this.controls.raw.touches.one =
      e.clientX < window.innerWidth * 0.5 ? CameraControls.ACTION.TOUCH_ROTATE : CameraControls.ACTION.TOUCH_TRUCK;
  };

  public toggleCameraView(): void {
    this.streetView = !this.streetView;
    this.controls.setLookAt(
      10.0,
      this.streetView ? 1.8 : 11.5,
      this.streetView ? 5.0 : 30.0,
      this.streetView ? 10.0 : 9.5,
      this.streetView ? 1.6 : 4.5,
      this.streetView ? -10.0 : -16.0,
      true
    );
  }

  public update(dt: number): void {
    const isSprinting = isPressed("ShiftLeft", "ShiftRight");
    const moveSpeed = (isSprinting ? this.speed * this.sprintMultiplier : this.speed) * dt;

    this.moveDir.set(0, 0, 0);
    this.camera.getWorldDirection(this.forward);
    this.forward.y = 0;
    this.forward.normalize();
    this.right.crossVectors(this.forward, this.camera.up).normalize();

    if (isPressed("KeyW", "w", "ArrowUp")) this.moveDir.add(this.forward);
    if (isPressed("KeyS", "s", "ArrowDown")) this.moveDir.sub(this.forward);
    if (isPressed("KeyD", "d", "ArrowRight")) this.moveDir.add(this.right);
    if (isPressed("KeyA", "a", "ArrowLeft")) this.moveDir.sub(this.right);
    if (isPressed("KeyE", "e", "Space")) this.moveDir.y += 1;
    if (isPressed("KeyQ", "q")) this.moveDir.y -= 1;

    if (this.moveDir.lengthSq() > 0) {
      this.moveDir.normalize().multiplyScalar(moveSpeed);
      this.controls.raw.setPosition(
        this.camera.position.x + this.moveDir.x,
        this.camera.position.y + this.moveDir.y,
        this.camera.position.z + this.moveDir.z,
        false
      );
      this.controls.raw.setTarget(
        this.controls.target.x + this.moveDir.x,
        this.controls.target.y + this.moveDir.y,
        this.controls.target.z + this.moveDir.z,
        false
      );
    }

    const minGroundY = getGroundHeightOnly(this.camera.position.x, this.camera.position.z) + this.minHeightOffset;
    if (this.camera.position.y < minGroundY) {
      const diff = minGroundY - this.camera.position.y;
      this.controls.raw.setPosition(this.camera.position.x, minGroundY, this.camera.position.z, false);
      this.controls.raw.setTarget(this.controls.target.x, this.controls.target.y + diff, this.controls.target.z, false);
    }
  }
}

export const initCameraController = (
  camera: THREE.PerspectiveCamera,
  controls: TownCameraControls,
  options?: CameraControllerOptions
): CameraController => new CameraController(camera, controls, options);
