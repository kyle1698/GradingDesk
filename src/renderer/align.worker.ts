// Runs page matching off the UI thread. The key page is sent once per worker, then referred to by id.
import { prepareKey, fitPage, type Gray, type PreparedKey } from '../core/align';
const keys = new Map<string, PreparedKey>();
self.onmessage = (e: MessageEvent<{ keyId: string; key?: Gray; page: Gray }>) => {
  try {
    const { keyId, key, page } = e.data;
    if (key) keys.set(keyId, prepareKey(key));
    const prepared = keys.get(keyId); if (!prepared) throw new Error(`Key page ${keyId} was never sent.`);
    self.postMessage({ fit: fitPage(prepared, page) });
  } catch (err: any) { self.postMessage({ error: String(err?.message ?? err) }); }
};
