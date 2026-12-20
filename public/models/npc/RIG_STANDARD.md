# Rey01 Modular Character & Asset Rig Standard (`SK_NPC_Base`)

Canonical reference for onboarding any new NPC character, modular clothing/head/hand slot, weapon prop, or animation into `Rey01`.

## 1. Master Skeleton
- **File**: `public/models/npc/base_skeleton.glb`
- **Root Armature Name**: `SK_NPC_Base` (`79` bones, `80` glTF nodes, T-pose, Z-up in Blender / Y-up in glTF, character faces `-Y` in Blender / `+Z` in Three.js).
- **Scale & Origin**: `scale = (1, 1, 1)`, feet planted at `Z = 0.0`, `Hips_01` at `(0.0, 0.003, 0.940)`.

## 2. Canonical Alignment Coordinates (Blender World Space, Z-up)
| Landmark / Bone | Exact Position `(X, Y, Z)` | Alignment Rule |
|---|---|---|
| `Hips_01` | `(0.000, 0.003, 0.940)` | Root pelvis height for all animations |
| `Neck_05` | `(0.000, ~0.00, 1.509)` | Neck pivot |
| `LeftEye_09` / `RightEye_010` | Pupils centered on eye bones | Shift head mesh Z until pupils sit dead-center on eye bones |
| `LeftHand_017` | `(+0.692, -0.034, 1.436)` | Left wrist & finger bones must sit inside mesh hand |
| `RightHand_043` | `(-0.692, -0.034, 1.436)` | Right wrist & finger bones must sit inside mesh hand |

## 3. Modular Slot Seam Overlap Rules (Zero-Gap Standard)
All modular slots live under `public/models/npc/` and MUST be skinned to `SK_NPC_Base`:
- **`heads/head_XXX.glb`**:
  - Eyes aligned to `LeftEye_09` / `RightEye_010`.
  - Full 360° neck rim extends smoothly down to **`Z = 1.455` (front)** and **`Z = 1.515` (back)** with slight trapezius/clavicle flare (`smooth = True`, 10 pass Laplacian smooth) so any shirt/suit collar covers the seam cleanly.
- **`hands/hands_XXX.glb`**:
  - Pure hands starting at wrist (`|X| >= 0.672`), finger meshes aligned directly inside `SK_NPC_Base` finger bones (`LeftHand*` / `RightHand*`).
- **`tops/shirt_XXX.glb` & `outfits/suit_XXX.glb`**:
  - Long or rolled sleeves extend **`+3.5 cm` past the wrist bone (`|X| = 0.727`)** so they overlap cleanly with any `hands_XXX.glb`.
  - Open-collar tops include the V-neck chest skin patch.
- **`bottoms/pants_XXX.glb`** & **`footwear/boots_XXX.glb`**:
  - Pair tucked/calf-length pants (`pants_001`) with tall boots (`boots_001`), or full-length trousers with low shoes (`boots_003`).

## 4. Weapon & Prop Socket Standard (`RightHandProp`)
- **Runtime Socket**: `RightHandProp` parented to `RightHand_043` at `(0, 0.08, 0)` with `rotation = (0, 0, 0)` and `scale = (1, 1, 1)`.
- **Weapon GLB Normalization** (e.g. `public/models/props/colt_peacemaker.glb`):
  - Bake origin `(0, 0, 0)` at the **handgrip center**.
  - Bake realistic world scale (e.g. ~`0.28m` length for revolver) and `Apply All Transforms` (`scale = 1, rot = 0`).
  - Barrel points along glTF `+Y` (Blender `+Z`), hammer/top points up out of thumb side, grip points down into curled fingers.

## 5. Animation GLB Export Rules (Bone-Only)
- Export **armature only** (`use_selection=True`, `export_skins=False`, `export_animations=True`, `export_animation_mode='ACTIVE_ACTIONS'`).
- Verified clean target: `meshes=0, skins=0, nodes=80, animations=1`, `SK_NPC_Base` root, `24 fps` seamless loop (`frame_end == frame_start`), `BEZIER` `AUTO_CLAMPED` handles.
- After adding any GLB under `public/models/`, run `pnpm manifest` and `pnpm typecheck`.

## 6. Blender Cutting & Neck Sculpting Procedure
- **Material Separation**: Separate multi-material character meshes by material (`bpy.ops.mesh.separate(type='MATERIAL')`) into `heads/`, `hands/`, `tops/`, `bottoms/`, `footwear/`, and `accessories/`. Remove any stray `Icosphere` helper mesh.
- **Wrist Cut & Overlap** (`wrist_x = abs(LeftHand_017.head.x) ≈ 0.692`):
  - `hands_XXX.glb`: delete forearm vertices where `|X| < wrist_x - 0.02` (`0.672`).
  - `tops/shirt_XXX.glb`: delete hand vertices where `|X| >= wrist_x + 0.035` (`0.727`) so forearms overlap `3.5 cm` into the wrist with zero gap.
  - If a new character's wrist mesh is offset from `LeftHand_017`/`RightHand_043`, linearly blend arm vertices from shoulder (`|X| = 0.22`, `t = 0`) to wrist (`|X| = wrist_x`, `t = 1`) into the canonical bone position.
- **360° Neck Sculpting (for heads ending above `Z = 1.485`)**:
  1. Merge seam doubles in the lower neck zone (`z < 1.565`, `dist = 0.002`) — keep threshold strictly below `1.565` so mouth/chin vertices are never selected.
  2. Select all 360° neck boundary edges (`e.is_boundary` and `z < 1.560`).
  3. Extrude **4 rings** downward, sloping smoothly from **`Z = 1.515` (back)** to **`Z = 1.455` (front)** with gentle outward flare (`+10% X`, `+6% Y`).
  4. Set `face.smooth = True` on all extruded faces, run **10 passes of `bmesh.ops.smooth_vert(factor=0.5)`** on X/Y, and call `bm.normal_update()` before exporting.

