// Loads the Northern Ireland bank holidays from GOV.UK. New days are added
// as Closed or Open by the usual pattern; days already loaded keep the
// switch an admin set.
import { audit, corsHeaders, getCaller, json, serviceClient } from "../_shared/common.ts";

const SOURCE = "https://www.gov.uk/bank-holidays.json";
// Days the business normally stays open (copied from the 2026 sheet).
const USUALLY_OPEN = /spring bank holiday|battle of the boyne|orangemen|summer bank holiday/i;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders(req) });
  if (req.method !== "POST") return json(req, { error: "Not found." }, 404);

  const admin = serviceClient();
  const caller = await getCaller(req, admin);
  if (!caller?.isAdmin) return json(req, { error: "Only admins can do this." }, 403);

  try {
    const res = await fetch(SOURCE, { headers: { Accept: "application/json" } });
    if (!res.ok) throw new Error(`GOV.UK answered ${res.status}`);
    const all = await res.json();
    const events: { title: string; date: string }[] = all?.["northern-ireland"]?.events ?? [];
    if (!events.length) throw new Error("No Northern Ireland list in the GOV.UK file");

    const { data: existing, error } = await admin.from("public_holidays").select("day");
    if (error) throw error;
    const have = new Set((existing ?? []).map((r) => r.day));
    const thisYear = new Date().getUTCFullYear();
    const fresh = events
      .filter((e) => /^\d{4}-\d{2}-\d{2}$/.test(e.date) && Number(e.date.slice(0, 4)) >= thisYear - 1)
      .filter((e) => !have.has(e.date))
      .map((e) => ({ day: e.date, name: e.title.slice(0, 120), is_closed: !USUALLY_OPEN.test(e.title), source: "gov.uk" }));

    if (fresh.length) {
      const ins = await admin.from("public_holidays").insert(fresh);
      if (ins.error) throw ins.error;
    }
    await audit(admin, caller, "bank_holidays_loaded", "public_holidays", null, { added: fresh.length });
    return json(req, { added: fresh.length, years: [...new Set(events.map((e) => e.date.slice(0, 4)))] });
  } catch (e) {
    console.error("bank-holidays", e);
    return json(req, { error: "GOV.UK couldn't be reached. Try again later." }, 502);
  }
});
