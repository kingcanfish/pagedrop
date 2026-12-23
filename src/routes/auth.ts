import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import {
  adminTokenConfigured,
  authenticate,
  buildCookie,
  createSession,
  destroySession,
  fromBase64Url,
  generateApiToken,
  isAdminToken,
  randomToken,
  readCookie,
  requireAdmin,
  sha256Hex,
  toBase64Url,
} from '../lib/auth';
import { VISIBILITIES } from '../lib/pages';
import type {
  AuthStatus,
  CredentialInfo,
  PasskeyListResponse,
  TokenCreateResponse,
  TokenInfo,
  TokenListResponse,
} from '../lib/api';
import type { Env } from '../lib/env';
import { errorJson, json } from '../lib/response';

const CHALLENGE_COOKIE = 'pd_challenge';
const CHALLENGE_TTL_SECONDS = 300;
const MAX_PASSKEYS = 20;
const MAX_API_TOKENS = 50;

interface PasskeyRow {
  id: string;
  public_key: string;
  counter: number;
  transports: string;
  name: string;
  created_at: string;
  last_used_at: string | null;
}

type Transports = NonNullable<
  Parameters<typeof verifyAuthenticationResponse>[0]['credential']['transports']
>;

type Ctx = { request: Request; env: Env; ctx: ExecutionContext };

function relyingParty(request: Request) {
  const url = new URL(request.url);
  return { rpID: url.hostname, origin: url.origin };
}

