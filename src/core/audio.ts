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
    if (currentTime === time && started) return;
    currentTime = time;
    syncMix();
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

  // Howler handles fading internally via Web Audio gain ramps — no per-frame work needed
  function update(_dt: number): void {}

  return { update, setTimeOfDay, setDayTime, setRain, playThunder, toggleMute, isMuted };
}
