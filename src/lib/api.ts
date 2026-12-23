// Shapes of the JSON API, shared by the Worker, the admin UI and the CLI.
// Types only, and no imports, so each of the three can load it on its own.

/**
 * Who can open a page: everyone, holders of its share link, or only someone
 * signed in. Only public pages are listed for visitors.
 */
export type Visibility = 'public' | 'link' | 'private';

export interface PageRecord {
  id: string;
  title: string;
  description: string;
  size: number;
  visibility: Visibility;
  created_at: string;
  updated_at: string;
}

export interface ApiErrorBody {
  error?: string;
  code?: string;
}

/** The url of a "link" page carries its share key. */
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
  /** Left out, a new page is public and an existing one keeps its setting. */
  visibility?: Visibility;
  overwrite?: boolean;
  filename?: string;
}

export type AuthMethod = 'admin_token' | 'api_token' | 'session';

export interface AuthStatus {
  authenticated: boolean;
  method: AuthMethod | null;
  passkeys: number;
  adminTokenConfigured: boolean;
  /** Settings this server enforces. Absent on servers from before visibility, which ignore it. */
  visibilities?: Visibility[];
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
