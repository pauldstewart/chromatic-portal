// Admin account actions that must keep Supabase Auth in step with the
// employees table: set-up and reset links, archiving, bringing back, and
// changing a signed-in person's email.
import { audit, corsHeaders, getCaller, json, serviceClient } from "../_shared/common.ts";

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const BAN_FOREVER = "876000h";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders(req) });
  if (req.method !== "POST") return json(req, { error: "Not found." }, 404);

  const admin = serviceClient();
  const caller = await getCaller(req, admin);
  if (!caller) return json(req, { error: "Sign in again." }, 401);
  if (!caller.isAdmin) return json(req, { error: "Only admins can do this." }, 403);

  let body: { action?: string; employee_id?: string; email?: string };
  try {
    body = await req.json();
  } catch {
    return json(req, { error: "Something went wrong. Try again." }, 400);
  }
  const { action, employee_id } = body;
  if (!employee_id || !/^[0-9a-f-]{36}$/i.test(employee_id)) return json(req, { error: "Choose a person first." }, 400);

  const { data: emp, error: empErr } = await admin.from("employees").select("*").eq("id", employee_id).maybeSingle();
  if (empErr || !emp) return json(req, { error: "That person can't be found." }, 404);

  try {
    switch (action) {
      case "send_link": {
        if (emp.archived_at) return json(req, { error: "Bring them back before sending a link." }, 400);
        if (!emp.email) return json(req, { error: "Add their email address first." }, 400);
        const meta = { first_name: emp.first_name };

        if (emp.auth_user_id && emp.password_set_at) {
          await admin.auth.admin.updateUserById(emp.auth_user_id, { user_metadata: meta });
          const { error } = await admin.auth.resetPasswordForEmail(emp.email);
          if (error) throw error;
          await audit(admin, caller, "reset_link_sent", "employees", emp.id);
          return json(req, { sent: "reset" });
        }

        const { data, error } = await admin.auth.admin.inviteUserByEmail(emp.email, { data: meta });
        if (error) {
          // Already confirmed but never finished: send a reset link instead.
          if (emp.auth_user_id && /already been registered/i.test(error.message)) {
            const r = await admin.auth.resetPasswordForEmail(emp.email);
            if (r.error) throw r.error;
            await audit(admin, caller, "reset_link_sent", "employees", emp.id);
            return json(req, { sent: "reset" });
          }
          if (/already been registered/i.test(error.message)) {
            return json(req, { error: "That email is already used by another account. Check the address." }, 409);
          }
          throw error;
        }
        if (!emp.auth_user_id) {
          const { error: linkErr } = await admin.from("employees").update({ auth_user_id: data.user.id }).eq("id", emp.id);
          if (linkErr) throw linkErr;
        }
        await audit(admin, caller, "setup_link_sent", "employees", emp.id);
        return json(req, { sent: "setup" });
      }

      case "archive": {
        if (emp.id === caller.employeeId) return json(req, { error: "You can't archive yourself." }, 400);
        if (emp.archived_at) return json(req, { ok: true });
        const { error } = await admin.from("employees").update({ archived_at: new Date().toISOString() }).eq("id", emp.id);
        if (error) {
          if (/admin first/i.test(error.message)) return json(req, { error: "Someone else must be an admin first." }, 400);
          throw error;
        }
        if (emp.auth_user_id) {
          const ban = await admin.auth.admin.updateUserById(emp.auth_user_id, { ban_duration: BAN_FOREVER });
          if (ban.error) throw ban.error;
          const end = await admin.rpc("admin_end_sessions", { p_auth_user: emp.auth_user_id });
          if (end.error) throw end.error;
        }
        await audit(admin, caller, "employee_archived", "employees", emp.id);
        return json(req, { ok: true });
      }

      case "restore": {
        const { error } = await admin.from("employees").update({ archived_at: null }).eq("id", emp.id);
        if (error) throw error;
        if (emp.auth_user_id) {
          const unban = await admin.auth.admin.updateUserById(emp.auth_user_id, { ban_duration: "none" });
          if (unban.error) throw unban.error;
        }
        await audit(admin, caller, "employee_restored", "employees", emp.id);
        return json(req, { ok: true });
      }

      case "change_email": {
        const email = (body.email ?? "").trim();
        if (!EMAIL.test(email)) return json(req, { error: "Enter a full email address." }, 400);
        if (emp.auth_user_id) {
          const { error } = await admin.auth.admin.updateUserById(emp.auth_user_id, { email, email_confirm: true });
          if (error) {
            if (/already been registered|already exists/i.test(error.message)) {
              return json(req, { error: "That email is already used by another account." }, 409);
            }
            throw error;
          }
        }
        const { error } = await admin.from("employees").update({ email }).eq("id", emp.id);
        if (error) {
          if (error.code === "23505") return json(req, { error: "That email is already used by another person." }, 409);
          throw error;
        }
        await audit(admin, caller, "email_changed", "employees", emp.id);
        return json(req, { ok: true });
      }

      default:
        return json(req, { error: "Something went wrong. Try again." }, 400);
    }
  } catch (e) {
    console.error("admin-users", action, e);
    return json(req, { error: "That didn't work. Try again in a minute." }, 500);
  }
});
