import { Howl, Howler } from "howler";

export type TimeOfDay = "day" | "sunset" | "night";

export interface AudioOptions {
  dayBgmUrl?: string;
  sunsetBgmUrl?: string;
  nightBgmUrl?: string;
  rainAudioUrl?: string;
  thunderAudioUrl?: string;
  volume?: number;
  rainVolume?: number;
  thunderVolume?: number;
  initialTime?: TimeOfDay;
}

export interface AudioSystem {
  update: (dt: number) => void;
  setTimeOfDay: (time: TimeOfDay) => void;
  setDayTime: (isDay: boolean) => void;
  setRain: (isRaining: boolean) => void;
  playThunder: (intensity?: number) => void;
  playChurchBell: () => void;
  playHoofStep: (distanceToCamera: number) => void;
  toggleMute: () => boolean;
  isMuted: () => boolean;
}

const FADE_MS = 900;

export function initAudio(options: AudioOptions = {}): AudioSystem {
  const {
    dayBgmUrl = "/bgm/day.ogg",
    sunsetBgmUrl = "/bgm/sunset.ogg",
    nightBgmUrl = "/bgm/night.ogg",
    rainAudioUrl = "/bgm/weather/rain.ogg",
    thunderAudioUrl = "/bgm/weather/thunder.ogg",
    volume = 0.45,
    rainVolume = 0.55,
    thunderVolume = 0.75,
    initialTime = "day",
  } = options;

  const makeLoop = (src: string) =>
    new Howl({ src: [src], loop: true, volume: 0, preload: true });

  const bgm: Record<TimeOfDay, Howl> = {
    day: makeLoop(dayBgmUrl),
    sunset: makeLoop(sunsetBgmUrl),
    night: makeLoop(nightBgmUrl),
  };
  const rain = makeLoop(rainAudioUrl);
  const thunder = new Howl({ src: [thunderAudioUrl], volume: thunderVolume, preload: true });

  let currentTime: TimeOfDay = initialTime;
  let isRaining = false;
  let muted = false;
  let started = false;

  function syncMix(): void {
    if (!started || muted) return;
    const baseBgm = isRaining ? volume * 0.55 : volume;

    (Object.keys(bgm) as TimeOfDay[]).forEach((t) => {
      const track = bgm[t];
      const target = t === currentTime ? baseBgm : 0;
      if (target > 0 && !track.playing()) track.play();
      track.fade(track.volume(), target, FADE_MS);
      if (target === 0 && track.playing()) {
        track.once("fade", () => {
          if (track.volume() <= 0.005) track.pause();
        });
      }
    });

    const rainTarget = isRaining ? rainVolume : 0;
    if (rainTarget > 0 && !rain.playing()) rain.play();
    rain.fade(rain.volume(), rainTarget, FADE_MS);
    if (rainTarget === 0 && rain.playing()) {
      rain.once("fade", () => {
        if (rain.volume() <= 0.005) rain.pause();
      });
    }
  }

  function unlock(): void {
    if (started) return;
    started = true;
    window.removeEventListener("pointerdown", unlock);
    window.removeEventListener("keydown", unlock);
    syncMix();
  }
  window.addEventListener("pointerdown", unlock);
  window.addEventListener("keydown", unlock);

  function setTimeOfDay(time: TimeOfDay): void {
    const changed = currentTime !== time;
    if (!changed && started) return;
    currentTime = time;
    syncMix();
    if (changed && started) playChurchBell();
  }

  function setDayTime(active: boolean): void {
    setTimeOfDay(active ? "day" : "night");
  }

  function setRain(active: boolean): void {
    if (isRaining === active && started) return;
    isRaining = active;
    syncMix();
  }

  function playThunder(intensity = 1.0): void {
    if (muted || !started) return;
    const id = thunder.play();
    thunder.volume(Math.max(0, Math.min(1, thunderVolume * intensity)), id);
  }

  function toggleMute(): boolean {
    muted = !muted;
    Howler.mute(muted);
    if (!muted) syncMix();
    return muted;
  }

  function isMuted(): boolean {
    return muted;
  }

  let lastHoofMs = 0;

  // Procedural metallic church bell toll via Howler's shared Web Audio context (zero external assets)
  function playChurchBell(): void {
    if (muted || !started) return;
    const ctx = Howler.ctx;
    if (!ctx || ctx.state !== "running") return;
    const now = ctx.currentTime;
    const freqs = [293.66, 587.33, 880.0]; // D4 bell harmonics
    for (let i = 0; i < freqs.length; i++) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = i === 0 ? "sine" : "triangle";
      osc.frequency.setValueAtTime(freqs[i]!, now);
      const peak = (0.09 / (i + 1)) * volume;
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(peak, now + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 2.8 - i * 0.6);
      osc.connect(gain).connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 2.9);
    }
  }

  // Distance-attenuated desert hoofbeat thud via Howler's shared AudioContext
  function playHoofStep(distanceToCamera: number): void {
    if (muted || !started || distanceToCamera > 26) return;
    const nowMs = performance.now();
    if (nowMs - lastHoofMs < 240) return;
    lastHoofMs = nowMs;
    const ctx = Howler.ctx;
    if (!ctx || ctx.state !== "running") return;
    const atten = Math.max(0, 1 - distanceToCamera / 26);
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(115 + Math.random() * 25, now);
    osc.frequency.exponentialRampToValueAtTime(48, now + 0.055);
    gain.gain.setValueAtTime(0.08 * atten * atten * volume, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.065);
    osc.connect(gain).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.07);
  }

  // Howler handles fading internally via Web Audio gain ramps — no per-frame work needed
  function update(_dt: number): void {}

  return { update, setTimeOfDay, setDayTime, setRain, playThunder, playChurchBell, playHoofStep, toggleMute, isMuted };
}
