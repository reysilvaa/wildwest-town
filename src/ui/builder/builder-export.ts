import type * as THREE from "three";

interface ExportedLayoutEntry {
  asset: string;
  pos: [number, number, number];
  rot: [number, number, number, number];
  scale?: [number, number, number];
}

/**
 * Collects visible town & placed builder objects into a downloadable JSON town layout.
 */
export function exportTownLayout(
  scene: THREE.Scene,
  placed: ReadonlyArray<{ data: { kind: string }; mesh: THREE.Object3D }>
): number {
  const entries: ExportedLayoutEntry[] = [];
  const townRoot = scene.getObjectByName("ModularTown");
  const collect = (obj: THREE.Object3D, assetKey: string) => {
    if (!obj.visible) return;
    const q = obj.quaternion;
    const s = obj.scale;
    const item: ExportedLayoutEntry = {
      asset: assetKey,
      pos: [+obj.position.x.toFixed(2), +obj.position.y.toFixed(2), +obj.position.z.toFixed(2)],
      rot: [+q.x.toFixed(3), +q.y.toFixed(3), +q.z.toFixed(3), +q.w.toFixed(3)],
    };
    if (Math.abs(s.x - 1) > 0.01 || Math.abs(s.y - 1) > 0.01 || Math.abs(s.z - 1) > 0.01) {
      item.scale = [+s.x.toFixed(3), +s.y.toFixed(3), +s.z.toFixed(3)];
    }
    entries.push(item);
  };
  if (townRoot) {
    for (const ch of townRoot.children) {
      const key = (ch.userData.assetKey as string | undefined) ?? ch.name;
      if (key) collect(ch, key);
    }
  }
  for (const p of placed) collect(p.mesh, p.data.kind);
  const json = JSON.stringify(entries, null, 2);
  void navigator.clipboard?.writeText(json).catch(() => {});
  const blob = new Blob([json], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "town_layout_export.json";
  a.click();
  URL.revokeObjectURL(a.href);
  return entries.length;
}
