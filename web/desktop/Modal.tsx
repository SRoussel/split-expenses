// The page's dialogs: a modal <dialog> with a title and a close button, and the
// busy / error state of saving from one.

import { useEffect, useId, useRef, useState, type ReactNode } from "react";

/** A modal dialog, open while it's on the page. Closing it (×, Escape) calls `onClose`. */
export default function Modal({
  title,
  wide = false,
  focus,
  onClose,
  children,
}: {
  title: ReactNode;
  wide?: boolean;
  /** What to focus when it opens (a selector inside it), instead of the first thing: the close button. */
  focus?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const d = ref.current;
    d?.showModal();
    if (focus) d?.querySelector<HTMLElement>(focus)?.focus();
    return () => d?.close();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <dialog ref={ref} className={`export${wide ? " wide" : ""}`} onClose={onClose} aria-labelledby={id}>
      <div className="export-head">
        <h2 id={id}>{title}</h2>
        <button className="link dismiss" aria-label="Close" onClick={onClose}>
          ×
        </button>
      </div>
      {children}
    </dialog>
  );
}

/**
 * Saving from a dialog: `attempt(work, then)` shows it's busy, runs `work`, and calls `then`
 * (usually closing) when it worked, or shows why it didn't.
 */
export function useSave() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function attempt(work: () => Promise<unknown>, then?: () => void) {
    setBusy(true);
    setError(null);
    try {
      await work();
      setBusy(false);
      then?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save.");
      setBusy(false);
    }
  }
  return { busy, error, setError, attempt };
}
