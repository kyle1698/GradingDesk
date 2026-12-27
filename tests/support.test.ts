import { describe, it, expect } from 'vitest';
import { isLocked, lockedMessage } from '../src/core/support';

describe('files in use', () => {
  it('names the file that is in the way, on Windows and Mac paths', () => {
    const e = { code: 'EPERM', path: 'C:\\w\\Math\\gradebook.csv.tmp-12', dest: 'C:\\w\\Math\\gradebook.csv' }; expect(isLocked(e)).toBe(true); expect(lockedMessage(e)).toMatch(/can't change gradebook\.csv\. .*Excel.*\(EPERM\)/);
    expect(lockedMessage({ code: 'EACCES', path: '/w/Math/key.json.tmp-7' })).toMatch(/can't change key\.json\./); expect(isLocked({ code: 'ENOENT' })).toBe(false); expect(isLocked(new Error('x'))).toBe(false);
  });
});
