import { canView } from '../lib/access';
import { identifyReader, requireAdmin } from '../lib/auth';
import type {
  PageListResponse,
  PageResponse,
  PageWriteRequest,
  PageWriteResponse,
} from '../lib/api';
import type { Env } from '../lib/env';
import {
  MAX_HTML_BYTES,
  PAGE_COLUMNS,
  type PageRow,
  isVisibility,
  parseBooleanFlag,
  resolveTitle,
  sanitizeDescription,
  toPage,
  utf8ByteLength,
  validatePageId,
} from '../lib/pages';
import { errorJson, json } from '../lib/response';
import { changePage, findPage, insertPage, openPage, removePage } from '../lib/store';

type Ctx = { request: Request; env: Env; ctx: ExecutionContext };

/** Fields as received: visibility is checked by the handlers, so a typo is an error. */
type WritePayload = Omit<PageWriteRequest, 'visibility'> & { visibility?: unknown };

const invalidVisibility = () =>
  errorJson('Visibility must be public, link or private', 400, 'INVALID_VISIBILITY');

const pageNotFound = (id: string) => errorJson(`No page with the ID "${id}"`, 404, 'NOT_FOUND');

async function parseCreatePayload(
  request: Request
): Promise<{ ok: true; data: WritePayload } | { ok: false; response: Response }> {
  const contentType = (request.headers.get('Content-Type') ?? '').toLowerCase();

  if (contentType.includes('multipart/form-data')) {
    const form = await request.formData();
    const fileEntry = form.get('file');
    let html = '';
    let filename: string | undefined;

    if (fileEntry && typeof fileEntry !== 'string') {
      const blob = fileEntry as unknown as File;
      filename = blob.name || undefined;
      html = await blob.text();
    } else {
      const htmlField = form.get('html');
      if (typeof htmlField === 'string') {
        html = htmlField;
      }
    }

    const idField = form.get('id');
    const titleField = form.get('title');
    const descField = form.get('description');
    const overwriteField = form.get('overwrite');

    return {
      ok: true,
      data: {
        id: typeof idField === 'string' ? idField : undefined,
        title: typeof titleField === 'string' ? titleField : undefined,
        description: typeof descField === 'string' ? descField : undefined,
        visibility: form.get('visibility') ?? undefined,
        overwrite: parseBooleanFlag(overwriteField),
        html,
        filename,
      },
    };
  }

  if (contentType.includes('application/json')) {
    try {
      const body = (await request.json()) as Record<string, unknown>;
      return {
        ok: true,
        data: {
          id: typeof body.id === 'string' ? body.id : undefined,
          title: typeof body.title === 'string' ? body.title : undefined,
          description: typeof body.description === 'string' ? body.description : undefined,
          html: typeof body.html === 'string' ? body.html : undefined,
          visibility: body.visibility ?? undefined,
          overwrite: parseBooleanFlag(body.overwrite),
          filename: typeof body.filename === 'string' ? body.filename : undefined,
        },
      };
    } catch {
      return { ok: false, response: errorJson('The request body is not valid JSON', 400, 'INVALID_JSON') };
    }
  }

  if (contentType.includes('text/html') || contentType.includes('text/plain')) {
    const html = await request.text();
    const url = new URL(request.url);
    return {
      ok: true,
      data: {
        id: url.searchParams.get('id') ?? undefined,
        title: url.searchParams.get('title') ?? undefined,
        description: url.searchParams.get('description') ?? undefined,
        visibility: url.searchParams.get('visibility') ?? undefined,
        overwrite: parseBooleanFlag(url.searchParams.get('overwrite')),
        html,
      },
    };
  }

  return {
    ok: false,
    response: errorJson(
      'Unsupported Content-Type. Use application/json, multipart/form-data or text/html.',
      415,
      'UNSUPPORTED_MEDIA_TYPE'
    ),
  };
}

export async function listPages({ request, env, ctx }: Ctx): Promise<Response> {
  const url = new URL(request.url);
  const q = (url.searchParams.get('q') ?? '').trim();

  const signedIn = await identifyReader(request, env, ctx);
  if (signedIn instanceof Response) return signedIn;
  const scope = signedIn ? '1 = 1' : "visibility = 'public'";

  let result: D1Result<PageRow>;
  if (q) {
    const escaped = q.replace(/[%_\\]/g, '\\$&');
    const pattern = `%${escaped}%`;
    result = await env.PAGES_DB.prepare(
      `SELECT ${PAGE_COLUMNS}
       FROM pages
       WHERE ${scope}
         AND (id LIKE ? ESCAPE '\\'
          OR title LIKE ? ESCAPE '\\'
          OR description LIKE ? ESCAPE '\\')
       ORDER BY updated_at DESC`
    )
      .bind(pattern, pattern, pattern)
      .all<PageRow>();
  } else {
    result = await env.PAGES_DB.prepare(
      `SELECT ${PAGE_COLUMNS}
       FROM pages
       WHERE ${scope}
       ORDER BY updated_at DESC`
    ).all<PageRow>();
  }

  const pages = (result.results ?? []).map((row) => toPage(request, row));

  return json<PageListResponse>({
    pages,
    total: pages.length,
  });
}

