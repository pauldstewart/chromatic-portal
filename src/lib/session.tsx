import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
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
  refreshMe: () => Promise<void>;
  signOut: () => Promise<void>;
};

const Ctx = createContext<SessionState | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);
  const [blocked, setBlocked] = useState(false);

  async function loadMe(s: Session | null) {
    if (!s) {
      setMe(null);
      setBlocked(false);
      return;
    }
    const { data } = await supabase
      .from("employees")
      .select("id, first_name, last_name, email, days_per_week, start_date, end_date, is_manager, is_payroll, is_admin")
      .eq("auth_user_id", s.user.id)
      .is("archived_at", null)
      .maybeSingle();
    setMe((data as Me) ?? null);
    setBlocked(!data);
  }

  useEffect(() => {
    let alive = true;
    supabase.auth.getSession().then(async ({ data }) => {
      if (!alive) return;
      setSession(data.session);
      await loadMe(data.session);
      if (alive) setLoading(false);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_event, s) => {
      setSession(s);
      // Supabase advises not awaiting other calls inside this callback.
      setTimeout(() => void loadMe(s), 0);
    });
    return () => {
      alive = false;
      sub.subscription.unsubscribe();
    };
  }, []);

  const value: SessionState = {
    loading,
    session,
    me,
    blocked,
    refreshMe: () => loadMe(session),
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
