// Shapes of the JSON API, shared by the Worker, the admin UI and the CLI.
// Types only, and no imports, so each of the three can load it on its own.

export interface PageRecord {
  id: string;
  title: string;
  description: string;
  size: number;
  created_at: string;
  updated_at: string;
}

export interface ApiErrorBody {
  error?: string;
  code?: string;
}

export type PageWithUrl = PageRecord & { url: string };

export interface PageListResponse {
  pages: PageWithUrl[];
  total: number;
}

export interface PageResponse {
  page: PageWithUrl;
  html: string;
}

export interface PageWriteResponse {
  page: PageWithUrl;
  url: string;
  /** Present when publishing, absent when editing. */
  overwritten?: boolean;
}

/** Body of POST /api/pages; PUT takes the same fields except id and overwrite. */
export interface PageWriteRequest {
  id?: string;
  title?: string;
  description?: string;
  html?: string;
  overwrite?: boolean;
  filename?: string;
}

export type AuthMethod = 'admin_token' | 'api_token' | 'session';

export interface AuthStatus {
  authenticated: boolean;
  method: AuthMethod | null;
  passkeys: number;
  adminTokenConfigured: boolean;
}

/** What the account dialog lists for a passkey or a CLI token. */
export interface CredentialInfo {
  id: string;
  name: string;
  created_at: string;
  last_used_at: string | null;
}

export type TokenInfo = CredentialInfo & { hint: string };

export interface PasskeyListResponse {
  passkeys: CredentialInfo[];
}

export interface TokenListResponse {
  tokens: TokenInfo[];
}

export interface TokenCreateResponse {
  token: string;
  record: TokenInfo;
}
