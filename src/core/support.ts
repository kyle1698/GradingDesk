// Recognizes and explains a file that can't be changed.
export const isLocked = (e: any): boolean => ['EBUSY', 'EPERM', 'EACCES'].includes(e?.code);
// Windows refuses to replace a file that's open elsewhere, which is what happens when the gradebook is open in Excel.
export function lockedMessage(e: any): string {
  const file = String(e.dest ?? e.path ?? 'a file').split(/[/\\]/).pop()!.replace(/\.tmp-\d+$/, '');
  return `GradingDesk can't change ${file}. If it's open in another program, like Excel or a PDF reader, close it there and try again. Otherwise, check that you're allowed to change files in this workspace. (${e.code})`;
}
