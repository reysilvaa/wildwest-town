import { Howl } from "howler";

type TimeOfDay = "day" | "sunset" | "night";

export interface AudioOptions {
  dayBgmUrl?: string;
  sunsetBgmUrl?: string;
  nightBgmUrl?: string;
  rainAudioUrl?: string;
  thunderAudioUrl?: string;
  hoovesAudioUrl?: string;
  bellAudioUrl?: string;
  eagleAudioUrl?: string;
  snortAudioUrl?: string;
  saloonAudioUrl?: string;
  crowdAudioUrl?: string;
  banjoAudioUrl?: string;
  footstepsSandUrl?: string;
  footstepsMudUrl?: string;
  windmillAudioUrl?: string;
  gunshotsAudioUrl?: string;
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
  playTrainWhistle: () => void;
  playGunshot: () => void;
  updateHooves: (closestDist: number, speed: number) => void;
  updateSaloon: (closestDist: number) => void;
  updateCrowd: (nearbyCount: number) => void;
  updateFootsteps: (closestWalkingDist: number) => void;
  updateWindmill: (closestDist: number) => void;
  getSaloonState: () => { title: string; playing: boolean };
  nextSaloonTrack: () => void;
  toggleMute: () => boolean;
  isMuted: () => boolean;
}

const FADE_MS = 900;

const SALOON_PLAYLIST: readonly string[] = [
  "/bgm/playlist/01-Oh_Susanna.ogg",
  "/bgm/playlist/02-Camptown_Races.ogg",
  "/bgm/playlist/03-The_Wearing_of_the_Green.ogg",
  "/bgm/playlist/04-Columbia_the_Gem_of_the_Ocean.ogg",
  "/bgm/playlist/05-Dixie.ogg",
  "/bgm/playlist/06-The_Bonnie_Blue_Flag.ogg",
  "/bgm/playlist/07-Arkansas_Traveler.ogg",
  "/bgm/playlist/08-The_Battle_Cry_of_Freedom.ogg",
  "/bgm/playlist/09-Camptown_Races_for_Piano.ogg",
  "/bgm/playlist/10-Grandfather_s_Clock.ogg",
  "/bgm/playlist/11-Ring_Da_Banjo.ogg",
  "/bgm/playlist/12-Cowboy_Song_Medley.ogg",
];

