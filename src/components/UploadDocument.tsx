import { useMemo, useRef, useState } from "react";
import { supabase } from "../lib/supabase";
import type { Me } from "../lib/session";
import { todayISO } from "../lib/dates";
import {
  ACCEPT, COMPANY_TYPES, DOC_TYPE_LABEL, MAX_BYTES, OWN_TYPES, PERSONAL_TYPES, fileKind,
  type DocType,
} from "../lib/documents";

type Person = { id: string; first_name: string; last_name: string };

/**
 * Adds a document. Staff file their own certificates, fit notes and other
 * papers; managers also add company documents and file papers for anyone.
 * The database refuses anything else, whatever the browser sends.
 */
export function UploadDocument({ me, people, onCancel, onDone }: {
  me: Me; people: Person[]; onCancel: () => void; onDone: (title: string) => void;
}) {
  const today = todayISO();
  // "company", or the id of the person it's for.
  const [whose, setWhose] = useState<string>(me.id);
  const company = whose === "company";
  const types: DocType[] = company ? COMPANY_TYPES : me.is_manager ? PERSONAL_TYPES : OWN_TYPES;
  const [docType, setDocType] = useState<DocType>(types[0]);
  const type = types.includes(docType) ? docType : types[0];
  const [title, setTitle] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [managersOnly, setManagersOnly] = useState(false);
  const [confirmAsk, setConfirmAsk] = useState(false);
  const [confirmBy, setConfirmBy] = useState("");
  const [expiresOn, setExpiresOn] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const others = useMemo(() => people.filter((p) => p.id !== me.id), [people, me.id]);

  function pick(f: File | null) {
    setError("");
    if (!f) return;
    if (!fileKind(f.name)) { setError("That kind of file can't be added. Use a PDF, a photo (JPG, PNG or HEIC) or a Word document."); return; }
    if (f.size > MAX_BYTES) { setError("That file is bigger than 25 MB. Make it smaller and try again."); return; }
    setFile(f);
    if (!title.trim()) setTitle(f.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim().slice(0, 160));
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    const kind = file && fileKind(file.name);
    if (!file || !kind) { setError("Choose the file to add."); return; }
    if (!title.trim()) { setError("Give it a name, so people know what it is."); return; }
    if (company && confirmAsk && confirmBy && confirmBy < today) { setError("The confirm-by date has passed. Pick a later one, or leave it empty."); return; }

    setBusy(true);
    const path = `${company ? "company" : whose}/${crypto.randomUUID()}.${kind.ext}`;
    const up = await supabase.storage.from("documents").upload(path, file, { contentType: kind.type, upsert: false });
    if (up.error) {
      setBusy(false);
      setError("The file didn't upload. Try again.");
      return;
    }
    const row = {
      scope: company ? "company" : "personal",
      doc_type: type,
      title: title.trim(),
      file_path: path,
      owner_employee_id: company ? null : whose,
      // Fit notes are for managers (and the person) only; personal papers are
      // seen by the person and managers whatever this says.
      visible_to: type === "fit_note" || (company && managersOnly) ? "managers" : "everyone",
      expires_on: type === "certificate" && expiresOn ? expiresOn : null,
      needs_confirming: company && confirmAsk,
      confirm_by: company && confirmAsk && confirmBy ? confirmBy : null,
    };
    const ins = await supabase.from("documents").insert(row);
    setBusy(false);
    if (ins.error) {
      await supabase.storage.from("documents").remove([path]);
      setError("It didn't save. Try again.");
      return;
    }
    onDone(row.title);
  }

  return (
    <form className="card" onSubmit={save} aria-labelledby="upload-title">
      <h2 id="upload-title">Upload a document</h2>
      {error && <p className="note bad" role="alert">{error}</p>}
      <div className="fields">
        {me.is_manager && (
          <label className="field">Whose is it
            <select value={whose} onChange={(e) => setWhose(e.target.value)} disabled={busy}>
              <option value="company">Company document</option>
              <option value={me.id}>Mine</option>
              {others.map((p) => <option key={p.id} value={p.id}>{p.first_name} {p.last_name}</option>)}
            </select>
          </label>
        )}
        <label className="field">What kind
          <select value={type} onChange={(e) => setDocType(e.target.value as DocType)} disabled={busy}>
            {types.map((t) => <option key={t} value={t}>{DOC_TYPE_LABEL[t]}</option>)}
          </select>
        </label>
        <label className="field">Name
          <input value={title} maxLength={160} onChange={(e) => setTitle(e.target.value)} placeholder="For example, First aid at work" disabled={busy} />
        </label>
        {type === "certificate" && (
          <label className="field">Runs out on <span className="hint">(if it does)</span>
            <input type="date" value={expiresOn} onChange={(e) => setExpiresOn(e.target.value)} disabled={busy} />
          </label>
        )}
      </div>

      {company && (
        <div className="fields">
          <label className="check" style={{ flex: "1 1 240px" }}>
            <input type="checkbox" checked={managersOnly} onChange={(e) => setManagersOnly(e.target.checked)} disabled={busy} />
            Managers only
          </label>
          <label className="check" style={{ flex: "1 1 240px" }}>
            <input type="checkbox" checked={confirmAsk} onChange={(e) => setConfirmAsk(e.target.checked)} disabled={busy} />
            Ask everyone to read and confirm
          </label>
          {confirmAsk && (
            <label className="field">Confirm by <span className="hint">(optional)</span>
              <input type="date" value={confirmBy} min={today} onChange={(e) => setConfirmBy(e.target.value)} disabled={busy} />
            </label>
          )}
        </div>
      )}
      {type === "fit_note" && <p className="small muted">Fit notes are seen only by managers and the person they're for.</p>}

      <div className="drop">
        {file ? <p><strong>{file.name}</strong></p> : <p className="muted">PDF, photo or Word document, up to 25 MB.</p>}
        <button type="button" className="btn" onClick={() => input.current?.click()} disabled={busy}>{file ? "Choose a different file" : "Choose file"}</button>
        <input ref={input} type="file" accept={ACCEPT} hidden onChange={(e) => { pick(e.target.files?.[0] ?? null); e.target.value = ""; }} />
      </div>

      <div className="card-head" style={{ justifyContent: "flex-end" }}>
        <button type="button" className="btn" onClick={onCancel} disabled={busy}>Cancel</button>
        <button type="submit" className="btn primary" disabled={busy}>{busy ? "Adding…" : "Add document"}</button>
      </div>
    </form>
  );
}
