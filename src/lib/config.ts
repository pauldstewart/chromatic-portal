// The publishable key is meant for browsers; everything it can reach is
// guarded by row-level security in the database.
export const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL ?? "https://esypdgumlaiaxxfofmhh.supabase.co";
export const SUPABASE_KEY = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? "sb_publishable_HFAzAEZRgUfma5PjjEOitQ_0L1JpnjU";
