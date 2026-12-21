import * as THREE from "three";
import { QUALITY } from "@/core/engine/quality.js";
import { BaseWorldSystem } from "@/core/engine/system.js";

interface Hawk {
  root: THREE.Group;
  wingL: THREE.Mesh;
  wingR: THREE.Mesh;
  cx: number;
  cz: number;
  radius: number;
  alt: number;
  angle: number;
  speed: number;
  flapPhase: number;
}

/** Lightweight circling desert hawks soaring high above the Wild West town. */
export class HawkSystem extends BaseWorldSystem {
  private readonly hawks: Hawk[] = [];

  constructor(scene: THREE.Scene) {
    super();
    const count = QUALITY.tier === "low" ? 2 : 3;
    const mat = new THREE.MeshBasicMaterial({ color: 0x261d17, side: THREE.DoubleSide });
    const wingGeo = new THREE.BufferGeometry();
    wingGeo.setAttribute(
      "position",
      new THREE.BufferAttribute(new Float32Array([0, 0, 0.22, 0.95, 0, -0.05, 0, 0, -0.28]), 3)
    );
    const bodyGeo = new THREE.ConeGeometry(0.08, 0.55, 4);
    bodyGeo.rotateX(Math.PI / 2);

    for (let i = 0; i < count; i++) {
      const root = new THREE.Group();
      root.add(new THREE.Mesh(bodyGeo, mat));
      const wingL = new THREE.Mesh(wingGeo, mat);
      const wingR = new THREE.Mesh(wingGeo, mat);
      wingR.scale.x = -1;
      root.add(wingL, wingR);
      scene.add(root);

      this.hawks.push({
        root,
        wingL,
        wingR,
        cx: 8 + (i - 1) * 14,
        cz: -4 + i * 12,
        radius: 18 + i * 7,
        alt: 25 + i * 4.5,
        angle: (i / count) * Math.PI * 2,
        speed: 0.18 + i * 0.03,
        flapPhase: i * 2.1,
      });
    }
  }

  public update(dt: number): void {
    for (let i = 0; i < this.hawks.length; i++) {
      const h = this.hawks[i]!;
      h.angle += h.speed * dt;
      h.flapPhase += dt * 3.8;
      h.root.position.set(
        h.cx + Math.cos(h.angle) * h.radius,
        h.alt + Math.sin(h.angle * 2) * 1.4,
        h.cz + Math.sin(h.angle) * h.radius
      );
      h.root.rotation.y = -h.angle;
      h.root.rotation.z = 0.22;
      const glide = Math.max(0, Math.sin(h.flapPhase * 0.35));
      const flap = glide * Math.sin(h.flapPhase * 2.4) * 0.35;
      h.wingL.rotation.z = 0.1 + flap;
      h.wingR.rotation.z = -0.1 - flap;
    }
  }
}

export const initHawks = (scene: THREE.Scene): HawkSystem => new HawkSystem(scene);
