// Opens a payslip or P60 file. It checks who is asking (the person it was
// sent to, or payroll), logs the view or download, marks the first time the
// person opens it, and returns a link that expires in 60 seconds. Files are
// never read from storage any other way.
import { corsHeaders, getCaller, json, serviceClient } from "../_shared/common.ts";

const LINK_SECONDS = 60;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders(req) });
  if (req.method !== "POST") return json(req, { error: "Not found." }, 404);

  const admin = serviceClient();
  const caller = await getCaller(req, admin);
  if (!caller) return json(req, { error: "Sign in again." }, 401);

  let body: { kind?: string; id?: string; action?: string };
  try {
    body = await req.json();
  } catch {
    return json(req, { error: "Something went wrong. Try again." }, 400);
  }
  const { kind, id, action } = body;
  const table = kind === "p60" ? "year_end_forms" : kind === "payslip" ? "payslips" : null;
  if (!table || !id || !/^[0-9a-f-]{36}$/i.test(id) || (action !== "view" && action !== "download")) {
    return json(req, { error: "Something went wrong. Try again." }, 400);
  }

  const { data: row } = await admin.from(table)
    .select("*")
    .eq("id", id).maybeSingle();
  const own = !!row && row.employee_id === caller.employeeId && !!row.sent_at && !row.pulled_back_at;
  if (!row || !(own || caller.isPayroll)) return json(req, { error: "That payslip can't be found." }, 404);

  // Logged before the link is made: no log, no link.
  const { error: logError } = await admin.from("audit_log").insert({
    actor_employee_id: caller.employeeId,
    actor_auth_id: caller.authUserId,
    action: `${kind}_${action === "view" ? "viewed" : "downloaded"}`,
    table_name: table,
    record_id: row.id,
    details: { by: own ? "owner" : "payroll" },
  });
  if (logError) {
    console.error("payslip-file audit", logError);
    return json(req, { error: "That file can't be opened just now. Try again in a minute." }, 500);
  }

  // The saved file is named after the month or tax year, not payroll's own file name.
  const name = kind === "p60" ? `P60 ${String(row.tax_year).replace("-", "-20")}.pdf` : `Payslip ${String(row.pay_month).slice(0, 7)}.pdf`;
  const { data: signed, error } = await admin.storage.from("payslips")
    .createSignedUrl(row.file_path, LINK_SECONDS, action === "download" ? { download: name } : undefined);
  if (error || !signed) {
    console.error("payslip-file", error);
    return json(req, { error: "That file can't be opened just now. Try again in a minute." }, 500);
  }

  if (own && !row.first_opened_at) {
    await admin.from(table).update({ first_opened_at: new Date().toISOString() }).eq("id", row.id);
  }
  return json(req, { url: signed.signedUrl });
});
