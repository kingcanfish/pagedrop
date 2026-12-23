import type { AuthMethod } from './api';
import type { Env } from './env';
import { errorJson } from './response';

export interface AuthResult {
  method: AuthMethod;
}

export const SESSION_COOKIE = 'pd_session';
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30;
const API_TOKEN_PREFIX = 'pd_';

const encoder = new TextEncoder();

export function randomToken(bytes = 32): string {
  const buf = crypto.getRandomValues(new Uint8Array(bytes));
  return toBase64Url(buf);
}

export function toBase64Url(buf: Uint8Array): string {
  let bin = '';
  for (const b of buf) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromBase64Url(value: string): Uint8Array<ArrayBuffer> {
  const b64 = value.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Compares digests rather than the raw strings, so timing reveals nothing about either. */
export async function constantTimeEqual(a: string, b: string): Promise<boolean> {
  const [hashA, hashB] = await Promise.all([sha256Hex(a), sha256Hex(b)]);
  let diff = 0;
  for (let i = 0; i < hashA.length; i++) {
    diff |= hashA.charCodeAt(i) ^ hashB.charCodeAt(i);
  }
  return diff === 0;
}

export function adminTokenConfigured(env: Env): boolean {
  return Boolean((env.ADMIN_TOKEN ?? '').trim());
}

export async function isAdminToken(env: Env, provided: string): Promise<boolean> {
  const expected = (env.ADMIN_TOKEN ?? '').trim();
  if (!expected || !provided) return false;
  return constantTimeEqual(provided, expected);
}

function extractBearer(request: Request): string {
  const authHeader = request.headers.get('Authorization');
  if (authHeader) {
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    if (match) return match[1].trim();
  }
  return (request.headers.get('X-Admin-Token') ?? '').trim();
}

export function readCookie(request: Request, name: string): string {
  const header = request.headers.get('Cookie') ?? '';
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq !== -1 && part.slice(0, eq).trim() === name) {
      return part.slice(eq + 1).trim();
    }
  }
  return '';
}

export function buildCookie(
  request: Request,
  name: string,
  value: string,
  maxAgeSeconds: number
): string {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  return `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${secure}`;
}

// ---- Sessions (browser) ----------------------------------------------------

export async function createSession(
  request: Request,
  env: Env,
  method: 'passkey' | 'admin_token'
): Promise<string> {
  const id = randomToken();
  const now = Date.now();
  await env.PAGES_DB.batch([
    env.PAGES_DB.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(
      new Date(now).toISOString()
    ),
    env.PAGES_DB.prepare(
      'INSERT INTO sessions (id_hash, method, created_at, expires_at) VALUES (?, ?, ?, ?)'
    ).bind(
      await sha256Hex(id),
      method,
      new Date(now).toISOString(),
      new Date(now + SESSION_TTL_SECONDS * 1000).toISOString()
    ),
  ]);
  return buildCookie(request, SESSION_COOKIE, id, SESSION_TTL_SECONDS);
}

export async function destroySession(request: Request, env: Env): Promise<string> {
  const id = readCookie(request, SESSION_COOKIE);
  if (id) {
    await env.PAGES_DB.prepare('DELETE FROM sessions WHERE id_hash = ?')
      .bind(await sha256Hex(id))
      .run();
  }
  return buildCookie(request, SESSION_COOKIE, '', 0);
}

async function hasValidSession(request: Request, env: Env): Promise<boolean> {
  const id = readCookie(request, SESSION_COOKIE);
  if (!id) return false;
  const row = await env.PAGES_DB.prepare('SELECT expires_at FROM sessions WHERE id_hash = ?')
    .bind(await sha256Hex(id))
    .first<{ expires_at: string }>();
  return Boolean(row && Date.parse(row.expires_at) > Date.now());
}

// ---- API tokens (CLI / scripts) ---------------------------------------------

export function generateApiToken(): string {
  return API_TOKEN_PREFIX + randomToken();
}

async function matchApiToken(
  env: Env,
  ctx: ExecutionContext,
  provided: string
): Promise<boolean> {
  if (!provided.startsWith(API_TOKEN_PREFIX)) return false;
  const row = await env.PAGES_DB.prepare('SELECT id FROM api_tokens WHERE token_hash = ?')
    .bind(await sha256Hex(provided))
    .first<{ id: string }>();
  if (!row) return false;
  ctx.waitUntil(
    env.PAGES_DB.prepare('UPDATE api_tokens SET last_used_at = ? WHERE id = ?')
      .bind(new Date().toISOString(), row.id)
      .run()
  );
  return true;
}

// ---- Request authentication -------------------------------------------------

export async function authenticate(
  request: Request,
  env: Env,
  ctx: ExecutionContext
): Promise<AuthResult | null> {
  const bearer = extractBearer(request);
  if (bearer) {
    // An explicit credential never falls back to the cookie.
    if (await isAdminToken(env, bearer)) return { method: 'admin_token' };
    if (await matchApiToken(env, ctx, bearer)) return { method: 'api_token' };
    return null;
  }

  if (!(await hasValidSession(request, env))) return null;

  // Cookies are sent automatically, so state-changing requests must prove they
  // came from this site's own pages.
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    if (request.headers.get('Origin') !== new URL(request.url).origin) return null;
  }
  return { method: 'session' };
}

/**
 * Whether a reader is signed in. A visitor is fine, but a wrong or revoked token is
 * an error: treating it as a visitor would make non-public pages look deleted.
 */
export async function identifyReader(
  request: Request,
  env: Env,
  ctx: ExecutionContext
): Promise<boolean | Response> {
  if (await authenticate(request, env, ctx)) return true;
  return extractBearer(request) ? unauthorized() : false;
}

const unauthorized = () =>
  errorJson('Not signed in, or the credential is invalid', 401, 'UNAUTHORIZED');

export async function requireAdmin(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
  options: { allowApiToken?: boolean } = {}
): Promise<AuthResult | Response> {
  const auth = await authenticate(request, env, ctx);
  if (!auth) return unauthorized();
  if (auth.method === 'api_token' && options.allowApiToken === false) {
    return errorJson('This action needs a browser sign-in; CLI tokens cannot do it', 403, 'FORBIDDEN');
  }
  return auth;
}
