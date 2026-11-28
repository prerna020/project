import { useEffect, useRef, useState, type FormEvent } from "react";
import { Icon } from "./Icons";

interface Props {
  title: string;
  label: string;
  action: string;
  placeholder: string;
  maxLength: number;
  onClose: () => void;
  onSubmit: (value: string) => Promise<void>;
}

export default function NameDialog({ title, label, action, placeholder, maxLength, onClose, onSubmit }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [value, setValue] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const modal = dialog.current;
    modal?.showModal();
    return () => modal?.close();
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!value.trim() || busy) return;
    setBusy(true);
    setError("");
    try {
      await onSubmit(value.trim());
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "That action failed. Try again.");
      setBusy(false);
    }
  }

  return <dialog ref={dialog} className="join-dialog" aria-labelledby="dialog-title" onCancel={(event) => {
    event.preventDefault();
    if (!busy) onClose();
  }}>
    <button className="icon-button dialog-close" aria-label="Close" disabled={busy} onClick={onClose}><Icon name="close" /></button>
    <h2 id="dialog-title">{title}</h2>
    <form onSubmit={submit}>
      <label>{label}
        <input autoFocus required maxLength={maxLength} value={value} onChange={(event) => setValue(event.target.value)} placeholder={placeholder} />
      </label>
      {error && <p className="lobby-error" role="alert">{error}</p>}
      <button className="primary-button" disabled={!value.trim() || busy}>{busy ? "Please wait…" : action}</button>
    </form>
  </dialog>;
}
