# wildwest-town

Interactive 3D Wild West town built with **Three.js**, **TypeScript**, **Vite**, and **Tailwind CSS**.

## Features

- **3D World & Terrain**: Procedural ground/heightmap, Western town buildings, collision detection, and rolling tumbleweeds.
- **Dynamic Weather & Day/Night**: Sun/moon cycle, clouds, rain, and dynamic lighting.
- **Autonomous NPCs & AI Dialogue**: Modular NPCs with path navigation, lantern props, and AI-driven bubble chat conversations.
- **Controls & UI**: Desktop keyboard/camera controls, mobile touch controls, building panel, inspector, settings menu, and spatial audio.
- **Asset Pipeline**: Automated manifest generation and GLTF model compression (`@gltf-transform/cli`).

## Scripts

```bash
pnpm dev       # Generate asset manifest and start Vite dev server
pnpm build     # Typecheck, build bundle, compress models, and minify JSON
pnpm preview   # Preview production build
pnpm typecheck # Run tsc --noEmit
```
