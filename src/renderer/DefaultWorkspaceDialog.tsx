// Asks where courses are kept: on first launch, when there's no default yet, and later to open or change it.
import { useState } from 'react';
import { Modal } from './Modal';

type Props = { path: string; chosen: boolean; first: boolean; onUse: (channel: 'workspace:use-default' | 'workspace:pick-default') => Promise<string | null>; onClose: () => void }; // onUse: an error to show, or null
export function DefaultWorkspaceDialog({ path, chosen, first, onUse, onClose }: Props) {
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const use = async (channel: Parameters<Props['onUse']>[0]) => { setBusy(true); setError(''); const e = await onUse(channel); setBusy(false); if (e) setError(e); };
  return <Modal title={first ? 'Where should GradingDesk keep your courses?' : 'Default workspace'} onClose={first ? undefined : onClose}>
    <p>{chosen ? 'Your default workspace is' : 'Class lists, student PDFs and grades are saved as normal files in'}</p><p className="path">{path}</p>
    <p className="hint">If this folder syncs to the cloud, like OneDrive or iCloud, your student files will too.{first && ' You can change this later with Default workspace at the top.'}</p>
    <footer><span className="notice">{error}</span>{!first && <button disabled={busy} onClick={onClose}>Cancel</button>}<button disabled={busy} onClick={() => use('workspace:pick-default')}>Choose another folder…</button><button className="primary" disabled={busy} onClick={() => use('workspace:use-default')}>{chosen ? 'Open it' : 'Use this folder'}</button></footer>
  </Modal>;
}
