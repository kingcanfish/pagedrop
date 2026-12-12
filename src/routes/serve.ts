import type { Env } from '../lib/env';
import { RESERVED_IDS, kvKey } from '../lib/pages';
import { notFoundHtml } from '../lib/response';

// Uploaded pages share an origin with the admin UI. With SANDBOX_PAGES=true they
// are served in an opaque origin instead, so their scripts cannot call the admin
// API with the visitor's session. The cost: no localStorage/cookies in the page.
const SANDBOX_CSP =
  'sandbox allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads allow-pointer-lock allow-presentation';

export async function servePage(env: Env, id: string): Promise<Response> {
  if (!id || id.includes('.') || RESERVED_IDS.has(id.toLowerCase())) {
    return notFoundHtml(id);
  }

  const html = await env.PAGES_KV.get(kvKey(id), 'text');
  if (html === null) {
    return notFoundHtml(id);
  }

  const headers: Record<string, string> = {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'public, max-age=0, must-revalidate',
    'X-Pages-Id': id,
  };
  if ((env.SANDBOX_PAGES ?? '').trim().toLowerCase() === 'true') {
    headers['Content-Security-Policy'] = SANDBOX_CSP;
  }
  return new Response(html, { status: 200, headers });
}
