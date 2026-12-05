// Dialogs the ledger opens: the passkey offer after a password sign-in, and deleting everything.

import { useState } from "react";
import { addPasskey, ApiError } from "./api";
import { ErrorText, Modal } from "./ui";

/** Shown once after a password sign-in: one tap to set up Face ID sign-in. */
export function PasskeyOffer({ onClose, onAdded }: { onClose: () => void; onAdded: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function add() {
    setBusy(true);
    setError(null);
    try {
      await addPasskey();
      onAdded();
    } catch (err) {
      if (!(err instanceof ApiError && err.code === "cancelled")) {
        setError(err instanceof Error ? err.message : "Something went wrong.");
      }
      setBusy(false);
    }
  }
  return (
    <Modal title="Sign in with Face ID?" onClose={onClose}>
      <div className="stack">
        <p>
          Add a passkey and next time you can sign in with Face ID or Touch ID, no password needed. It syncs to your
          other Apple devices through iCloud Keychain.
        </p>
        <ErrorText message={error} />
        <div className="actions-row">
          <button onClick={onClose} disabled={busy}>
            Not now
          </button>
          <button className="primary" onClick={() => void add()} disabled={busy}>
            {busy ? "One moment…" : "Add a passkey"}
          </button>
        </div>
        <p className="muted small">You can do this any time in More &gt; Passkeys and sign-in.</p>
      </div>
    </Modal>
  );
}

/** "Delete everything": the user has to type DELETE, and can export a copy first. */
export function ResetDialog({
  entryCount,
  ruleCount,
  onExport,
  onReset,
  onClose,
}: {
  entryCount: number;
  ruleCount: number;
  onExport: () => void;
  onReset: (confirm: string) => Promise<void>;
  onClose: () => void;
}) {
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function reset() {
    setBusy(true);
    setError(null);
    try {
      await onReset(typed.trim());
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
      setBusy(false);
    }
  }

  return (
    <Modal title="Delete everything?" onClose={onClose}>
      <div className="stack">
        <p>
          This permanently deletes all {entryCount} {entryCount === 1 ? "entry" : "entries"} and {ruleCount} recurring{" "}
          {ruleCount === 1 ? "expense" : "expenses"} for both of you, and the balance goes back to zero. Your accounts,
          the household and the default split stay.
        </p>
        <p className="notice">It can't be undone in the app. Export a copy first if you might want it back.</p>
        <button onClick={onExport} disabled={entryCount === 0}>
          Export ledger as CSV first
        </button>
        <label>
          Type DELETE to confirm
          <input
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
          />
        </label>
        <ErrorText message={error} />
        <div className="actions-row">
          <button onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button className="danger" onClick={() => void reset()} disabled={busy || typed.trim() !== "DELETE"}>
            {busy ? "Deleting…" : "Delete everything"}
          </button>
        </div>
      </div>
    </Modal>
  );
}
