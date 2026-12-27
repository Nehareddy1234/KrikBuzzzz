import { useEffect, useRef } from 'react';
import { Button } from './ui';

/** Asks before doing something. The browser's own dialog handles Escape, keeps focus inside and returns it afterwards. */
export function ConfirmDialog({ open, title, text, confirm, onConfirm, onClose }: {
  open: boolean; title: string; text: string; confirm: string; onConfirm: () => void; onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    if (open && !d.open) d.showModal();
    else if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog ref={ref} onClose={() => { if (!ref.current?.open) onClose(); /* a late event must not close a box opened since */ }} onClick={(e) => { if (e.target === ref.current) onClose(); }} aria-labelledby="confirm-title" aria-describedby="confirm-text"
      className="m-auto w-[calc(100%-2rem)] max-w-sm rounded-2xl bg-pitch-800 p-0 text-slate-100 shadow-xl shadow-black/50 backdrop:bg-black/60">
      <div className="p-5">
        <h2 id="confirm-title" className="font-score text-2xl font-bold">{title}</h2>
        <p id="confirm-text" className="mt-1 text-sm text-slate-300">{text}</p>
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="subtle" autoFocus onClick={onClose}>Cancel</Button>
          <Button onClick={onConfirm}>{confirm}</Button>
        </div>
      </div>
    </dialog>
  );
}
