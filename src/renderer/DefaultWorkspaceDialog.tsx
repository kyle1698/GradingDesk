// Asks where courses are kept until the user has chosen (on first launch it has to be answered). After that it's the Settings window.
import { useState } from 'react';
import { Modal } from './Modal';

type Props = { path: string; chosen: boolean; first: boolean; onUse: () => Promise<string | null>; onPick: () => Promise<string | null>; onClose: () => void }; // onUse and onPick: an error to show, or null
export function DefaultWorkspaceDialog({ path, chosen, first, onUse, onPick, onClose }: Props) {
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const run = async (action: () => Promise<string | null>) => { setBusy(true); setError(''); const e = await action(); setBusy(false); if (e) setError(e); };
  const cloud = 'If this folder syncs to the cloud, like OneDrive or iCloud, your student files will too.';
  if (chosen) return <Modal title="Settings" onClose={onClose}>
    <h4>Default workspace</h4>
    <div className="bar-row"><span className="path">{path}</span><button disabled={busy} onClick={() => run(onPick)}>Change…</button></div>
    <p className="hint">The Default workspace button at the top opens this folder. Changing it doesn't move any courses. {cloud}</p>
    <footer><span className="notice">{error}</span><button className="primary" disabled={busy} onClick={onClose}>Done</button></footer>
  </Modal>;
  return <Modal title="Where should GradingDesk keep your courses?" onClose={first ? undefined : onClose}>
    <p>Class lists, student PDFs and grades are saved as normal files in</p><p className="path">{path}</p>
    <p className="hint">{cloud} You can change this later in Settings, in the menu bar.</p>
    <footer><span className="notice">{error}</span>{!first && <button disabled={busy} onClick={onClose}>Cancel</button>}<button disabled={busy} onClick={() => run(onPick)}>Choose another folder…</button><button className="primary" disabled={busy} onClick={() => run(onUse)}>Use this folder</button></footer>
  </Modal>;
}
