const RESERVED = new Set(['CON','PRN','AUX','NUL','COM1','COM2','COM3','COM4','COM5','COM6','COM7','COM8','COM9','LPT1','LPT2','LPT3','LPT4','LPT5','LPT6','LPT7','LPT8','LPT9']);
export function validateName(name: string): string | null {
  if (!name || name.trim() !== name || name.trim() === '') return 'Name must be non-empty and not padded with whitespace.';
  if (/[/\\]/.test(name) || /[<>:"|?*]/.test(name) || name.includes('\0')) return `Name "${name}" contains a path separator or illegal character.`;
  if (name === '.' || name === '..' || name.endsWith('.') || name.endsWith(' ')) return `Name "${name}" is reserved/invalid.`;
  if (name.startsWith('.')) return `Name "${name}" can't start with a dot.`; // hidden, and .trash is ours
  if (RESERVED.has(name.split('.')[0].toUpperCase())) return `Name "${name}" is a reserved name.`;
  return null;
}
