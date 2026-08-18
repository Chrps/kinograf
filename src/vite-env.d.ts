/// <reference types="vite/client" />

/** Only VITE_-prefixed variables reach the bundle, and only public values
 *  belong here — the anon key is designed to be public, the service_role key
 *  and the TMDB token never appear in client code at all. */
interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_ANON_KEY?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
