import { useCallback, useEffect, useState } from "react";
import { supabase } from "./supabase";
import type { LeaveYearStart } from "./dates";

export type PortalSettings = {
  leave_year_start_month: number;
  leave_year_start_day: number;
  carry_over_limit: number;
  carry_over_use_by_month: number;
  carry_over_use_by_day: number;
  min_cover: number;
  cover_rule: "warn" | "stop";
};

export const DEFAULT_SETTINGS: PortalSettings = {
  leave_year_start_month: 1, leave_year_start_day: 1, carry_over_limit: 5,
  carry_over_use_by_month: 3, carry_over_use_by_day: 31, min_cover: 2, cover_rule: "warn",
};

export function yearStartOf(s: PortalSettings): LeaveYearStart {
  return { month: s.leave_year_start_month, day: s.leave_year_start_day };
}

export function useSettings() {
  const [settings, setSettings] = useState<PortalSettings>(DEFAULT_SETTINGS);
  const [loaded, setLoaded] = useState(false);
  const reload = useCallback(async () => {
    const { data } = await supabase.from("settings").select("*").eq("id", 1).maybeSingle();
    if (data) setSettings({ ...DEFAULT_SETTINGS, ...data, carry_over_limit: Number(data.carry_over_limit) });
    setLoaded(true);
  }, []);
  useEffect(() => void reload(), [reload]);
  return { settings, loaded, reload };
}

export type PublicHoliday = { id: string; day: string; name: string; is_closed: boolean };

export function usePublicHolidays(from: string, to: string) {
  const [days, setDays] = useState<PublicHoliday[]>([]);
  const [loaded, setLoaded] = useState(false);
  const reload = useCallback(async () => {
    const { data } = await supabase.from("public_holidays").select("id, day, name, is_closed")
      .gte("day", from).lte("day", to).order("day");
    setDays((data as PublicHoliday[]) ?? []);
    setLoaded(true);
  }, [from, to]);
  useEffect(() => void reload(), [reload]);
  return { days, setDays, loaded, reload };
}
