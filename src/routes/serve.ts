import { canView } from '../lib/access';
import { authenticate } from '../lib/auth';
import { ensureSchema } from '../lib/db';
import type { Env } from '../lib/env';
import { RESERVED_IDS } from '../lib/pages';
import { notFoundHtml } from '../lib/response';
import { openPage } from '../lib/store';

// Uploaded pages share an origin with the admin UI. With SANDBOX_PAGES=true they
// are served in an opaque origin instead, so their scripts cannot call the admin
// API with the visitor's session. The cost: no localStorage/cookies in the page.
const SANDBOX_CSP =
  'sandbox allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads allow-pointer-lock allow-presentation';

type Ctx = { request: Request; env: Env; ctx: ExecutionContext };

export async function servePage({ request, env, ctx }: Ctx, id: string): Promise<Response> {
  if (!id || id.includes('.') || RESERVED_IDS.has(id.toLowerCase())) {
    return notFoundHtml(id);
  }

  await ensureSchema(env.PAGES_DB);
  const opened = await openPage(env, id, (page) =>
    canView(request, page, async () => Boolean(await authenticate(request, env, ctx)))
  );
  if (!opened || opened.html === null) {
    return notFoundHtml(id);
  }
  const { page, html } = opened;

  const headers: Record<string, string> = {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'public, max-age=0, must-revalidate',
    'X-Pages-Id': id,
  };
  if (page.visibility !== 'public') {
    headers['Cache-Control'] = 'private, no-store';
    headers['X-Robots-Tag'] = 'noindex';
  }
  if ((env.SANDBOX_PAGES ?? '').trim().toLowerCase() === 'true') {
    headers['Content-Security-Policy'] = SANDBOX_CSP;
  }
  return new Response(html, { status: 200, headers });
}
