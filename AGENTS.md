# Rey01 — Project Agent Guidelines

## Stack & Verification
- Three.js + Rapier3D + Recast/DetourCrowd + Vite 8 + Tailwind v4 (`pnpm`, ESM, `@/*`).
- After code changes: run `pnpm typecheck`.
- After adding/removing GLBs under `public/models/`: run `pnpm manifest` then `pnpm typecheck`.
- Never leave large raw `.glb`/`.blend` files unignored in the repo root (Tailwind v4 Oxide scans unignored root files and can OOM); keep `exported-model*.glb`, `retargeted_animations*.glb`, and `*.blend` in `.gitignore`.

## Gameplay, Locomotion & Controls (RDR2 Standard)
- **Player NPC Controls** (`src/control/npc.ts`):
  - `W/A/S/D`: Move/Turn | `Shift`: Sprint | `E`: Mount/Dismount | `G`: Wave | `Esc`: Release
  - Right-click hold: AIM (`PistolIdle`/`PistolWalk`) | Left-click: SHOOT (`PistolShoot` one-shot) | Scroll wheel / Middle-drag: 360° camera orbit.
- **Weighted Locomotion**: Tune inertia, turn rates, banking, and separation in `RDR_LOCOMOTION_CONFIG` (`src/constants/game.ts`) and `src/gameplay/locomotion.ts`.
- **Animation Mixer Hygiene**:
  - Never use additive `+=` rotation on bones skipped by `AnimationMixer` (e.g., `RightHand_043`, `Head_08`); always set absolute rotations or apply lean/bank on `root`.
  - When player controls an NPC, call `target.pause(duration, true)` (`keepAnim = true`) so AI `controller.ts` does not overwrite `Run`/`Walk` back to `Idle`.
  - Always use cache-busting query params (`?v=N`) when replacing existing GLB animations/props during development.

## 3D Asset & Rig Reference
- Full canonical coordinates, modular seam rules, and Blender cutting/sculpting steps live in `public/models/npc/RIG_STANDARD.md`.
