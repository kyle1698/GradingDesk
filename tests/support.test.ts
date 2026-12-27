import { describe, it, expect } from 'vitest';
import { isLocked, lockedMessage, reportUrl } from '../src/core/support';

describe('support', () => {
  it('names the file that is in the way, on Windows and Mac paths', () => {
    const e = { code: 'EPERM', path: 'C:\\w\\Math\\gradebook.csv.tmp-12', dest: 'C:\\w\\Math\\gradebook.csv' }; expect(isLocked(e)).toBe(true); expect(lockedMessage(e)).toMatch(/can't change gradebook\.csv\. .*Excel.*\(EPERM\)/);
    expect(lockedMessage({ code: 'EACCES', path: '/w/Math/key.json.tmp-7' })).toMatch(/can't change key\.json\./); expect(isLocked({ code: 'ENOENT' })).toBe(false); expect(isLocked(new Error('x'))).toBe(false);
  });
  it('the report has the version and system, and warns about student data', () => {
    const u = new URL(reportUrl('0.1.0', 'Windows 10.0.26100 & more')); expect(u.host).toBe('github.com'); const body = u.searchParams.get('body')!; expect(body).toMatch(/GradingDesk 0\.1\.0 on Windows 10\.0\.26100 & more/); expect(body).toMatch(/don't include student names/);
  });
});
