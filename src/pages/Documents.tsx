import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "../lib/supabase";
import { useSession } from "../lib/session";
import { formatShort, todayISO } from "../lib/dates";
import {
  DOC_TYPE_LABEL, expectedReaders, expiryState,
  type Doc, type Reader,
} from "../lib/documents";
import { openDocument } from "../lib/documentFile";
import { UploadDocument } from "../components/UploadDocument";

type Person = Reader;
type Confirmation = { document_id: string; employee_id: string; confirmed_at: string };

const day = (ts: string) => formatShort(new Date(ts).toLocaleDateString("en-CA", { timeZone: "Europe/London" }));
const fullName = (p: { first_name: string; last_name: string }) => `${p.first_name} ${p.last_name}`.trim();

export function Documents() {
  const { me } = useSession();
  const today = todayISO();
  const [docs, setDocs] = useState<Doc[] | null>(null);
  const [confirmations, setConfirmations] = useState<Confirmation[]>([]);
  const [people, setPeople] = useState<Person[]>([]);
  const [opened, setOpened] = useState<Set<string>>(new Set());
  const [uploading, setUploading] = useState(false);
  const [staffPick, setStaffPick] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    if (!me) return;
    const [d, c, p] = await Promise.all([
      supabase.from("documents").select("*").is("archived_at", null).order("created_at", { ascending: false }),
      supabase.from("document_confirmations").select("document_id, employee_id, confirmed_at"),
      supabase.from("employees").select("id, first_name, last_name, is_manager, start_date, end_date, archived_at").order("first_name"),
    ]);
    setDocs((d.data as Doc[]) ?? []);
    setConfirmations((c.data as Confirmation[]) ?? []);
    setPeople((p.data as Person[]) ?? []);
  }, [me]);
  useEffect(() => void load(), [load]);

  const company = useMemo(() => (docs ?? []).filter((d) => d.scope === "company"), [docs]);
  const mine = useMemo(() => (docs ?? []).filter((d) => d.scope === "personal" && d.owner_employee_id === me?.id), [docs, me]);
  const staffDocs = useMemo(() => (docs ?? []).filter((d) => d.scope === "personal" && d.owner_employee_id === staffPick), [docs, staffPick]);
  const toConfirm = company.filter((d) => d.needs_confirming);
  const myConfirm = (docId: string) => confirmations.find((c) => c.document_id === docId && c.employee_id === me?.id);
  const nameOf = (id: string | null) => fullName(people.find((p) => p.id === id) ?? { first_name: "Someone", last_name: "" });

  async function open(doc: Doc, action: "view" | "download") {
    setError("");
    const problem = await openDocument(doc, action);
    if (problem) setError(problem);
    else if (action === "view") setOpened((s) => new Set(s).add(doc.id));
  }

  async function confirm(doc: Doc) {
    if (!me) return;
    setError("");
    const { error: e } = await supabase.from("document_confirmations").insert({ document_id: doc.id, employee_id: me.id });
    if (e && !/duplicate/i.test(e.message)) { setError("That didn't save. Try again."); return; }
    await load();
  }

  async function remove(doc: Doc) {
    if (!window.confirm(`Remove "${doc.title}"? People won't see it any more. It stays on record.`)) return;
    setError("");
    const { error: e } = await supabase.from("documents").update({ archived_at: new Date().toISOString() }).eq("id", doc.id);
    if (e) { setError("That didn't work. Try again."); return; }
    setNotice(`"${doc.title}" removed.`);
    await load();
  }

  if (!me) return null;
  return (
    <main className="page">
      <div className="page-head">
        <h1>Documents</h1>
        {!uploading && (
          <button type="button" className="btn primary" onClick={() => { setUploading(true); setNotice(""); }}>
            <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 16V4M7 9l5-5 5 5M5 20h14" /></svg>
            Upload a document
          </button>
        )}
      </div>
      {error && <p className="note bad" role="alert">{error}</p>}
      {notice && <p className="note ok" role="status">{notice}</p>}

      {uploading && (
        <UploadDocument
          me={me}
          people={people.filter((p) => !p.archived_at)}
          onCancel={() => setUploading(false)}
          onDone={(title) => { setUploading(false); setNotice(`"${title}" added.`); void load(); }}
        />
      )}

      <section className="card" aria-labelledby="company-title">
        <div className="card-head">
          <h2 id="company-title">Company documents</h2>
          <span className="small muted">Handbook, policies and training</span>
        </div>
        {docs === null ? <p className="muted">Loading…</p> : company.length === 0 ? (
          <p className="muted">No company documents yet.</p>
        ) : (
          <div className="table-box">
            <table className="t">
              <thead><tr>
                <th scope="col">Document</th><th scope="col" className="hide-sm">Type</th>
                <th scope="col" className="hide-sm">Added</th><th scope="col">For you</th>
              </tr></thead>
              <tbody>
                {company.map((d) => {
                  const c = myConfirm(d.id);
                  const late = d.confirm_by && d.confirm_by < today;
                  return (
                    <tr key={d.id}>
                      <th scope="row">
                        <button type="button" className="row-pick btn link" style={{ padding: 0, textAlign: "left" }} onClick={() => void open(d, "view")}>{d.title}</button>
                        {d.visible_to === "managers" && <span className="small muted" style={{ fontWeight: 500 }}> · Managers only</span>}
                        <span className="show-sm small muted" style={{ fontWeight: 400 }}>{DOC_TYPE_LABEL[d.doc_type]} · added {day(d.created_at)}</span>
                      </th>
                      <td className="hide-sm">{DOC_TYPE_LABEL[d.doc_type]}</td>
                      <td className="hide-sm">{day(d.created_at)}</td>
                      <td>
                        <div className="decide">
                          {!d.needs_confirming ? (
                            <button type="button" className="btn link" onClick={() => void open(d, "download")}>Download</button>
                          ) : c ? (
                            <span className="status-approved">Confirmed {day(c.confirmed_at)}</span>
                          ) : opened.has(d.id) ? (
                            <button type="button" className="btn primary" onClick={() => void confirm(d)}>I've read it</button>
                          ) : (
                            <button type="button" className="btn dark" onClick={() => void open(d, "view")}>Read and confirm</button>
                          )}
                          {d.needs_confirming && !c && d.confirm_by && (
                            <span className="small" style={{ color: late ? "var(--red)" : "var(--amber)", fontWeight: 600 }}>
                              {late ? "Was due" : "Due"} {formatShort(d.confirm_by)}
                            </span>
                          )}
                          {me.is_manager && (
                            <button type="button" className="btn link" style={{ color: "var(--red)" }} onClick={() => void remove(d)}>Remove</button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <div className="row">
        <section className="card wide" aria-labelledby="mine-title">
          <div className="card-head">
            <h2 id="mine-title">My documents</h2>
            <span className="small muted">Only you and managers can see these</span>
          </div>
          {docs !== null && mine.length === 0 ? (
            <p className="muted">Nothing here yet. Upload a certificate, a fit note or anything else for your file.</p>
          ) : (
            <DocCards docs={mine} today={today} onOpen={open} />
          )}
        </section>

        {me.is_manager && toConfirm.map((d) => {
          const readers = expectedReaders(d, people, today);
          const done = readers.filter((p) => confirmations.some((c) => c.document_id === d.id && c.employee_id === p.id));
          return (
            <section className="card narrow" key={d.id} aria-label={`Who has read ${d.title}`}>
              <h2>Who's read {d.title}</h2>
              <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
                <strong className="big-number" style={{ fontSize: 32 }}>{done.length}</strong>
                <span style={{ fontSize: 14, color: "var(--ink-2)" }}>of {readers.length} confirmed</span>
              </div>
              <div className="list">
                {readers.map((p) => {
                  const c = confirmations.find((x) => x.document_id === d.id && x.employee_id === p.id);
                  return (
                    <div className="list-row" key={p.id}>
                      <span>{fullName(p)}</span>
                      {c ? <span className="status-approved">Confirmed {day(c.confirmed_at)}</span>
                        : <span style={{ color: "var(--amber)", fontWeight: 600 }}>Not yet</span>}
                    </div>
                  );
                })}
              </div>
              {done.length < readers.length && <p className="small muted">Anyone who hasn't sees it on their Home page until they confirm.</p>}
            </section>
          );
        })}
      </div>

      {me.is_manager && (
        <section className="card" aria-labelledby="staff-title">
          <div className="card-head">
            <h2 id="staff-title">Staff documents</h2>
            <label className="field" style={{ flex: "0 1 260px" }}>
              <span className="sr-only">Whose documents</span>
              <select value={staffPick} onChange={(e) => setStaffPick(e.target.value)}>
                <option value="">Pick a person</option>
                {people.filter((p) => !p.archived_at && p.id !== me.id).map((p) => <option key={p.id} value={p.id}>{fullName(p)}</option>)}
              </select>
            </label>
          </div>
          {staffPick && (staffDocs.length === 0
            ? <p className="muted">No documents for {nameOf(staffPick)} yet.</p>
            : <DocCards docs={staffDocs} today={today} onOpen={open} onRemove={remove} />)}
        </section>
      )}
    </main>
  );
}

function DocCards({ docs, today, onOpen, onRemove }: {
  docs: Doc[]; today: string;
  onOpen: (d: Doc, action: "view" | "download") => void;
  onRemove?: (d: Doc) => void;
}) {
  return (
    <div className="doc-cards">
      {docs.map((d) => {
        const ex = expiryState(d.expires_on, today);
        return (
          <div key={d.id} className={`doc-card${ex && ex.level !== "ok" ? " warn" : ""}`}>
            <span className="doc-type">{DOC_TYPE_LABEL[d.doc_type]}</span>
            <strong>{d.title}</strong>
            <span className="small">
              {ex ? ex.text : `Added ${day(d.created_at)}`}
              {d.doc_type === "fit_note" ? " · managers and you only" : ""}
            </span>
            <span className="decide">
              <button type="button" className="btn link" style={{ paddingLeft: 0 }} onClick={() => onOpen(d, "view")}>Open</button>
              <button type="button" className="btn link" onClick={() => onOpen(d, "download")}>Download</button>
              {onRemove && <button type="button" className="btn link" style={{ color: "var(--red)" }} onClick={() => onRemove(d)}>Remove</button>}
            </span>
          </div>
        );
      })}
    </div>
  );
}
