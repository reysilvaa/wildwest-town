/**
 * Single Source of Truth for audio asset URLs, saloon playlist, and default mix levels.
 */

export const AUDIO_DEFAULTS = {
  fadeMs: 900,
  volume: 0.22,
  rainVolume: 0.55,
  thunderVolume: 0.75,
} as const;

export const SALOON_PLAYLIST: readonly string[] = [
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

export const AUDIO_URLS = {
  dayBgm: "/bgm/day.ogg",
  sunsetBgm: "/bgm/sunset.ogg",
  nightBgm: "/bgm/night.ogg",
  rain: "/bgm/weather/rain.ogg",
  thunder: "/bgm/weather/thunder.ogg",
  hooves: "/bgm/sfx/horse-hooves.ogg",
  bell: "/bgm/sfx/church-bell.ogg",
  eagle: "/bgm/sfx/eagle-cry.ogg",
  snort: "/bgm/sfx/horse-snort.ogg",
  saloon: "/bgm/sfx/saloon-piano.ogg",
  crowd: "/bgm/sfx/crowd-chatter.ogg",
  banjo: "/bgm/sfx/banjo-ambient.ogg",
  footstepsSand: "/bgm/sfx/footsteps-sand.ogg",
  footstepsMud: "/bgm/sfx/footsteps-mud.ogg",
  windmill: "/bgm/sfx/windmill-creak.ogg",
} as const;

export const SPATIAL_AUDIO_CONFIG = {
  WINDMILLS: [
    [3.5, -23.0],
    [40.5, 34.0],
    [-27.5, 54.0],
  ] as readonly [number, number][],
  CROWD_RADIUS_SQ: 784,
  FOOTSTEP_RADIUS_SQ: 484,
} as const;
