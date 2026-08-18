/** The Supabase client, and the fact that there might not be one.
 *
 *  Both values here are public by design — the key is meant to ship in the
 *  bundle, and row level security is what keeps one user's rows out of another's
 *  reach. The secret / service_role key must never appear anywhere near this
 *  file.
 *
 *  `VITE_SUPABASE_ANON_KEY` holds whichever public key the project issues: a
 *  `sb_publishable_…` key on projects created since the key format changed, or a
 *  legacy `anon` JWT on older ones. Nothing here inspects its shape, and both
 *  resolve to the same `anon` Postgres role the RLS policies are written
 *  against, so the variable keeps its name.
 *
 *  The client is optional on purpose: signed-out use is a feature, and a
 *  contributor with no Supabase project (there is no GoTrue in the dev
 *  container) still gets a fully working local-only app. Everything that talks
 *  to the network checks `isConfigured()` first. */

import { createClient, type SupabaseClient, type User } from "@supabase/supabase-js";
import { createSignal } from "solid-js";

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

const configured = Boolean(url && anonKey && !url.includes("your-project"));

export const supabase: SupabaseClient | null = configured
  ? createClient(url!, anonKey!, {
      auth: { persistSession: true, autoRefreshToken: true },
    })
  : null;

export function isConfigured(): boolean {
  return supabase !== null;
}

const [user, setUser] = createSignal<User | null>(null);
const [authReady, setAuthReady] = createSignal(!configured);

export { user, authReady };

if (supabase) {
  void supabase.auth.getSession().then(({ data }) => {
    setUser(data.session?.user ?? null);
    setAuthReady(true);
  });
  supabase.auth.onAuthStateChange((_event, session) => {
    setUser(session?.user ?? null);
  });
}

/** Magic-link sign-in. A password flow would need a second screen and a reset
 *  path for no gain here; the link lands back on whatever page asked for it. */
export async function signIn(email: string): Promise<{ error: string | null }> {
  if (!supabase) return { error: "Sync is not configured in this build." };
  const { error } = await supabase.auth.signInWithOtp({
    email,
    options: { emailRedirectTo: window.location.href },
  });
  return { error: error?.message ?? null };
}

export async function signOut(): Promise<void> {
  if (!supabase) return;
  await supabase.auth.signOut();
}