async function readJson(request: Request): Promise<Record<string, unknown>> {
  try {
    const body = await request.json();
    return body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

async function countPasskeys(env: Env): Promise<number> {
  const row = await env.PAGES_DB.prepare('SELECT COUNT(*) AS n FROM passkeys').first<{ n: number }>();
  return row?.n ?? 0;
}

async function saveChallenge(
  request: Request,
  env: Env,
  kind: 'register' | 'login',
  challenge: string
): Promise<string> {
  const id = randomToken(16);
  const now = Date.now();
  await env.PAGES_DB.batch([
    env.PAGES_DB.prepare('DELETE FROM challenges WHERE expires_at < ?').bind(
      new Date(now).toISOString()
    ),
    env.PAGES_DB.prepare(
      'INSERT INTO challenges (id, challenge, kind, expires_at) VALUES (?, ?, ?, ?)'
    ).bind(id, challenge, kind, new Date(now + CHALLENGE_TTL_SECONDS * 1000).toISOString()),
  ]);
  return buildCookie(request, CHALLENGE_COOKIE, id, CHALLENGE_TTL_SECONDS);
}

/** Challenges are single-use: reading one deletes it. */
async function takeChallenge(
  request: Request,
  env: Env,
  kind: 'register' | 'login'
): Promise<string | null> {
  const id = readCookie(request, CHALLENGE_COOKIE);
  if (!id) return null;
  const row = await env.PAGES_DB.prepare(
    'DELETE FROM challenges WHERE id = ? AND kind = ? RETURNING challenge, expires_at'
  )
    .bind(id, kind)
    .first<{ challenge: string; expires_at: string }>();
  if (!row || Date.parse(row.expires_at) < Date.now()) return null;
  return row.challenge;
}

// ---- Status / token login / logout -------------------------------------------

export async function handleStatus({ request, env, ctx }: Ctx): Promise<Response> {
  const [auth, passkeys] = await Promise.all([
    authenticate(request, env, ctx),
    countPasskeys(env),
  ]);
  return json<AuthStatus>({
    authenticated: Boolean(auth),
    method: auth?.method ?? null,
    passkeys,
    adminTokenConfigured: adminTokenConfigured(env),
    visibilities: VISIBILITIES,
  });
}

export async function handleTokenLogin({ request, env }: Ctx): Promise<Response> {
  if (!adminTokenConfigured(env)) {
    return errorJson(
      'ADMIN_TOKEN is not configured. Run `wrangler secret put ADMIN_TOKEN` and try again.',
      503,
      'ADMIN_TOKEN_NOT_CONFIGURED'
    );
  }
  const body = await readJson(request);
  const token = typeof body.token === 'string' ? body.token.trim() : '';
  if (!(await isAdminToken(env, token))) {
    return errorJson('Incorrect admin token', 401, 'INVALID_TOKEN');
  }
  const cookie = await createSession(request, env, 'admin_token');
  return json({ ok: true }, 200, { 'Set-Cookie': cookie });
}

export async function handleLogout({ request, env }: Ctx): Promise<Response> {
  const cookie = await destroySession(request, env);
  return json({ ok: true }, 200, { 'Set-Cookie': cookie });
}

/** Kept for API clients that want to check a Bearer token. */
export async function handleVerify({ request, env, ctx }: Ctx): Promise<Response> {
  const auth = await requireAdmin(request, env, ctx);
  if (auth instanceof Response) return auth;
  return json({ ok: true, method: auth.method });
}

// ---- Passkey registration ----------------------------------------------------

export async function handleRegisterOptions({ request, env, ctx }: Ctx): Promise<Response> {
  const auth = await requireAdmin(request, env, ctx, { allowApiToken: false });
  if (auth instanceof Response) return auth;

  const existing = await env.PAGES_DB.prepare('SELECT id, transports FROM passkeys').all<
    Pick<PasskeyRow, 'id' | 'transports'>
  >();
  if (existing.results.length >= MAX_PASSKEYS) {
    return errorJson(`At most ${MAX_PASSKEYS} passkeys can be saved. Remove one you no longer use.`, 409, 'TOO_MANY_PASSKEYS');
  }

  const { rpID } = relyingParty(request);
  const options = await generateRegistrationOptions({
    rpName: rpID,
    rpID,
    userName: 'admin',
    userDisplayName: `${rpID} admin`,
    userID: Uint8Array.from('admin', (c) => c.charCodeAt(0)),
    attestationType: 'none',
    supportedAlgorithmIDs: [-8, -7, -257],
    excludeCredentials: existing.results.map((row) => ({
      id: row.id,
      transports: row.transports ? row.transports.split(',') : undefined,
    })),
    authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' },
  });

  const cookie = await saveChallenge(request, env, 'register', options.challenge);
  return json(options, 200, { 'Set-Cookie': cookie });
}

export async function handleRegisterVerify({ request, env, ctx }: Ctx): Promise<Response> {
  const auth = await requireAdmin(request, env, ctx, { allowApiToken: false });
  if (auth instanceof Response) return auth;

  const expectedChallenge = await takeChallenge(request, env, 'register');
  if (!expectedChallenge) {
    return errorJson('The request expired. Add the passkey again.', 400, 'CHALLENGE_EXPIRED');
  }

  const body = await readJson(request);
  const { rpID, origin } = relyingParty(request);
  let result;
  try {
    result = await verifyRegistrationResponse({
      response: body.response as Parameters<typeof verifyRegistrationResponse>[0]['response'],
      expectedChallenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      requireUserVerification: true,
    });
  } catch (err) {
    return errorJson(`Passkey verification failed: ${(err as Error).message}`, 400, 'PASSKEY_INVALID');
  }
  if (!result.verified || !result.registrationInfo) {
    return errorJson('Passkey verification failed', 400, 'PASSKEY_INVALID');
  }

  const { credential } = result.registrationInfo;
  const name = (typeof body.name === 'string' ? body.name.trim() : '').slice(0, 60) || 'Passkey';
  const now = new Date().toISOString();
  await env.PAGES_DB.prepare(
    `INSERT INTO passkeys (id, public_key, counter, transports, name, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  )
    .bind(
      credential.id,
      toBase64Url(credential.publicKey),
      credential.counter,
      (credential.transports ?? []).join(','),
      name,
      now
    )
    .run();

  return json({ ok: true, passkey: { id: credential.id, name, created_at: now } }, 201);
}

// ---- Passkey login -----------------------------------------------------------

export async function handleLoginOptions({ request, env }: Ctx): Promise<Response> {
  const existing = await env.PAGES_DB.prepare('SELECT id, transports FROM passkeys').all<
    Pick<PasskeyRow, 'id' | 'transports'>
  >();
  if (existing.results.length === 0) {
    return errorJson('No passkey has been added yet. Sign in with the admin token first.', 404, 'NO_PASSKEYS');
  }

  const { rpID } = relyingParty(request);
  const options = await generateAuthenticationOptions({
    rpID,
    userVerification: 'required',
    allowCredentials: existing.results.map((row) => ({
      id: row.id,
      transports: row.transports ? row.transports.split(',') : undefined,
    })),
  });

  const cookie = await saveChallenge(request, env, 'login', options.challenge);
  return json(options, 200, { 'Set-Cookie': cookie });
}

export async function handleLoginVerify({ request, env }: Ctx): Promise<Response> {
  const expectedChallenge = await takeChallenge(request, env, 'login');
  if (!expectedChallenge) {
    return errorJson('The request expired. Try again.', 400, 'CHALLENGE_EXPIRED');
  }

  const body = await readJson(request);
  const response = body.response as Parameters<typeof verifyAuthenticationResponse>[0]['response'];
  const credentialId = typeof response?.id === 'string' ? response.id : '';
  const row = await env.PAGES_DB.prepare('SELECT * FROM passkeys WHERE id = ?')
    .bind(credentialId)
    .first<PasskeyRow>();
  if (!row) {
    return errorJson('This passkey does not belong to this site, or it was removed', 401, 'PASSKEY_UNKNOWN');
  }

  const { rpID, origin } = relyingParty(request);
  let result;
  try {
    result = await verifyAuthenticationResponse({
      response,
      expectedChallenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      requireUserVerification: true,
      credential: {
        id: row.id,
        publicKey: fromBase64Url(row.public_key),
        counter: row.counter,
        transports: row.transports
          ? (row.transports.split(',') as Transports)
          : undefined,
      },
    });
  } catch (err) {
    return errorJson(`Passkey verification failed: ${(err as Error).message}`, 401, 'PASSKEY_INVALID');
  }
  if (!result.verified) {
    return errorJson('Passkey verification failed', 401, 'PASSKEY_INVALID');
  }

  await env.PAGES_DB.prepare('UPDATE passkeys SET counter = ?, last_used_at = ? WHERE id = ?')
    .bind(result.authenticationInfo.newCounter, new Date().toISOString(), row.id)
    .run();

  const cookie = await createSession(request, env, 'passkey');
  return json({ ok: true }, 200, { 'Set-Cookie': cookie });
}

// ---- Passkey management ------------------------------------------------------

export async function handleListPasskeys({ request, env, ctx }: Ctx): Promise<Response> {
  const auth = await requireAdmin(request, env, ctx, { allowApiToken: false });
  if (auth instanceof Response) return auth;
  const rows = await env.PAGES_DB.prepare(
    'SELECT id, name, created_at, last_used_at FROM passkeys ORDER BY created_at DESC'
  ).all<CredentialInfo>();
  return json<PasskeyListResponse>({ passkeys: rows.results });
}

export async function handleDeletePasskey({ request, env, ctx }: Ctx, id: string): Promise<Response> {
  const auth = await requireAdmin(request, env, ctx, { allowApiToken: false });
  if (auth instanceof Response) return auth;

  if (!adminTokenConfigured(env) && (await countPasskeys(env)) <= 1) {
    return errorJson(
      'This is the last passkey and ADMIN_TOKEN is not configured. Removing it would lock you out.',
      409,
      'LAST_PASSKEY'
    );
  }
  const result = await env.PAGES_DB.prepare('DELETE FROM passkeys WHERE id = ?').bind(id).run();
  if (!result.meta.changes) return errorJson('Passkey not found', 404, 'NOT_FOUND');
  return json({ ok: true });
}

// ---- API tokens (for the CLI) ------------------------------------------------

export async function handleListTokens({ request, env, ctx }: Ctx): Promise<Response> {
  const auth = await requireAdmin(request, env, ctx, { allowApiToken: false });
  if (auth instanceof Response) return auth;
  const rows = await env.PAGES_DB.prepare(
    'SELECT id, name, hint, created_at, last_used_at FROM api_tokens ORDER BY created_at DESC'
  ).all<TokenInfo>();
  return json<TokenListResponse>({ tokens: rows.results });
}

export async function handleCreateToken({ request, env, ctx }: Ctx): Promise<Response> {
  const auth = await requireAdmin(request, env, ctx, { allowApiToken: false });
  if (auth instanceof Response) return auth;

  const count = await env.PAGES_DB.prepare('SELECT COUNT(*) AS n FROM api_tokens').first<{ n: number }>();
  if ((count?.n ?? 0) >= MAX_API_TOKENS) {
    return errorJson(`At most ${MAX_API_TOKENS} CLI tokens can be saved. Revoke one you no longer use.`, 409, 'TOO_MANY_TOKENS');
  }

  const body = await readJson(request);
  const name = (typeof body.name === 'string' ? body.name.trim() : '').slice(0, 60) || 'CLI';
  const token = generateApiToken();
  const record = {
    id: crypto.randomUUID(),
    name,
    hint: `${token.slice(0, 7)}…${token.slice(-4)}`,
    created_at: new Date().toISOString(),
    last_used_at: null,
  };
  await env.PAGES_DB.prepare(
    'INSERT INTO api_tokens (id, name, token_hash, hint, created_at) VALUES (?, ?, ?, ?, ?)'
  )
    .bind(record.id, record.name, await sha256Hex(token), record.hint, record.created_at)
    .run();

  // The plaintext token is returned exactly once; only its hash is stored.
  return json<TokenCreateResponse>({ token, record }, 201);
}

export async function handleDeleteToken({ request, env, ctx }: Ctx, id: string): Promise<Response> {
  const auth = await requireAdmin(request, env, ctx, { allowApiToken: false });
  if (auth instanceof Response) return auth;
  const result = await env.PAGES_DB.prepare('DELETE FROM api_tokens WHERE id = ?').bind(id).run();
  if (!result.meta.changes) return errorJson('Token not found', 404, 'NOT_FOUND');
  return json({ ok: true });
}
