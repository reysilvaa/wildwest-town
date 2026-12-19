import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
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
import { QUALITY } from "@/core/quality.js";

// Enable BVH-accelerated raycasting globally for all Three.js meshes
THREE.BufferGeometry.prototype.computeBoundsTree = computeBoundsTree;
THREE.BufferGeometry.prototype.disposeBoundsTree = disposeBoundsTree;
THREE.Mesh.prototype.raycast = acceleratedRaycast;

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
  controls: OrbitControls;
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
    antialias: QUALITY.antialias,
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

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.05;
  controls.screenSpacePanning = false;
  controls.maxPolarAngle = Math.PI / 2 - 0.02;
  controls.minDistance = 2;
  controls.maxDistance = 70;
  controls.target.set(9.5, 4.5, -16.0);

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
      multisampling: QUALITY.tier === "high" ? 4 : 0,
    });
    composer.addPass(new RenderPass(scene, camera));
    const bloom = new BloomEffect({
      mipmapBlur: true,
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
