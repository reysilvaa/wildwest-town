# Rey01 — Project Agent Guidelines & Architecture Standard

## Stack & Quality Gates
- **Stack**: Three.js + Rapier3D + Recast/DetourCrowd + Vite 8 + Tailwind v4 (`pnpm`, ESM, `@/*`).
- **After code changes**: run `pnpm typecheck && knip` (must exit 0 with 0 unused files/exports).
- **After adding/removing/modifying GLBs under `public/models/`**: run `pnpm manifest && pnpm validate && pnpm typecheck`.
- **Tailwind v4 Oxide Safety**: Never leave large raw `.glb`/`.blend`/`.zip` files unignored in the repo root (keep them in `.gitignore`).

---

## Domain Architecture & Strict Layer Rules
Dependencies MUST flow strictly downward (**never import upward**):

```text
core (0) → world (1) → entities (2) → systems (3) → ui (4) → app (5) → main.ts
```

```text
src/
├── core/                  # Zero dependency on world/, entities/, systems/, ui/
│   ├── engine/            # scene.ts, loop.ts, system.ts, quality.ts, platform.ts, events.ts, fsm.ts, commands.ts
│   ├── state/             # store.ts (zustand/vanilla discrete game/world/UI state + persist)
│   ├── physics/           # collision.ts, crowd.ts, ragdoll.ts, bootstrap.ts
│   ├── assets/            # loader.ts, routes.ts, asset-cache.ts, load-queue.ts, model-utils.ts, rig.ts
│   ├── audio/             # audio.ts
│   ├── math/              # math.ts (smoothstep, wrapAngle), terrain-height.ts (getGroundHeightOnly)
│   ├── constants/         # game.ts (WORLD_GRAVITY, DATA_URLS, STORAGE_KEYS), keybinds.ts, rig.ts, wardrobe.ts
│   └── types/             # game.ts, world.ts (TimeOfDay, WeatherCondition), vehicle.ts (VehiclePhase, VehicleKind)
├── world/                 # Static environment & weather (zero UI imports)
│   ├── terrain/           # ground.ts
│   ├── town/              # town.ts, lighting.ts, railway.ts
│   └── weather/           # weather.ts, clouds.ts, rain.ts, sun-moon.ts, particles.ts
├── entities/              # 3D actors & behaviors (zero UI imports)
│   ├── npc/               # controller, modular, wardrobe, animations, lantern, scheduler, conversation, types, npc
│   ├── horse/             # horse, horse-player, animation, rider, reins, collision
│   ├── vehicles/          # stagecoach.ts, train.ts
│   └── wildlife/          # hawk.ts, tumbleweed.ts
├── systems/               # Player input, gameplay rules & external services (DOM-free!)
│   ├── control/           # keyboard.ts (getMoveInput), camera.ts, npc.ts
│   ├── gameplay/          # locomotion.ts, combat.ts, spatial-audio.ts, bounty.ts
│   └── services/          # ai-dialogue.ts
├── ui/                    # All DOM/HUD/Panels (never imported by core/world/entities)
│   ├── builder/           # builder.ts, builder-catalog.ts, builder-export.ts, thumbnail.ts
│   ├── hud/               # audio, pause, photo, mobile, building-panel, bubble-chat, bounty-hud, npc-hud
│   ├── panels/            # inspector, wardrobe-panel, preview, settings, onboarding, debug-overlay
│   └── shared/            # overlay.ts, dom.ts (renderIcon)
├── app/                   # Composition root modules
│   ├── setup-world.ts     # Initializes world, entities & worldEvents wiring
│   ├── setup-ui.ts        # Initializes HUD, panels, controls & dev tools
│   └── frame-update.ts    # Per-frame simulation & UI update runner
└── main.ts                # Pure ~25-line bootstrap entry point
```

---

## Single Source of Truth (SSOT) Rules
- **No magic strings or duplicated constants**:
  - Bone names & entity dimensions → `src/core/constants/rig.ts` (`NPC_BONES`, `HORSE_BONES`, `ENTITY_DIMENSIONS`).
  - Physics gravity, JSON data URLs, `localStorage` keys → `src/core/constants/game.ts` (`WORLD_GRAVITY`, `DATA_URLS`, `STORAGE_KEYS`).
  - All keyboard shortcuts & movement axes → `src/core/constants/keybinds.ts` (`KEYBINDS`) + `getMoveInput()` in `src/systems/control/keyboard.ts`.
  - Wardrobe labels & defaults → `src/core/constants/wardrobe.ts`.
  - Shared domain types → `src/core/types/{game,world,vehicle}.ts` (prefer `as const` + union types over `enum`).
- **Data-Driven Assets & Routes**:
  - All GLB URLs come from `public/models/manifest.json` (`pnpm manifest` auto-adds `?v=<mtime>` cache-busting).
  - Town layout (`town_layout.json`), horse spawns (`horse_data.json`), vehicle routes (`routes.json`), and porch colliders (`porch_map.json`) live in `public/models/`.
- **Decoupled Communication**:
  - Use `worldEvents` (`src/core/engine/events.ts`) for cross-system events (`shot:fired`, `vehicle:arrived`) instead of tight coupling.
  - Use `StateMachine<TState>` (`src/core/engine/fsm.ts`) for vehicle & AI state loops.
  - Reuse `src/core/assets/model-utils.ts` (`normalizeModelScale`, `getLowestBoneY`, `applyShadows`) and `loadOptionalGLTF` (`src/core/assets/loader.ts`).
  - Never add empty no-op exported functions or unnecessary pass-through re-export barrels.

---

## Gameplay, Locomotion & Rig Hygiene
- **Player NPC Controls** (`src/systems/control/npc.ts` + `src/ui/hud/npc-hud.ts`):
  - `W/A/S/D`: Move/Turn | `Shift`: Sprint | `E`: Mount/Dismount | `G`: Wave | `Esc`: Release
  - Right-click hold: AIM (`PistolIdle`/`PistolWalk`) | Left-click: SHOOT (`PistolShoot`) | Scroll / Middle-drag: 360° camera orbit.
- **Animation Mixer Hygiene**:
  - Never use additive `+=` rotation on bones skipped by `AnimationMixer` (e.g., `RightHand_043`, `Head_08`); always set absolute rotations or apply lean/bank on `root`.
  - When player controls an NPC, call `target.pause(duration, true)` (`keepAnim = true`) so AI `controller.ts` does not overwrite `Run`/`Walk` back to `Idle`.
- **3D Asset & Rig Reference**:
  - Canonical NPC rig (`60-bone SK_NPC_Base` + 4 permanent sockets) and Blender guidelines live in `public/models/npc/RIG_STANDARD.md`.
  - Canonical Horse rig: `33-bone` Midnight western horse (`public/models/animal/horse.glb`) with split animations in `public/models/animations/horse/`.
