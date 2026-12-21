# Rey01 — TODO & Roadmap

## Domain Cleanup (Opsional)
- [x] Pecah DOM action bar (`MOUNT / WAVE / AIM / SHOOT / RELEASE`) dari `src/systems/control/npc.ts` ke `src/ui/hud/npc-hud.ts`.
- [ ] Pindahkan `sampleTextureAverageColor` dari `src/entities/npc/wardrobe.ts` ke `src/core/assets/` jika nanti dipakai domain lain.
- [x] Daftarkan `scripts/validate-assets.mjs` ke `package.json` (`"validate": "node scripts/validate-assets.mjs"`) agar ikut dicek otomatis dan bersih di `knip`.

## Fitur & Konten Berikutnya
- [ ] Pindahkan `RIDER_NAMES` & dialog fallback NPC ke `public/models/npc_data.json`, serta preset cuaca ke `weather_presets.json`.
- [x] Audio kereta uap (peluit 3-chime Web Audio saat kereta tiba di stasiun).
- [x] NPC naik/turun di peron stasiun saat `vehicle:arrived` (`vehicle === "train"`).
- [x] Retarget sisa animasi kuda (`Head_But`, `Sleep`, `Rest_Pose`, `lay_to_idle`) dari `exported-model (6).glb` ke rig Midnight 33-bone.
- [x] Gameplay loop ringan (Bounty & Reputation + HUD toast).
