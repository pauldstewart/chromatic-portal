import { createClient } from "@supabase/supabase-js";
import { SUPABASE_KEY, SUPABASE_URL } from "./config";

// "Keep me signed in" keeps the session in localStorage so it survives the
// browser closing; otherwise it lives in sessionStorage and ends with it.
const KEEP = "portal.keep";

export function setKeepSignedIn(keep: boolean) {
  if (keep) localStorage.setItem(KEEP, "1");
  else localStorage.removeItem(KEEP);
}

const storage = {
  getItem(key: string) {
    return sessionStorage.getItem(key) ?? localStorage.getItem(key);
  },
  setItem(key: string, value: string) {
    if (localStorage.getItem(KEEP) === "1") {
      localStorage.setItem(key, value);
      sessionStorage.removeItem(key);
    } else {
      sessionStorage.setItem(key, value);
      localStorage.removeItem(key);
    }
  },
  removeItem(key: string) {
    localStorage.removeItem(key);
    sessionStorage.removeItem(key);
  },
};

export const supabase = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { storage, persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
});

/** Calls one of the portal's server functions; returns its JSON or throws a plain-language error. */
export async function callFunction<T = unknown>(name: string, body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke(name, { body });
  if (error) {
    let message = "That didn't work. Try again in a minute.";
    try {
      const ctx = (error as { context?: Response }).context;
      const parsed = ctx ? await ctx.json() : null;
      if (parsed?.error) message = parsed.error;
    } catch {
      /* keep the plain message */
    }
    throw new Error(message);
  }
  return data as T;
}

/** Turns a database error into one short sentence for the screen. */
export function plainError(error: { message?: string; code?: string } | null | undefined): string {
  if (!error) return "";
  const m = error.message ?? "";
  if (error.code === "23505") return "That is already used by someone else.";
  if (error.code === "42501" || error.code === "P0001") {
    // Our own database messages are already written for people.
    if (/^[A-Z][^\n]{3,140}[.?]$/.test(m)) return m;
  }
  if (/^[A-Z][^\n]{3,140}[.?]$/.test(m) && !/[_()]/.test(m)) return m;
  return "That didn't work. Try again in a minute.";
}

/** Starts sending any queued emails. Nothing waits for it; what doesn't go now goes next time. */
export function sendQueuedEmails() {
  callFunction("send-emails", {}).catch(() => undefined);
}
