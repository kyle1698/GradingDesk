// Wording for the two things a user may need help with: a file that can't be changed, and reporting a problem.
const ISSUES = 'https://github.com/kyle1698/GradingDesk/issues/new';

export const isLocked = (e: any): boolean => ['EBUSY', 'EPERM', 'EACCES'].includes(e?.code);
// Windows refuses to replace a file that's open elsewhere, which is what happens when the gradebook is open in Excel.
export function lockedMessage(e: any): string {
  const file = String(e.dest ?? e.path ?? 'a file').split(/[/\\]/).pop()!.replace(/\.tmp-\d+$/, '');
  return `GradingDesk can't change ${file}. If it's open in another program, like Excel or a PDF reader, close it there and try again. Otherwise, check that you're allowed to change files in this workspace. (${e.code})`;
}
// Opens in the browser; nothing is sent until the user submits it there.
export function reportUrl(version: string, system: string): string {
  const body = `**What happened?**\n\n\n**What did you expect instead?**\n\n\n---\nThis page is public. Please don't include student names, work or grades, or screenshots that show them.\n\nGradingDesk ${version} on ${system}\n`;
  return `${ISSUES}?${new URLSearchParams({ body })}`;
}
