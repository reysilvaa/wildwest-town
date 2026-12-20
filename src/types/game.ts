export type LocomotionMode = "Idle" | "Walk" | "Run";
export type PropKey = "barrel" | "crates" | "bench" | "cart" | "fence" | "hitching_post";

export interface MoveResult {
  x: number;
  y: number;
  z: number;
  rotY: number;
  speed: number;
  leanAngle: number;
  bankAngle: number;
  turnNorm: number;
  mode: LocomotionMode;
  animScale: number;
  moved: boolean;
  turningInPlace: boolean;
}

export interface SavedProp {
  kind: PropKey;
  x: number;
  y: number;
  z: number;
  rotY: number;
  scale?: number;
}
