// Documents: labels, certificate dates and who is asked to read and confirm.
import { addDays, type ISODate } from "./dates";

export type DocType = "policy" | "handbook" | "training" | "contract" | "certificate" | "fit_note" | "other";
export type Doc = {
  id: string;
  scope: "company" | "personal";
  doc_type: DocType;
  title: string;
  file_path: string;
  owner_employee_id: string | null;
  visible_to: "everyone" | "managers";
  expires_on: string | null;
  needs_confirming: boolean;
  confirm_by: string | null;
  uploaded_by: string | null;
  created_at: string;
  archived_at: string | null;
};

export const DOC_TYPE_LABEL: Record<DocType, string> = {
  policy: "Policy", handbook: "Handbook", training: "Training", contract: "Contract",
  certificate: "Certificate", fit_note: "Fit note", other: "Other",
};
export const COMPANY_TYPES: DocType[] = ["handbook", "policy", "training", "other"];
/** What staff may file for themselves (the database allows only these). */
export const OWN_TYPES: DocType[] = ["certificate", "fit_note", "other"];
export const PERSONAL_TYPES: DocType[] = ["contract", "certificate", "fit_note", "other"];

/** A certificate shows a warning on Home this many days before it runs out. */
export const CERT_WARN_DAYS = 60;

export const ACCEPT = ".pdf,.jpg,.jpeg,.png,.heic,.docx,application/pdf,image/jpeg,image/png,image/heic,application/vnd.openxmlformats-officedocument.wordprocessingml.document";
export const MAX_BYTES = 25 * 1024 * 1024;
const TYPES: Record<string, string> = {
  pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", heic: "image/heic",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
};
/** The file's kind from its name, or null if the portal doesn't take it. */
export function fileKind(name: string): { ext: string; type: string } | null {
  const ext = (name.match(/\.([A-Za-z0-9]+)$/)?.[1] ?? "").toLowerCase();
  const type = TYPES[ext];
  return type ? { ext: ext === "jpeg" ? "jpg" : ext, type } : null;
}

const monthYear = new Intl.DateTimeFormat("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });
const dayMonthYear = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
export const showMonthYear = (d: ISODate) => monthYear.format(new Date(`${d}T00:00:00Z`));
export const showDate = (d: ISODate) => dayMonthYear.format(new Date(`${d}T00:00:00Z`));

/** How a certificate's date reads, and whether it needs attention. */
export function expiryState(expiresOn: string | null, today: ISODate): { text: string; level: "ok" | "soon" | "gone" } | null {
  if (!expiresOn) return null;
  if (expiresOn < today) return { text: `Ran out ${showDate(expiresOn)}`, level: "gone" };
  if (expiresOn <= addDays(today, CERT_WARN_DAYS)) return { text: `Runs out ${showDate(expiresOn)}`, level: "soon" };
  return { text: `Runs out ${showMonthYear(expiresOn)}`, level: "ok" };
}

export type Reader = { id: string; first_name: string; last_name: string; is_manager: boolean;
  start_date: string | null; end_date: string | null; archived_at: string | null };

/** Who is asked to read a company document: everyone working here today who can see it. */
export function expectedReaders<T extends Reader>(doc: Pick<Doc, "visible_to">, people: T[], today: ISODate): T[] {
  return people.filter((p) => !p.archived_at
    && (!p.start_date || p.start_date <= today)
    && (!p.end_date || p.end_date >= today)
    && (doc.visible_to === "everyone" || p.is_manager));
}

/** A safe file name for a download: the title plus the file's own extension. */
export function downloadName(title: string, filePath: string): string {
  const ext = filePath.match(/\.([a-z0-9]+)$/i)?.[1] ?? "pdf";
  const clean = title.replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80) || "Document";
  return `${clean}.${ext}`;
}
