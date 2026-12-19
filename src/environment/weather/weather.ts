import * as THREE from "three";
import { initSunMoon, type SunMoonSystem, type TimeOfDay, type WeatherCondition } from "@/environment/weather/sun-moon.js";
import { initRain, type RainSystem } from "@/environment/weather/rain.js";
import { initSettingsMenu, type SettingsMenu } from "@/ui/settings.js";
import { BaseWorldSystem } from "@/core/system.js";

export interface WeatherOptions {
  initialTime?: TimeOfDay;
  initialCondition?: WeatherCondition;
  autoCycle?: boolean;
  camera?: THREE.PerspectiveCamera;
  buildingBoxes?: THREE.Box3[];
  onTimeChange?: (time: TimeOfDay) => void;
  onConditionChange?: (condition: WeatherCondition) => void;
  onThunder?: () => void;
  onIndoorLightChange?: (intensity: number) => void;
  onToggleMute?: () => boolean;
  isMuted?: () => boolean;
}

export interface WeatherSystem {
  update: (dt: number) => void;
  setTimeOfDay: (time: TimeOfDay) => void;
  setCondition: (condition: WeatherCondition) => void;
  toggleTimeOfDay: () => void;
  toggleCondition: () => void;
  toggleAutoCycle: () => void;
  getState: () => { timeOfDay: TimeOfDay; condition: WeatherCondition; autoCycle: boolean };
}

interface WeatherPreset {
  bg: THREE.Color;
  fog: THREE.Color;
  fogDensity: number;
  sunColor: THREE.Color;
  sunIntensity: number;
  hemiSky: THREE.Color;
  hemiGround: THREE.Color;
  hemiIntensity: number;
  sunPos: THREE.Vector3;
  rainOpacity: number;
}

const CYCLE_DURATION = 360;
const phaseForTime = (t: TimeOfDay) => (t === "day" ? 0.25 : t === "sunset" ? 0.48 : 0.75);
const nextRainDelay = (c: WeatherCondition) => (c === "rain" ? 25 + Math.random() * 35 : 40 + Math.random() * 65);

export class WeatherController extends BaseWorldSystem implements WeatherSystem {
  private timeOfDay: TimeOfDay;
  private condition: WeatherCondition;
  private autoCycle: boolean;
  private cycleTimer: number;
  private rainBlend: number;
  private dustBlend: number;
  private currentIndoorLight = 0;
  private rainTimer: number;

  private readonly sunMoon: SunMoonSystem;
  private readonly rain: RainSystem;
  private readonly ui: SettingsMenu;
  private readonly sunBodyPos = new THREE.Vector3();
  private readonly activeLightPos = new THREE.Vector3();
  private readonly stateObj: { timeOfDay: TimeOfDay; condition: WeatherCondition; autoCycle: boolean };

