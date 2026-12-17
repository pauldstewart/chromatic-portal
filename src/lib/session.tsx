import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { isAuthSessionMissingError, type Session } from "@supabase/supabase-js";
import { supabase } from "./supabase";

export type Me = {
  id: string;
  first_name: string;
  last_name: string;
  email: string | null;
  days_per_week: number;
  start_date: string | null;
  end_date: string | null;
  is_manager: boolean;
  is_payroll: boolean;
  is_admin: boolean;
};

type SessionState = {
  loading: boolean;
  session: Session | null;
  me: Me | null;
  /** Set when someone is signed in to Auth but can't use the portal (archived or not set up). */
  blocked: boolean;
  /** Set when looking the person up failed (no connection, server error). */
  failed: boolean;
  refreshMe: () => Promise<void>;
  signOut: () => Promise<void>;
};

const Ctx = createContext<SessionState | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);
  const [blocked, setBlocked] = useState(false);
  const [failed, setFailed] = useState(false);
  // Only the latest check may change the state: an older, slower one is dropped.
  const latest = useRef(0);

  /**
   * Reads this tab's own sign-in and looks the person up.
   *
   * The sign-in library tells every open portal tab when any tab signs in or
   * out, but without "Keep me signed in" each tab keeps its own sign-in. So a
   * tab never takes another tab's sign-in as its own: it always reads its own.
   * When another tab signs out, this tab asks the server whether its own
   * sign-in has ended too (signing out ends them all), and the library clears it if so.
   */
  async function sync(checkServer = false) {
    const n = ++latest.current;
    let own = (await supabase.auth.getSession()).data.session;
    if (own && checkServer) {
      const { error } = await supabase.auth.getUser();
      if (error && isAuthSessionMissingError(error)) own = null;
    }
    if (n !== latest.current) return;
    setSession(own);
    if (!own) {
      setMe(null);
      setBlocked(false);
      setFailed(false);
      setLoading(false);
      return;
    }
    const { data, error } = await supabase
      .from("employees")
      .select("id, first_name, last_name, email, days_per_week, start_date, end_date, is_manager, is_payroll, is_admin")
      .eq("auth_user_id", own.user.id)
      .is("archived_at", null)
      .maybeSingle();
    if (n !== latest.current) return;
    if (error) {
      // A failed lookup is not the same as "not on the list": keep what we had.
      setFailed(true);
    } else {
      setFailed(false);
      setMe((data as Me) ?? null);
      setBlocked(!data);
    }
    setLoading(false);
  }

  useEffect(() => {
    void sync();
    const { data: sub } = supabase.auth.onAuthStateChange((event) => {
      // Supabase advises not awaiting other calls inside this callback.
      setTimeout(() => void sync(event === "SIGNED_OUT"), 0);
    });
    return () => {
      latest.current++;
      sub.subscription.unsubscribe();
    };
  }, []);

  const value: SessionState = {
    loading,
    session,
    me,
    blocked,
    failed,
    refreshMe: () => sync(),
    signOut: async () => {
      await supabase.auth.signOut();
      setMe(null);
    },
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession(): SessionState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useSession outside SessionProvider");
  return v;
}

export function initials(first: string, last: string): string {
  return `${first.charAt(0)}${last.charAt(0)}`.toUpperCase() || "?";
}
