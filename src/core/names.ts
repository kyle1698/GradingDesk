const RESERVED = new Set(['CON','PRN','AUX','NUL','COM1','COM2','COM3','COM4','COM5','COM6','COM7','COM8','COM9','LPT1','LPT2','LPT3','LPT4','LPT5','LPT6','LPT7','LPT8','LPT9']);
export function validateName(name: string): string | null {
  if (!name || name.trim() !== name || name.trim() === '') return 'Name must be non-empty and not padded with whitespace.';
  if (/[/\\]/.test(name) || /[<>:"|?*]/.test(name) || name.includes('\0')) return `Name "${name}" contains a path separator or illegal character.`;
  if (name === '.' || name === '..' || name.endsWith('.') || name.endsWith(' ')) return `Name "${name}" is reserved/invalid.`;
  if (RESERVED.has(name.split('.')[0].toUpperCase())) return `Name "${name}" is a reserved name.`;
  return null;
}
export function assertUniqueCaseInsensitive(names: string[]): string | null {
  const seen = new Set<string>();
  for (const n of names) { const k = n.toLowerCase(); if (seen.has(k)) return `Duplicate name (case-insensitive): ${n}`; seen.add(k); }
  return null;
}
export function stemOf(filename: string): string { return filename.replace(/\.[^.]*$/, ''); }
export function isPdf(filename: string): boolean { return /\.pdf$/i.test(filename); }
