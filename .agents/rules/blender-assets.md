---
trigger: model_decision
description: Apply when importing, rigging, sculpting, retargeting, normalizing, or exporting 3D models, modular NPC parts, weapons, horses, or animations in Blender MCP for Rey01.
---

# Rey01 Blender & 3D Asset Rules

## Blender 5.3 MCP Guardrails
- Never call `bpy.ops.wm.read_factory_settings()` (disables BlenderMCP); always use `bpy.ops.wm.read_homefile(use_empty=True)`.
- Wrap `bpy.ops.import_scene.gltf` and `bpy.ops.export_scene.gltf` in `bpy.context.temp_override(window=win, area=area, region=region)` queried **after** `read_homefile`.
- Never call `bpy.context.view_layer.update()` inside per-bone/per-frame retarget loops; compute parent world matrices analytically in Python.
- Visually verify poses and alignments in Blender using `look` before shipping to the browser.

## Master Skeleton & Modular Normalization (`SK_NPC_Base`)
- Canonical rig: `public/models/npc/base_skeleton.glb` (`SK_NPC_Base`, 79 bones, 80 nodes). All NPC characters, modular parts, and NPC animations MUST use `SK_NPC_Base` with identical bone names.
- Normalize pivot, scale (`1,1,1`), and orientation (`0,0,0`) **inside Blender** rather than hardcoding magic offsets in TypeScript.
- Follow exact cut thresholds, wrist overlap (`+3.5 cm` into `|X| = 0.727`), 360° neck sculpting (`z < 1.560` to protect mouth/chin, 4 extruded rings to `Z = 1.455` front / `1.515` back, 10-pass smooth), and `RightHandProp` weapon socket alignment in `public/models/npc/RIG_STANDARD.md`.

## Clean GLB Export Standards
- **NPC/Horse Animations**: Export bone-only (`use_selection=True` on armature, `export_skins=False`, `export_animations=True`, `export_animation_mode='ACTIVE_ACTIONS'`). Verify `meshes=0, skins=0, animations=1`.
- **Horse Rig**: `public/models/animal/horse.glb` uses the clean 56-bone Mesh2Motion skeleton (`root`, `hips`, `spine_1..6`, `head`, `tail_1..4`, `front_humerus_l/r`, `back_leg_upper_l/r`) with 14 native animations embedded — do not re-enable legacy 675-bone procedural gallop overrides.
