import * as THREE from "three";

const THUMB_SIZE = 144;
const thumbCache = new Map<string, string>();
const inflight = new Map<string, Promise<string | null>>();

let renderer: THREE.WebGLRenderer | null = null;
let scene: THREE.Scene | null = null;
let camera: THREE.PerspectiveCamera | null = null;
let queueTail: Promise<void> = Promise.resolve();

function ensureStudio(): {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
} | null {
  if (renderer && scene && camera) return { renderer, scene, camera };
  try {
    renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
    renderer.setSize(THUMB_SIZE, THUMB_SIZE, false);
    renderer.setPixelRatio(1);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;

    scene = new THREE.Scene();
    const hemi = new THREE.HemisphereLight(0xfff1d6, 0x4a3423, 1.45);
    const key = new THREE.DirectionalLight(0xffe0b2, 2.2);
    key.position.set(6, 10, 8);
    const rim = new THREE.DirectionalLight(0x9cb8d9, 0.75);
    rim.position.set(-7, 5, -6);
    scene.add(hemi, key, rim);

    camera = new THREE.PerspectiveCamera(34, 1, 0.05, 500);
    return { renderer, scene, camera };
  } catch {
    return null;
  }
}

function renderObjectToDataUrl(template: THREE.Object3D): string | null {
  const studio = ensureStudio();
  if (!studio) return null;

  const clone = template.clone(true);
  clone.position.set(0, 0, 0);
  clone.rotation.set(0, 0, 0);
  clone.scale.setScalar(1);
  clone.updateMatrixWorld(true);

  const box = new THREE.Box3().setFromObject(clone);
  if (box.isEmpty()) return null;

  const center = box.getCenter(new THREE.Vector3());
  const sphere = box.getBoundingSphere(new THREE.Sphere());
  const radius = Math.max(0.25, sphere.radius);

  clone.position.sub(center);
  studio.scene.add(clone);

  const fovRad = THREE.MathUtils.degToRad(studio.camera.fov);
  const dist = (radius / Math.sin(fovRad / 2)) * 1.12;
  const yaw = THREE.MathUtils.degToRad(36);
  const pitch = THREE.MathUtils.degToRad(26);
  studio.camera.position.set(
    Math.sin(yaw) * Math.cos(pitch) * dist,
    Math.sin(pitch) * dist,
    Math.cos(yaw) * Math.cos(pitch) * dist
  );
  studio.camera.near = Math.max(0.05, dist - radius * 3);
  studio.camera.far = dist + radius * 4;
  studio.camera.lookAt(0, 0, 0);
  studio.camera.updateProjectionMatrix();

  studio.renderer.clear();
  studio.renderer.render(studio.scene, studio.camera);
  const url = studio.renderer.domElement.toDataURL("image/webp", 0.84);
  studio.scene.remove(clone);
  return url;
}

export function requestAssetThumbnail(
  key: string,
  loadTemplate: () => Promise<THREE.Object3D | null>
): Promise<string | null> {
  const cached = thumbCache.get(key);
  if (cached) return Promise.resolve(cached);

  const existing = inflight.get(key);
  if (existing) return existing;

  const job = new Promise<string | null>((resolve) => {
    queueTail = queueTail.then(async () => {
      const again = thumbCache.get(key);
      if (again) {
        resolve(again);
        return;
      }
      try {
        const tpl = await loadTemplate();
        if (!tpl) {
          resolve(null);
          return;
        }
        await new Promise<void>((r) => requestAnimationFrame(() => r()));
        const url = renderObjectToDataUrl(tpl);
        if (url) thumbCache.set(key, url);
        resolve(url);
      } catch {
        resolve(null);
      }
    });
  });

  inflight.set(key, job);
  void job.finally(() => inflight.delete(key));
  return job;
}