  private readonly presets: Record<string, WeatherPreset> = {
    dayClear: { bg: new THREE.Color(0xd6a876), fog: new THREE.Color(0xd6a876), fogDensity: 0.01, sunColor: new THREE.Color(0xfff7e8), sunIntensity: 2.8, hemiSky: new THREE.Color(0xd6e5fb), hemiGround: new THREE.Color(0x9c7a56), hemiIntensity: 1.1, sunPos: new THREE.Vector3(30, 45, -20), rainOpacity: 0 },
    dayRain: { bg: new THREE.Color(0x2f3640), fog: new THREE.Color(0x2f3640), fogDensity: 0.019, sunColor: new THREE.Color(0x7e8a9c), sunIntensity: 0.65, hemiSky: new THREE.Color(0x303846), hemiGround: new THREE.Color(0x1b2029), hemiIntensity: 0.62, sunPos: new THREE.Vector3(30, 32, 20), rainOpacity: 0.85 },
    sunsetClear: { bg: new THREE.Color(0xbc4e2c), fog: new THREE.Color(0xb54320), fogDensity: 0.014, sunColor: new THREE.Color(0xff6a28), sunIntensity: 2.0, hemiSky: new THREE.Color(0xbf5535), hemiGround: new THREE.Color(0x4a2215), hemiIntensity: 0.85, sunPos: new THREE.Vector3(45, 4.0, -10), rainOpacity: 0 },
    sunsetRain: { bg: new THREE.Color(0x331d21), fog: new THREE.Color(0x331d21), fogDensity: 0.021, sunColor: new THREE.Color(0x7c3f34), sunIntensity: 0.55, hemiSky: new THREE.Color(0x48262b), hemiGround: new THREE.Color(0x221215), hemiIntensity: 0.48, sunPos: new THREE.Vector3(40, 5.0, -12), rainOpacity: 0.78 },
    nightClear: { bg: new THREE.Color(0x060a14), fog: new THREE.Color(0x060a14), fogDensity: 0.016, sunColor: new THREE.Color(0x7a9cc6), sunIntensity: 0.35, hemiSky: new THREE.Color(0x101c33), hemiGround: new THREE.Color(0x060912), hemiIntensity: 0.28, sunPos: new THREE.Vector3(-30, 45, 20), rainOpacity: 0 },
    nightRain: { bg: new THREE.Color(0x04060c), fog: new THREE.Color(0x04060c), fogDensity: 0.022, sunColor: new THREE.Color(0x455a78), sunIntensity: 0.18, hemiSky: new THREE.Color(0x0a101c), hemiGround: new THREE.Color(0x03050a), hemiIntensity: 0.16, sunPos: new THREE.Vector3(-25, 35, 18), rainOpacity: 0.85 },
    dustStorm: { bg: new THREE.Color(0xb8743c), fog: new THREE.Color(0xb8743c), fogDensity: 0.036, sunColor: new THREE.Color(0xe6a15c), sunIntensity: 1.35, hemiSky: new THREE.Color(0xc48245), hemiGround: new THREE.Color(0x5c3618), hemiIntensity: 0.78, sunPos: new THREE.Vector3(30, 28, -20), rainOpacity: 0 },
  };

  private readonly blendedPreset: WeatherPreset = { bg: new THREE.Color(), fog: new THREE.Color(), fogDensity: 0.01, sunColor: new THREE.Color(), sunIntensity: 2.8, hemiSky: new THREE.Color(), hemiGround: new THREE.Color(), hemiIntensity: 1.1, sunPos: new THREE.Vector3(30, 45, -20), rainOpacity: 0 };
  private readonly clearScratch: WeatherPreset = { bg: new THREE.Color(), fog: new THREE.Color(), fogDensity: 0.01, sunColor: new THREE.Color(), sunIntensity: 2.8, hemiSky: new THREE.Color(), hemiGround: new THREE.Color(), hemiIntensity: 1.1, sunPos: new THREE.Vector3(), rainOpacity: 0 };
  private readonly rainScratch: WeatherPreset = { bg: new THREE.Color(), fog: new THREE.Color(), fogDensity: 0.01, sunColor: new THREE.Color(), sunIntensity: 0.65, hemiSky: new THREE.Color(), hemiGround: new THREE.Color(), hemiIntensity: 0.6, sunPos: new THREE.Vector3(), rainOpacity: 0.85 };

  constructor(
    private readonly scene: THREE.Scene,
    private readonly sunLight: THREE.DirectionalLight,
    private readonly hemiLight: THREE.HemisphereLight,
    private readonly options: WeatherOptions = {}
  ) {
    super();
    this.timeOfDay = options.initialTime ?? "day";
    this.condition = options.initialCondition ?? "clear";
    this.autoCycle = options.autoCycle ?? true;
    this.cycleTimer = phaseForTime(this.timeOfDay) * CYCLE_DURATION;
    this.rainBlend = this.condition === "rain" ? 1 : 0;
    this.dustBlend = this.condition === "dust" ? 1 : 0;
    this.rainTimer = nextRainDelay(this.condition);
    this.stateObj = { timeOfDay: this.timeOfDay, condition: this.condition, autoCycle: this.autoCycle };

    this.sunMoon = initSunMoon(scene, options.camera, options.buildingBoxes);
    this.rain = initRain(scene, options.onThunder);
    this.ui = initSettingsMenu({
      onToggleTime: () => this.toggleTimeOfDay(),
      onToggleCondition: () => this.toggleCondition(),
      onToggleCycle: () => this.toggleAutoCycle(),
      onToggleMute: options.onToggleMute,
      isMuted: options.isMuted,
    });
    this.ui.update(this.timeOfDay, this.condition, this.autoCycle);
  }

