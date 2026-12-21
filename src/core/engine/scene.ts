import * as THREE from "three";
import CameraControls from "camera-controls";
import {
  BloomEffect,
  EffectComposer,
  EffectPass,
  RenderPass,
  ToneMappingEffect,
  ToneMappingMode,
  VignetteEffect,
} from "postprocessing";
import { acceleratedRaycast, computeBoundsTree, disposeBoundsTree } from "three-mesh-bvh";
import { QUALITY } from "@/core/engine/quality.js";

CameraControls.install({ THREE });

// Enable BVH-accelerated raycasting globally for all Three.js meshes
THREE.BufferGeometry.prototype.computeBoundsTree = computeBoundsTree;
THREE.BufferGeometry.prototype.disposeBoundsTree = disposeBoundsTree;
THREE.Mesh.prototype.raycast = acceleratedRaycast;

export interface TownCameraControls {
  raw: CameraControls;
  target: THREE.Vector3;
  domElement: HTMLElement;
  setLookAt: (px: number, py: number, pz: number, tx: number, ty: number, tz: number, smooth?: boolean) => void;
  setTarget: (tx: number, ty: number, tz: number, smooth?: boolean) => void;
  setColliderMeshes: (meshes: THREE.Object3D[]) => void;
  update: (dt?: number) => void;
}

export interface SceneOptions {
  fogColor?: number;
  fogDensity?: number;
  cameraPos?: [number, number, number];
  sunPos?: [number, number, number];
}

export interface SceneContext {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  controls: TownCameraControls;
  sunLight: THREE.DirectionalLight;
  hemiLight: THREE.HemisphereLight;
  render: (dt?: number) => void;
  setPostProcessing: (enabled: boolean) => void;
}

export function initScene(options: SceneOptions = {}): SceneContext {
  const {
    fogColor = 0xd6a876,
    fogDensity = 0.01,
    cameraPos = [10.0, 11.5, 30.0],
    sunPos = [30, 45, -20],
  } = options;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(fogColor);
  scene.fog = new THREE.FogExp2(fogColor, fogDensity);

  const camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.1, 1000);
  camera.position.set(...cameraPos);

  const renderer = new THREE.WebGLRenderer({
    antialias: QUALITY.antialias && QUALITY.tier === "low",
    powerPreference: "high-performance",
    precision: "mediump",
  });
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, QUALITY.pixelRatioCap));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;
  document.body.appendChild(renderer.domElement);

  const cc = new CameraControls(camera, renderer.domElement);
  cc.smoothTime = 0.25;
  cc.draggingSmoothTime = 0.12;
  cc.maxPolarAngle = Math.PI / 2 - 0.02;
  cc.minDistance = 2;
  cc.maxDistance = 70;
  cc.setLookAt(cameraPos[0], cameraPos[1], cameraPos[2], 9.5, 4.5, -16.0, false);

  const targetVec = new THREE.Vector3(9.5, 4.5, -16.0);
  const controls: TownCameraControls = {
    raw: cc,
    target: targetVec,
    domElement: renderer.domElement,
    setLookAt(px, py, pz, tx, ty, tz, smooth = true) {
      targetVec.set(tx, ty, tz);
      void cc.setLookAt(px, py, pz, tx, ty, tz, smooth);
    },
    setTarget(tx, ty, tz, smooth = false) {
      targetVec.set(tx, ty, tz);
      void cc.setTarget(tx, ty, tz, smooth);
    },
    setColliderMeshes(meshes) {
      cc.colliderMeshes = meshes;
    },
    update(dt = 0.016) {
      cc.update(dt);
      cc.getTarget(targetVec);
    },
  };

  // Warm western hemisphere light: sky warm gold, ground warm desert sand bounce
  const hemiLight = new THREE.HemisphereLight(0xffeedd, 0xd4a578, 1.4);
  hemiLight.position.set(0, 50, 0);
  scene.add(hemiLight);

  const sunLight = new THREE.DirectionalLight(0xfff5dd, 2.6);
  sunLight.position.set(...sunPos);
  sunLight.castShadow = true;
  const shadowRes = QUALITY.shadowMapSize;
  sunLight.shadow.mapSize.width = shadowRes;
  sunLight.shadow.mapSize.height = shadowRes;
  sunLight.shadow.camera.near = 0.5;
  sunLight.shadow.camera.far = 150;
  sunLight.shadow.camera.left = -55;
  sunLight.shadow.camera.right = 55;
  sunLight.shadow.camera.top = 55;
  sunLight.shadow.camera.bottom = -55;
  sunLight.shadow.bias = -0.0003;
  sunLight.shadow.radius = 1.5;
  scene.add(sunLight);

  let useComposer = QUALITY.tier !== "low";
  let composer: EffectComposer | null = null;
  if (useComposer) {
    renderer.toneMapping = THREE.NoToneMapping;
    composer = new EffectComposer(renderer, {
      frameBufferType: THREE.HalfFloatType,
      multisampling: 0,
    });
    composer.addPass(new RenderPass(scene, camera));
    const bloom = new BloomEffect({
      mipmapBlur: true,
      resolutionScale: 0.5,
      luminanceThreshold: 1.05,
      intensity: 0.45,
    });
    const vignette = new VignetteEffect({ offset: 0.35, darkness: 0.42 });
    const toneMapping = new ToneMappingEffect({ mode: ToneMappingMode.ACES_FILMIC });
    composer.addPass(new EffectPass(camera, bloom, vignette, toneMapping));
  }

  function setPostProcessing(enabled: boolean): void {
    useComposer = enabled && composer !== null;
    renderer.toneMapping = useComposer ? THREE.NoToneMapping : THREE.ACESFilmicToneMapping;
  }

  function render(dt?: number): void {
    if (useComposer && composer) {
      composer.render(dt);
    } else {
      renderer.render(scene, camera);
    }
  }

  window.addEventListener("resize", () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
    composer?.setSize(window.innerWidth, window.innerHeight);
  });

  return { scene, camera, renderer, controls, sunLight, hemiLight, render, setPostProcessing };
}
