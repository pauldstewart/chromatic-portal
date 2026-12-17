// Shared by the portal's server functions. The service key stays here,
// server-side; the browser never sees it.
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2.49.4";

export const ALLOWED_ORIGINS = [
  "https://portal.chromaticmaterials.com",
  "https://chromatic-portal.pages.dev",
  "http://localhost:5173",
];

// Where email links point. Change to https://portal.chromaticmaterials.com
// once that address works (with Supabase Auth's site URL).
export const PORTAL_URL = "https://chromatic-portal.pages.dev";

export function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get("Origin") ?? "";
  const allowed = ALLOWED_ORIGINS.includes(origin) || /^https:\/\/[a-z0-9-]+\.chromatic-portal\.pages\.dev$/.test(origin);
  return {
    "Access-Control-Allow-Origin": allowed ? origin : ALLOWED_ORIGINS[0],
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}

export function json(req: Request, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(req), "Content-Type": "application/json" },
  });
}

export function serviceClient(): SupabaseClient {
  return createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export type Caller = {
  authUserId: string;
  employeeId: string;
  isAdmin: boolean;
  isManager: boolean;
  isPayroll: boolean;
};

// Works out who is calling from their sign-in token, never from anything
// else the browser sends.
export async function getCaller(req: Request, admin: SupabaseClient): Promise<Caller | null> {
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) return null;
  const { data, error } = await admin.auth.getUser(token);
  if (error || !data.user) return null;
  const { data: emp } = await admin
    .from("employees")
    .select("id, is_admin, is_manager, is_payroll")
    .eq("auth_user_id", data.user.id)
    .is("archived_at", null)
    .maybeSingle();
  if (!emp) return null;
  return {
    authUserId: data.user.id,
    employeeId: emp.id,
    isAdmin: emp.is_admin,
    isManager: emp.is_manager,
    isPayroll: emp.is_payroll,
  };
}

export async function audit(
  admin: SupabaseClient,
  caller: Caller | null,
  action: string,
  table: string | null,
  recordId: string | null,
  details: Record<string, unknown> = {},
) {
  await admin.from("audit_log").insert({
    actor_employee_id: caller?.employeeId ?? null,
    actor_auth_id: caller?.authUserId ?? null,
    action,
    table_name: table,
    record_id: recordId,
    details,
  });
}