export function initAudio(options: AudioOptions = {}): AudioSystem {
  const {
    dayBgmUrl = "/bgm/day.ogg",
    sunsetBgmUrl = "/bgm/sunset.ogg",
    nightBgmUrl = "/bgm/night.ogg",
    rainAudioUrl = "/bgm/weather/rain.ogg",
    thunderAudioUrl = "/bgm/weather/thunder.ogg",
    hoovesAudioUrl = "/bgm/sfx/horse-hooves.ogg",
    bellAudioUrl = "/bgm/sfx/church-bell.ogg",
    eagleAudioUrl = "/bgm/sfx/eagle-cry.ogg",
    snortAudioUrl = "/bgm/sfx/horse-snort.ogg",
    saloonAudioUrl = "/bgm/sfx/saloon-piano.ogg",
    crowdAudioUrl = "/bgm/sfx/crowd-chatter.ogg",
    banjoAudioUrl = "/bgm/sfx/banjo-ambient.ogg",
    footstepsSandUrl = "/bgm/sfx/footsteps-sand.ogg",
    footstepsMudUrl = "/bgm/sfx/footsteps-mud.ogg",
    windmillAudioUrl = "/bgm/sfx/windmill-creak.ogg",
    volume = 0.22,
    rainVolume = 0.55,
    thunderVolume = 0.75,
    initialTime = "day",
  } = options;

  const makeLoop = (src: string) =>
    new Howl({ src: [src], loop: true, volume: 0, preload: false });

  const bgm: Record<TimeOfDay, Howl> = {
    day: makeLoop(dayBgmUrl),
    sunset: makeLoop(sunsetBgmUrl),
    night: makeLoop(nightBgmUrl),
  };
  const rain = makeLoop(rainAudioUrl);
  const hooves = makeLoop(hoovesAudioUrl);
  const crowd = makeLoop(crowdAudioUrl);
  const footstepsSand = makeLoop(footstepsSandUrl);
  const footstepsMud = makeLoop(footstepsMudUrl);
  const windmill = makeLoop(windmillAudioUrl);

  // Lazy-streamed Saloon Radio shuffle (streams only 1 track at a time, 0 boot RAM overhead)
  let saloonTrack: Howl | null = null;
  let saloonTrackIdx = Math.floor(Math.random() * SALOON_PLAYLIST.length);
  let saloonTargetVol = 0;
  let saloonActive = false;

  function loadSaloonTrack(idx: number): Howl {
    saloonTrack?.unload();
    saloonActive = false;
    const src = SALOON_PLAYLIST[idx % SALOON_PLAYLIST.length] ?? saloonAudioUrl;
    const h = new Howl({
      src: [src],
      html5: true,
      volume: saloonTargetVol,
      onend: () => {
        saloonTrackIdx = (saloonTrackIdx + 1 + Math.floor(Math.random() * (SALOON_PLAYLIST.length - 1))) % SALOON_PLAYLIST.length;
        const next = loadSaloonTrack(saloonTrackIdx);
        if (saloonTargetVol > 0.005) {
          saloonActive = true;
          next.play();
        }
      },
    });
    saloonTrack = h;
    return h;
  }
  const thunder = new Howl({ src: [thunderAudioUrl], volume: thunderVolume, preload: false });
  const churchBell = new Howl({ src: [bellAudioUrl], volume: 0.55, preload: false });
  const eagleCry = new Howl({ src: [eagleAudioUrl], volume: 0.28, preload: false });
  const horseSnort = new Howl({ src: [snortAudioUrl], volume: 0.35, preload: false });
  const banjo = new Howl({ src: [banjoAudioUrl], volume: 0.36, preload: false });
  const gunshots = [1, 2, 3, 4, 5].map(
    (n) => new Howl({ src: [`/bgm/sfx/gunshot-${n}.ogg`], volume: 0.5, preload: false })
  );

  let currentTime: TimeOfDay = initialTime;
  let isRaining = false;
  let muted = false;
  let started = false;
  let eagleTimer = 14 + Math.random() * 14;
  let snortTimer = 12 + Math.random() * 16;
  let banjoTimer = 10 + Math.random() * 14;
  let nearestHorseDist = Infinity;

  function syncMix(): void {
    if (!started) return;
    const baseBgm = muted ? 0 : isRaining ? volume * 0.55 : volume;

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
    if (!started) return;
    const id = thunder.play();
    thunder.volume(Math.max(0, Math.min(1, thunderVolume * intensity)), id);
  }

  function playChurchBell(): void {
    if (!started) return;
    churchBell.play();
  }

  function playGunshot(): void {
    if (!started) return;
    const picked = gunshots[Math.floor(Math.random() * gunshots.length)]!;
    const id = picked.play();
    picked.rate(0.95 + Math.random() * 0.1, id);
  }

  function updateHooves(closestDist: number, speed: number): void {
    nearestHorseDist = closestDist;
    if (!started || speed < 0.35 || closestDist > 45) {
      if (hooves.playing()) hooves.pause();
      return;
    }
    const atten = Math.max(0, 1 - closestDist / 45);
    const vol = Math.min(0.65, 0.55 * atten * atten + 0.06 * atten);
    const rate = Math.max(0.75, Math.min(1.45, speed / 2.2));
    if (!hooves.playing()) hooves.play();
    hooves.volume(vol);
    hooves.rate(rate);
  }

  function formatTrackTitle(url: string): string {
    const file = url.split("/").pop() ?? "Saloon Piano";
    return file.replace(/^\d+-/, "").replace(/\.[^.]+$/, "").replace(/_/g, " ");
  }

  function nextSaloonTrack(): void {
    saloonTrackIdx = (saloonTrackIdx + 1) % SALOON_PLAYLIST.length;
    const next = loadSaloonTrack(saloonTrackIdx);
    if (saloonTargetVol > 0.005) {
      saloonActive = true;
      next.play();
    }
  }

  function getSaloonState(): { title: string; playing: boolean } {
    const url = SALOON_PLAYLIST[saloonTrackIdx % SALOON_PLAYLIST.length] ?? saloonAudioUrl;
    return { title: formatTrackTitle(url), playing: saloonActive && saloonTargetVol > 0.01 };
  }

  function updateSaloon(closestDist: number): void {
    if (!started || closestDist > 26) {
      saloonTargetVol = 0;
      if (saloonActive) {
        saloonActive = false;
        saloonTrack?.pause();
      }
      return;
    }
    const atten = Math.max(0, 1 - closestDist / 26);
    const timeBoost = currentTime === "night" ? 1.15 : currentTime === "sunset" ? 1.0 : 0.75;
    saloonTargetVol = Math.min(0.45, 0.42 * atten * atten * timeBoost);
    const track = saloonTrack ?? loadSaloonTrack(saloonTrackIdx);
    if (!saloonActive) {
      saloonActive = true;
      track.play();
    }
    track.volume(saloonTargetVol);
  }

  function updateCrowd(nearbyCount: number): void {
    if (!started || nearbyCount < 1) {
      if (crowd.playing()) crowd.pause();
      return;
    }
    const factor = Math.min(1, nearbyCount / 5);
    const vol = (0.18 + 0.37 * factor) * (isRaining ? 0.5 : 1.0);
    if (!crowd.playing()) crowd.play();
    crowd.volume(vol);
  }

  function updateFootsteps(closestWalkingDist: number): void {
    const active = isRaining ? footstepsMud : footstepsSand;
    const inactive = isRaining ? footstepsSand : footstepsMud;
    if (inactive.playing()) inactive.pause();

    if (!started || closestWalkingDist > 22) {
      if (active.playing()) active.pause();
      return;
    }
    const atten = Math.max(0, 1 - closestWalkingDist / 22);
    const vol = (isRaining ? 0.36 : 0.30) * atten;
    if (!active.playing()) active.play();
    active.volume(vol);
  }

  function updateWindmill(closestDist: number): void {
    if (!started || closestDist > 24) {
      if (windmill.playing()) windmill.pause();
      return;
    }
    const atten = Math.max(0, 1 - closestDist / 24);
    const vol = 0.22 * atten;
    if (!windmill.playing()) windmill.play();
    windmill.volume(vol);
  }

  function toggleMute(): boolean {
    muted = !muted;
    syncMix();
    return muted;
  }

  function isMuted(): boolean {
    return muted;
  }

  function playTrainWhistle(): void {
    if (!started || muted || typeof window === "undefined") return;
    try {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AC();
      const now = ctx.currentTime;
      const master = ctx.createGain();
      master.gain.setValueAtTime(0.001, now);
      master.gain.linearRampToValueAtTime(0.16, now + 0.14);
      master.gain.setValueAtTime(0.14, now + 1.05);
      master.gain.exponentialRampToValueAtTime(0.001, now + 1.65);
      master.connect(ctx.destination);

      // Authentic 1885 3-chime steam locomotive chord (D4 + F#4 + A4 slightly detuned)
      for (const freq of [293.66, 369.99, 440.0]) {
        const osc = ctx.createOscillator();
        osc.type = "triangle";
        osc.frequency.setValueAtTime(freq, now);
        osc.frequency.linearRampToValueAtTime(freq * 0.985, now + 1.6);
        osc.connect(master);
        osc.start(now);
        osc.stop(now + 1.7);
      }
      setTimeout(() => void ctx.close(), 1900);
    } catch {}
  }

  function update(dt: number): void {
    if (!started) return;

    // Ambient desert eagle cry during day/sunset
    if (currentTime !== "night" && !isRaining) {
      eagleTimer -= dt;
      if (eagleTimer <= 0) {
        eagleTimer = 24 + Math.random() * 22;
        eagleCry.play();
      }
    }

    // Occasional horse snort when camera is within 32m of a horse
    snortTimer -= dt;
    if (snortTimer <= 0) {
      snortTimer = 18 + Math.random() * 20;
      if (nearestHorseDist < 32) {
        const id = horseSnort.play();
        horseSnort.volume(0.38 * Math.max(0.15, 1 - nearestHorseDist / 32), id);
      }
    }

    // Occasional Wild West banjo riff during calm day/sunset (when not right next to saloon radio)
    if (currentTime !== "night" && !isRaining && !saloonTrack?.playing()) {
      banjoTimer -= dt;
      if (banjoTimer <= 0) {
        banjoTimer = 26 + Math.random() * 22;
        banjo.play();
      }
    }
  }

  return {
    update,
    setTimeOfDay,
    setDayTime,
    setRain,
    playThunder,
    playChurchBell,
    playTrainWhistle,
    playGunshot,
    updateHooves,
    updateSaloon,
    updateCrowd,
    updateFootsteps,
    updateWindmill,
    getSaloonState,
    nextSaloonTrack,
    toggleMute,
    isMuted,
  };
}
