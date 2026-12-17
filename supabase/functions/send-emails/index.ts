// Sends the queued portal emails (leave requests and decisions) through
// Chromatic's own mail server. The database queues each email in the same
// step as the request or decision; this sends the queue. Any signed-in
// person can start it after an action: it only sends what is queued, and
// what fails stays queued for the next run (up to 5 tries).
//
// Needs these secrets: SMTP_HOST, SMTP_USER, SMTP_PASS, EMAIL_FROM
// (e.g. "Chromatic Portal <portal@chromaticmaterials.com>"), and optionally
// SMTP_PORT (default 465, encrypted from the start; Supabase blocks 25 and 587).
import nodemailer from "npm:nodemailer@6.9.16";
import { corsHeaders, getCaller, json, PORTAL_URL, serviceClient } from "../_shared/common.ts";

type Queued = { id: string; to_email: string; to_name: string | null; subject: string; body: string; link_path: string };

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function html(body: string, link: string): string {
  const paras = escapeHtml(body).split(/\n{2,}/).map((p) => `<p style="margin:0 0 14px">${p.replace(/\n/g, "<br>")}</p>`).join("");
  return `<!doctype html><html><body style="margin:0;background:#F4F5F7;padding:24px;font-family:Arial,Helvetica,sans-serif;color:#15171C;font-size:15px;line-height:1.5">
<div style="max-width:520px;margin:0 auto;background:#fff;border:1px solid #E3E6EB;border-radius:12px;padding:28px">
<p style="margin:0 0 20px;font-weight:700;letter-spacing:.04em">CHROMATIC <span style="font-weight:400;color:#5B6270">Portal</span></p>
${paras}
<p style="margin:22px 0 0"><a href="${escapeHtml(link)}" style="display:inline-block;background:#2346C8;color:#fff;text-decoration:none;font-weight:700;padding:12px 20px;border-radius:9px">Open the portal</a></p>
</div></body></html>`;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders(req) });
  if (req.method !== "POST") return json(req, { error: "Not found." }, 404);

  const admin = serviceClient();
  const caller = await getCaller(req, admin);
  if (!caller) return json(req, { error: "Sign in again." }, 401);

  const host = Deno.env.get("SMTP_HOST");
  const user = Deno.env.get("SMTP_USER");
  const pass = Deno.env.get("SMTP_PASS");
  const from = Deno.env.get("EMAIL_FROM");
  // No mail server set up yet: leave everything queued.
  if (!host || !user || !pass || !from) return json(req, { sent: 0, ready: false });

  const port = Number(Deno.env.get("SMTP_PORT") ?? "465");
  const transport = nodemailer.createTransport({ host, port, secure: port === 465, auth: { user, pass } });

  const { data, error } = await admin.rpc("claim_emails", { p_limit: 20 });
  if (error) return json(req, { error: "Couldn't read the email queue." }, 500);

  let sent = 0;
  let failed = 0;
  for (const m of (data as Queued[]) ?? []) {
    const link = PORTAL_URL + m.link_path;
    try {
      await transport.sendMail({
        from,
        to: m.to_name ? { name: m.to_name, address: m.to_email } : m.to_email,
        subject: m.subject,
        text: `${m.body}\n\n${link}\n`,
        html: html(m.body, link),
      });
      await admin.rpc("finish_email", { p_id: m.id, p_error: null });
      sent++;
    } catch (e) {
      await admin.rpc("finish_email", { p_id: m.id, p_error: String((e as Error)?.message ?? e) });
      failed++;
    }
  }
  transport.close();
  return json(req, { sent, failed, ready: true });
});
