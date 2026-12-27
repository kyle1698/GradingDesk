// A window on top of the app. Without onClose it can't be dismissed, only answered.
import { useEffect, useRef, type ReactNode } from 'react';
export function Modal({ title, onClose, children }: { title: string; onClose?: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (!ref.current!.open) ref.current!.showModal(); }, []);
  return <dialog className="modal" ref={ref} onCancel={e => { e.preventDefault(); onClose?.(); }} onKeyDown={e => { if (e.key === 'Escape' && !onClose) e.preventDefault(); }}><h3>{title}</h3>{children}</dialog>;
}