  private lerpPreset(out: WeatherPreset, a: WeatherPreset, b: WeatherPreset, t: number): void {
    out.bg.copy(a.bg).lerp(b.bg, t);
    out.fog.copy(a.fog).lerp(b.fog, t);
    out.fogDensity = THREE.MathUtils.lerp(a.fogDensity, b.fogDensity, t);
    out.sunColor.copy(a.sunColor).lerp(b.sunColor, t);
    out.sunIntensity = THREE.MathUtils.lerp(a.sunIntensity, b.sunIntensity, t);
    out.hemiSky.copy(a.hemiSky).lerp(b.hemiSky, t);
    out.hemiGround.copy(a.hemiGround).lerp(b.hemiGround, t);
    out.hemiIntensity = THREE.MathUtils.lerp(a.hemiIntensity, b.hemiIntensity, t);
    out.rainOpacity = THREE.MathUtils.lerp(a.rainOpacity, b.rainOpacity, t);
  }

  private sampleTimeline(sunElev: number, rBlend: number): WeatherPreset {
    if (sunElev >= 0.06) {
      const t = THREE.MathUtils.smoothstep(sunElev, 0.06, 0.38);
      this.lerpPreset(this.clearScratch, this.presets.sunsetClear!, this.presets.dayClear!, t);
      this.lerpPreset(this.rainScratch, this.presets.sunsetRain!, this.presets.dayRain!, t);
    } else {
      const t = THREE.MathUtils.smoothstep(sunElev, -0.18, 0.06);
      this.lerpPreset(this.clearScratch, this.presets.nightClear!, this.presets.sunsetClear!, t);
      this.lerpPreset(this.rainScratch, this.presets.nightRain!, this.presets.sunsetRain!, t);
    }
    this.lerpPreset(this.blendedPreset, this.clearScratch, this.rainScratch, rBlend);
    return this.blendedPreset;
  }

  public setTimeOfDay(time: TimeOfDay): void {
    this.timeOfDay = time;
    this.options.onTimeChange?.(this.timeOfDay);
    this.ui.update(this.timeOfDay, this.condition, this.autoCycle);
  }

  public setCondition(c: WeatherCondition): void {
    this.condition = c;
    this.rainTimer = nextRainDelay(this.condition);
    this.options.onConditionChange?.(this.condition);
    this.ui.update(this.timeOfDay, this.condition, this.autoCycle);
  }

  public toggleTimeOfDay(): void {
    if (this.autoCycle) return;
    const times: TimeOfDay[] = ["day", "sunset", "night"];
    this.setTimeOfDay(times[(times.indexOf(this.timeOfDay) + 1) % times.length] ?? "day");
  }

  public toggleCondition(): void {
    const order: WeatherCondition[] = ["clear", "rain", "dust"];
    this.setCondition(order[(order.indexOf(this.condition) + 1) % order.length] ?? "clear");
  }

  public toggleAutoCycle(): void {
    this.autoCycle = !this.autoCycle;
    this.ui.update(this.timeOfDay, this.condition, this.autoCycle);
  }

  public getState(): { timeOfDay: TimeOfDay; condition: WeatherCondition; autoCycle: boolean } {
    this.stateObj.timeOfDay = this.timeOfDay;
    this.stateObj.condition = this.condition;
    this.stateObj.autoCycle = this.autoCycle;
    return this.stateObj;
  }

