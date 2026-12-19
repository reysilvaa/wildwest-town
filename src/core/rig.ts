import * as THREE from "three";

const _pA = new THREE.Vector3();
const _pB = new THREE.Vector3();
const _cur = new THREE.Vector3();
const _tgt = new THREE.Vector3();
const _dQ = new THREE.Quaternion();
const _bQ = new THREE.Quaternion();
const _pQ = new THREE.Quaternion();
const _goalQ = new THREE.Quaternion();

/**
 * Aims a skeleton bone toward a world-space direction vector (zero allocations).
 * Optionally clamps angular deviation from restLocalQ and slerps smoothly.
 */
export function aimBoneWorld(
  bone: THREE.Object3D | undefined,
  child: THREE.Object3D | undefined,
  worldDir: THREE.Vector3,
  restLocalQ?: THREE.Quaternion,
  maxSwingRad?: number,
  smooth = 1
): void {
  if (!bone || !child || worldDir.lengthSq() < 1e-6) return;
  bone.parent?.updateWorldMatrix(true, false);
  bone.updateWorldMatrix(true, true);
  bone.getWorldPosition(_pA);
  child.getWorldPosition(_pB);
  _cur.subVectors(_pB, _pA);
  if (_cur.lengthSq() < 1e-6) return;
  _cur.normalize();
  _tgt.copy(worldDir).normalize();
  _dQ.setFromUnitVectors(_cur, _tgt);
  bone.getWorldQuaternion(_bQ);
  if (bone.parent) {
    bone.parent.getWorldQuaternion(_pQ).invert();
    _goalQ.copy(_pQ).multiply(_dQ).multiply(_bQ);
  } else {
    _goalQ.copy(_dQ).multiply(_bQ);
  }
  if (restLocalQ && maxSwingRad !== undefined) {
    const angle = restLocalQ.angleTo(_goalQ);
    if (angle > maxSwingRad && angle > 1e-4) {
      _goalQ.slerpQuaternions(restLocalQ, _goalQ, maxSwingRad / angle);
    }
  }
  if (smooth < 1) bone.quaternion.slerp(_goalQ, smooth);
  else bone.quaternion.copy(_goalQ);
}

/**
 * Aims a skeleton bone along a direction expressed in `root`'s local space (zero allocations).
 */
export function aimBoneLocal(
  root: THREE.Object3D,
  bone: THREE.Object3D | undefined,
  child: THREE.Object3D | undefined,
  x: number,
  y: number,
  z: number
): void {
  if (!bone || !child) return;
  _tgt.set(x, y, z).applyQuaternion(root.quaternion);
  aimBoneWorld(bone, child, _tgt);
}
