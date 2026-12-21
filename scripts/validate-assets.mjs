import fs from "node:fs";
import path from "node:path";

const MODELS_DIR = path.resolve("public/models");
const MAX_GLB_MB = 30;

const REQUIRED_BONES = {
  "animal/horse.glb": ["Pelvis_30", "Spine_18", "Chest_14", "Head_3", "Saddle_17"],
  "npc/base_skeleton.glb": ["Hips_01", "Spine_02", "LeftHand_017", "RightHand_043"],
};

function readGlbJson(filePath) {
  const buf = fs.readFileSync(filePath);
  const len = buf.readUInt32LE(12);
  return JSON.parse(buf.subarray(20, 20 + len).toString("utf8"));
}

let errors = 0;
let checked = 0;

function walk(dir) {
  for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, d.name);
    if (d.isDirectory()) walk(full);
    else if (d.name.toLowerCase().endsWith(".glb")) {
      checked++;
      const mb = fs.statSync(full).size / 1e6;
      const rel = path.relative(MODELS_DIR, full).replace(/\\/g, "/");
      if (mb > MAX_GLB_MB) {
        console.warn(`[validate] LARGE GLB (${mb.toFixed(1)} MB > ${MAX_GLB_MB} MB): ${rel}`);
      }
      const req = REQUIRED_BONES[rel];
      if (req) {
        const json = readGlbJson(full);
        const nodeNames = new Set((json.nodes || []).map((n) => n.name));
        for (const b of req) {
          if (!nodeNames.has(b)) {
            console.error(`[validate] MISSING BONE '${b}' in ${rel}`);
            errors++;
          }
        }
      }
    }
  }
}

walk(MODELS_DIR);
if (errors > 0) {
  console.error(`[validate] FAILED with ${errors} error(s) across ${checked} GLB files.`);
  process.exit(1);
}
console.log(`[validate] OK — ${checked} GLB files verified against rig contract.`);