  public update(dt: number): void {
    if (this.autoCycle) {
      this.cycleTimer = (this.cycleTimer + dt) % CYCLE_DURATION;
    } else {
      const targetTimer = phaseForTime(this.timeOfDay) * CYCLE_DURATION;
      let diff = targetTimer - this.cycleTimer;
      if (diff > CYCLE_DURATION * 0.5) diff -= CYCLE_DURATION;
      if (diff < -CYCLE_DURATION * 0.5) diff += CYCLE_DURATION;
      this.cycleTimer = (this.cycleTimer + diff * Math.min(1, 3.5 * dt) + CYCLE_DURATION) % CYCLE_DURATION;
    }

    const solarAngle = (this.cycleTimer / CYCLE_DURATION) * Math.PI * 2;
    const cosA = Math.cos(solarAngle);
    const sinA = Math.sin(solarAngle);
    this.sunBodyPos.set(cosA * 52, sinA * 52, -14);
    const sunElev = sinA;

    if (this.autoCycle) {
      const newTime: TimeOfDay = sunElev >= 0.22 ? "day" : sunElev >= -0.08 ? "sunset" : "night";
      if (newTime !== this.timeOfDay) {
        this.timeOfDay = newTime;
        this.ui.update(this.timeOfDay, this.condition, this.autoCycle);
        this.options.onTimeChange?.(this.timeOfDay);
      }
    }

    this.rainTimer -= dt;
    if (this.rainTimer <= 0) {
      if (this.condition === "clear") {
        if (Math.random() < 0.55) this.setCondition("rain");
        else this.rainTimer = nextRainDelay("clear");
      } else {
        this.setCondition("clear");
      }
    }

    this.rainBlend += ((this.condition === "rain" ? 1 : 0) - this.rainBlend) * Math.min(1, 1.4 * dt);
    this.dustBlend += ((this.condition === "dust" ? 1 : 0) - this.dustBlend) * Math.min(1, 1.4 * dt);
    const p = this.sampleTimeline(sunElev, this.rainBlend);
    if (this.dustBlend > 0.005) this.lerpPreset(p, p, this.presets.dustStorm!, this.dustBlend);

    if (this.scene.background instanceof THREE.Color) this.scene.background.copy(p.bg);
    if (this.scene.fog && (this.scene.fog as THREE.FogExp2).color) {
      const fog = this.scene.fog as THREE.FogExp2;
      fog.color.copy(p.fog);
      fog.density = p.fogDensity;
    }

    if (sunElev >= 0) this.activeLightPos.set(this.sunBodyPos.x, Math.max(4.5, this.sunBodyPos.y), this.sunBodyPos.z);
    else this.activeLightPos.set(-this.sunBodyPos.x, Math.max(8, -this.sunBodyPos.y), -this.sunBodyPos.z);

    this.sunLight.color.copy(p.sunColor);
    this.sunLight.intensity = p.sunIntensity;
    this.sunLight.position.copy(this.activeLightPos);
    this.hemiLight.color.copy(p.hemiSky);
    this.hemiLight.groundColor.copy(p.hemiGround);
    this.hemiLight.intensity = p.hemiIntensity;

    const nightFactor = THREE.MathUtils.smoothstep(-sunElev, -0.05, 0.25);
    const targetIndoor = Math.min(1.0, nightFactor * 0.85 + this.rainBlend * 0.35);
    this.currentIndoorLight += (targetIndoor - this.currentIndoorLight) * Math.min(1, 2.0 * dt);
    this.options.onIndoorLightChange?.(this.currentIndoorLight);

    this.sunMoon.update(this.sunBodyPos, this.timeOfDay, this.condition);
    this.rain.update(dt, this.condition === "rain", p.rainOpacity);
  }
}

export const initWeather = (
  scene: THREE.Scene,
  sunLight: THREE.DirectionalLight,
  hemiLight: THREE.HemisphereLight,
  options?: WeatherOptions
): WeatherSystem => new WeatherController(scene, sunLight, hemiLight, options);