export async function createPage({ request, env, ctx }: Ctx): Promise<Response> {
  const auth = await requireAdmin(request, env, ctx);
  if (auth instanceof Response) return auth;

  const parsed = await parseCreatePayload(request);
  if (!parsed.ok) return parsed.response;

  const { data } = parsed;
  if (data.visibility !== undefined && !isVisibility(data.visibility)) return invalidVisibility();
  const html = data.html ?? '';
  if (!html.trim()) {
    return errorJson('The HTML cannot be empty', 400, 'EMPTY_HTML');
  }

  const size = utf8ByteLength(html);
  if (size > MAX_HTML_BYTES) {
    return errorJson(
      `The HTML is too large (${(size / 1024 / 1024).toFixed(2)} MiB). The limit is 20 MiB.`,
      413,
      'PAYLOAD_TOO_LARGE'
    );
  }

  let id: string;
  if (data.id && data.id.trim()) {
    const check = validatePageId(data.id);
    if (!check.ok) {
      return errorJson(check.error, 400, 'INVALID_ID');
    }
    id = check.id;
  } else {
    id = crypto.randomUUID();
  }

  const pathTaken = () =>
    errorJson(
      `The path /${id} is already taken. To replace that page, tick the replace option (or pass -f on the command line).`,
      409,
      'ID_EXISTS'
    );
  const existing = await findPage(env, id);
  if (existing && !data.overwrite) return pathTaken();

  const content = {
    title: resolveTitle(data.title, html, data.filename, id),
    description: sanitizeDescription(data.description),
    html,
    size,
  };
  const { visibility } = data;
  const row = existing
    ? await changePage(env, ctx, id, { ...content, visibility })
    : await insertPage(env, ctx, { ...content, id, visibility: visibility ?? 'public' });
  // Someone else deleted or created the page while this request was saving.
  if (!row) return existing ? pageNotFound(id) : pathTaken();

  const page = toPage(request, row);

  return json<PageWriteResponse>(
    {
      page,
      url: page.url,
      overwritten: Boolean(existing),
    },
    existing ? 200 : 201
  );
}

export async function getPage({ request, env, ctx }: Ctx, id: string): Promise<Response> {
  const check = validatePageId(id);
  if (!check.ok) {
    return errorJson(check.error, 400, 'INVALID_ID');
  }

  const signedIn = await identifyReader(request, env, ctx);
  if (signedIn instanceof Response) return signedIn;

  const opened = await openPage(env, check.id, (page) => canView(request, page, async () => signedIn));
  if (!opened) return pageNotFound(check.id);

  return json<PageResponse>({
    page: toPage(request, opened.page),
    html: opened.html ?? '',
  });
}

export async function updatePage({ request, env, ctx }: Ctx, id: string): Promise<Response> {
  const auth = await requireAdmin(request, env, ctx);
  if (auth instanceof Response) return auth;

  const check = validatePageId(id);
  if (!check.ok) {
    return errorJson(check.error, 400, 'INVALID_ID');
  }

  if (!(await findPage(env, check.id))) return pageNotFound(check.id);

  let nextTitle: string | undefined;
  let nextDescription: string | undefined;
  let nextHtml: string | undefined;
  let filename: string | undefined;
  let nextVisibility: unknown;

  const contentType = (request.headers.get('Content-Type') ?? '').toLowerCase();
  if (contentType.includes('multipart/form-data')) {
    const form = await request.formData();
    const fileEntry = form.get('file');
    if (fileEntry && typeof fileEntry !== 'string') {
      const blob = fileEntry as unknown as File;
      filename = blob.name || undefined;
      nextHtml = await blob.text();
    } else {
      const htmlField = form.get('html');
      if (typeof htmlField === 'string') nextHtml = htmlField;
    }
    const titleField = form.get('title');
    if (typeof titleField === 'string') nextTitle = titleField;
    const descField = form.get('description');
    if (typeof descField === 'string') nextDescription = descField;
    nextVisibility = form.get('visibility') ?? undefined;
  } else {
    try {
      const body = (await request.json()) as Record<string, unknown>;
      if (typeof body.title === 'string') nextTitle = body.title;
      if (typeof body.description === 'string') nextDescription = body.description;
      if (typeof body.html === 'string') nextHtml = body.html;
      if (typeof body.filename === 'string') filename = body.filename;
      nextVisibility = body.visibility ?? undefined;
    } catch {
      return errorJson('The request body is not valid JSON', 400, 'INVALID_JSON');
    }
  }

  if (nextVisibility !== undefined && !isVisibility(nextVisibility)) return invalidVisibility();

  let size: number | undefined;
  if (nextHtml !== undefined) {
    if (!nextHtml.trim()) {
      return errorJson('The HTML cannot be empty', 400, 'EMPTY_HTML');
    }
    size = utf8ByteLength(nextHtml);
    if (size > MAX_HTML_BYTES) {
      return errorJson(
        `The HTML is too large (${(size / 1024 / 1024).toFixed(2)} MiB). The limit is 20 MiB.`,
        413,
        'PAYLOAD_TOO_LARGE'
      );
    }
  }

  const row = await changePage(env, ctx, check.id, {
    title:
      nextTitle === undefined ? undefined : resolveTitle(nextTitle, nextHtml ?? '', filename, check.id),
    description: nextDescription === undefined ? undefined : sanitizeDescription(nextDescription),
    html: nextHtml,
    size,
    visibility: nextVisibility,
  });
  if (!row) return pageNotFound(check.id); // deleted while this request was saving

  const updated = toPage(request, row);

  return json<PageWriteResponse>({
    page: updated,
    url: updated.url,
  });
}

export async function deletePage({ request, env, ctx }: Ctx, id: string): Promise<Response> {
  const auth = await requireAdmin(request, env, ctx);
  if (auth instanceof Response) return auth;

  const check = validatePageId(id);
  if (!check.ok) {
    return errorJson(check.error, 400, 'INVALID_ID');
  }

  if (!(await removePage(env, ctx, check.id))) return pageNotFound(check.id);
  return json({ ok: true, id: check.id });
}
