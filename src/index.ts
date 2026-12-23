import { ensureSchema } from './lib/db';
import type { Env } from './lib/env';
import { errorJson, notFoundHtml, unavailableHtml } from './lib/response';
import * as auth from './routes/auth';
import * as pages from './routes/pages';
import { servePage } from './routes/serve';

type Ctx = { request: Request; env: Env; ctx: ExecutionContext };

function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

async function handleApi(c: Ctx, path: string[]): Promise<Response> {
  const method = c.request.method;
  const route = `${method} /${path.join('/')}`;
  await ensureSchema(c.env.PAGES_DB);

  switch (route) {
    case 'GET /pages':
      return pages.listPages(c);
    case 'POST /pages':
      return pages.createPage(c);
    case 'GET /auth/status':
      return auth.handleStatus(c);
    case 'POST /auth/login':
      return auth.handleTokenLogin(c);
    case 'POST /auth/logout':
      return auth.handleLogout(c);
    case 'POST /auth/verify':
      return auth.handleVerify(c);
    case 'POST /auth/passkey/register/options':
      return auth.handleRegisterOptions(c);
    case 'POST /auth/passkey/register/verify':
      return auth.handleRegisterVerify(c);
    case 'POST /auth/passkey/login/options':
      return auth.handleLoginOptions(c);
    case 'POST /auth/passkey/login/verify':
      return auth.handleLoginVerify(c);
    case 'GET /auth/passkeys':
      return auth.handleListPasskeys(c);
    case 'GET /tokens':
      return auth.handleListTokens(c);
    case 'POST /tokens':
      return auth.handleCreateToken(c);
  }

  if (path.length === 2 && path[0] === 'pages') {
    const id = decodeSegment(path[1]);
    if (method === 'GET') return pages.getPage(c, id);
    if (method === 'PUT') return pages.updatePage(c, id);
    if (method === 'DELETE') return pages.deletePage(c, id);
  }
  if (path.length === 3 && path[0] === 'auth' && path[1] === 'passkeys' && method === 'DELETE') {
    return auth.handleDeletePasskey(c, decodeSegment(path[2]));
  }
  if (path.length === 2 && path[0] === 'tokens' && method === 'DELETE') {
    return auth.handleDeleteToken(c, decodeSegment(path[1]));
  }

  return errorJson('No such API endpoint', 404, 'NOT_FOUND');
}

// Static assets (the admin UI) are matched before this Worker runs, so only
// API calls and uploaded-page URLs arrive here.
export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const segments = new URL(request.url).pathname.split('/').filter(Boolean);

    if (segments[0] === 'api') {
      try {
        return await handleApi({ request, env, ctx }, segments.slice(1));
      } catch (err) {
        console.error(err);
        return errorJson('Internal server error. Try again later.', 500, 'INTERNAL_ERROR');
      }
    }

    if (segments.length === 1 && (request.method === 'GET' || request.method === 'HEAD')) {
      try {
        return await servePage({ request, env, ctx }, decodeSegment(segments[0]));
      } catch (err) {
        console.error(err);
        return unavailableHtml();
      }
    }

    return notFoundHtml(segments.map(decodeSegment).join('/'));
  },
} satisfies ExportedHandler<Env>;
