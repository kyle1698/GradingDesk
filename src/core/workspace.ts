// Workspace/trash helpers. Pure, Electron-free. Paths are joined with '/' here;
// main process converts to platform paths before fs calls.
export function trashPath(workspace: string, name: string, isoTimestamp: string): string {
  const safe = isoTimestamp.replace(/[:.]/g, '-');
  return `${workspace.replace(/\/+$/, '')}/.trash/${safe}-${name}`;
}
export function trashEntryName(name: string, isoTimestamp: string): string {
  return `${isoTimestamp.replace(/[:.]/g, '-')}-${name}`;
}
// Recents: most-recent-first, de-duplicated (case-insensitive on Windows-style? keep exact+lower dedupe), max 5, prune missing.
export function updateRecents(recents: string[], next: string, max = 5): string[] {
  return [next, ...recents.filter(r => r.toLowerCase() !== next.toLowerCase())].slice(0, max);
}
export function pruneRecents(recents: string[], exists: (p: string) => boolean): string[] {
  return recents.filter(exists);
}
// Rename targets for a class: manifest + per-assignment folders + gradebook files.
// assignments: names of assignment dirs. Returns relative paths (from course dir) to move, old->new.
export function classRenameTargets(assignments: string[], oldName: string, newName: string): { from: string; to: string }[] {
  const out = [{ from: `manifests/${oldName}.csv`, to: `manifests/${newName}.csv` }];
  for (const a of assignments) {
    out.push({ from: `assignments/${a}/${oldName}`, to: `assignments/${a}/${newName}` });
    out.push({ from: `assignments/${a}/gradebook/${oldName}.csv`, to: `assignments/${a}/gradebook/${newName}.csv` });
  }
  return out;
}
export function findCollisions(targets: { from: string; to: string }[], existing: Set<string>): string[] {
  return targets.filter(t => existing.has(t.to)).map(t => t.to);
}
export function isTrashEntry(name: string): boolean { return name.startsWith('.trash'); }
