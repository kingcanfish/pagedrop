export interface Env {
  PAGES_KV: KVNamespace;
  PAGES_DB: D1Database;
  ASSETS: Fetcher;
  /** Bootstrap / recovery secret. Also accepted as a Bearer token by the API. */
  ADMIN_TOKEN?: string;
  /** Set to "true" to serve uploaded pages with a CSP sandbox (opaque origin). */
  SANDBOX_PAGES?: string;
}
