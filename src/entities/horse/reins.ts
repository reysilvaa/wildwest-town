import * as THREE from "three";

export interface ReinStrip {
  mesh: THREE.Mesh;
  posAttr: THREE.BufferAttribute;
  fromBone: THREE.Object3D;
  toBone?: THREE.Object3D;
  toWorldPos?: THREE.Vector3;
}

const REIN_SEGMENTS = 8;
const REIN_SIDES = 4;
const REIN_RADIUS = 0.007;

const _rStart = new THREE.Vector3();
const _rEnd = new THREE.Vector3();
const _rPt = new THREE.Vector3();
const _rTan = new THREE.Vector3();
const _rSide = new THREE.Vector3();
const _rUp = new THREE.Vector3();
const _worldUp = new THREE.Vector3(0, 1, 0);

let sharedRopeMaterial: THREE.MeshStandardMaterial | null = null;

function getRopeMaterial(): THREE.MeshStandardMaterial {
  if (sharedRopeMaterial) return sharedRopeMaterial;
  const c = document.createElement("canvas");
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#4d2c15";
  ctx.fillRect(0, 0, 64, 64);
  ctx.strokeStyle = "#7a4a24";
  ctx.lineWidth = 5;
  for (let i = -64; i < 128; i += 12) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + 64, 64);
    ctx.stroke();
  }
  ctx.strokeStyle = "#2b1608";
  ctx.lineWidth = 2;
  for (let i = -64; i < 128; i += 12) {
    ctx.beginPath();
    ctx.moveTo(i + 5, 0);
    ctx.lineTo(i + 69, 64);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 14);
  tex.colorSpace = THREE.SRGBColorSpace;
  sharedRopeMaterial = new THREE.MeshStandardMaterial({
    map: tex,
    roughness: 0.85,
    metalness: 0.05,
  });
  return sharedRopeMaterial;
}

/**
 * Creates a dynamic catenary braided rope/rein mesh between two bones or a bone and a world point.
 */
export function createReinStrip(
  fromBone: THREE.Object3D,
  toBone?: THREE.Object3D,
  toWorldPos?: THREE.Vector3
): ReinStrip {
  const ringCount = REIN_SEGMENTS + 1;
  const vertCount = ringCount * REIN_SIDES;
  const positions = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const indices: number[] = [];

  for (let i = 0; i < ringCount; i++) {
    const v = i / REIN_SEGMENTS;
    for (let j = 0; j < REIN_SIDES; j++) {
      const idx = i * REIN_SIDES + j;
      uvs[idx * 2] = j / REIN_SIDES;
      uvs[idx * 2 + 1] = v;
    }
  }
  for (let i = 0; i < REIN_SEGMENTS; i++) {
    for (let j = 0; j < REIN_SIDES; j++) {
      const jNext = (j + 1) % REIN_SIDES;
      const a = i * REIN_SIDES + j;
      const b = i * REIN_SIDES + jNext;
      const c = (i + 1) * REIN_SIDES + j;
      const d = (i + 1) * REIN_SIDES + jNext;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  const posAttr = new THREE.BufferAttribute(positions, 3);
  posAttr.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute("position", posAttr);
  geo.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);

  const mesh = new THREE.Mesh(geo, getRopeMaterial());
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  return { mesh, posAttr, fromBone, toBone, toWorldPos };
}

export function updateReinStrip(parentRoot: THREE.Object3D, rein: ReinStrip): void {
  rein.fromBone.getWorldPosition(_rStart);
  if (rein.toBone) {
    rein.toBone.getWorldPosition(_rEnd);
  } else if (rein.toWorldPos) {
    _rEnd.copy(rein.toWorldPos);
  } else {
    return;
  }
  parentRoot.worldToLocal(_rStart);
  parentRoot.worldToLocal(_rEnd);

  _rTan.subVectors(_rEnd, _rStart);
  const len = _rTan.length();
  if (len < 1e-4) return;
  _rTan.divideScalar(len);
  _rSide.crossVectors(_rTan, _worldUp);
  if (_rSide.lengthSq() < 1e-5) _rSide.set(1, 0, 0);
  else _rSide.normalize();
  _rUp.crossVectors(_rSide, _rTan).normalize();

  const sag = Math.min(0.14, len * 0.16);
  const arr = rein.posAttr.array as Float32Array;
  for (let i = 0; i <= REIN_SEGMENTS; i++) {
    const t = i / REIN_SEGMENTS;
    _rPt.lerpVectors(_rStart, _rEnd, t);
    _rPt.y -= 4 * t * (1 - t) * sag;
    for (let j = 0; j < REIN_SIDES; j++) {
      const ang = (j / REIN_SIDES) * Math.PI * 2;
      const ca = Math.cos(ang) * REIN_RADIUS;
      const sa = Math.sin(ang) * REIN_RADIUS;
      const off = (i * REIN_SIDES + j) * 3;
      arr[off] = _rPt.x + _rSide.x * ca + _rUp.x * sa;
      arr[off + 1] = _rPt.y + _rSide.y * ca + _rUp.y * sa;
      arr[off + 2] = _rPt.z + _rSide.z * ca + _rUp.z * sa;
    }
  }
  rein.posAttr.needsUpdate = true;
  rein.mesh.geometry.computeVertexNormals();
}

/**
 * Creates left/right dynamic reins between horse bit bones and rider hand bones.
 */
export function bindReins(
  parentRoot: THREE.Object3D,
  bitL: THREE.Object3D | undefined,
  bitR: THREE.Object3D | undefined,
  handL: THREE.Object3D | undefined,
  handR: THREE.Object3D | undefined
): ReinStrip[] | undefined {
  if (!bitL || !bitR || !handL || !handR) return undefined;
  const left = createReinStrip(bitL, handL);
  const right = createReinStrip(bitR, handR);
  parentRoot.add(left.mesh, right.mesh);
  return [left, right];
}
