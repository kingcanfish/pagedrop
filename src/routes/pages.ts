import { requireAdmin } from '../lib/auth';
import type {
  PageListResponse,
  PageRecord,
  PageResponse,
  PageWithUrl,
  PageWriteRequest,
  PageWriteResponse,
} from '../lib/api';
import type { Env } from '../lib/env';
import {
  MAX_HTML_BYTES,
  buildPageUrl,
  kvKey,
  parseBooleanFlag,
  resolveTitle,
  sanitizeDescription,
  utf8ByteLength,
  validatePageId,
} from '../lib/pages';
import { errorJson, json } from '../lib/response';

type Ctx = { request: Request; env: Env; ctx: ExecutionContext };

async function parseCreatePayload(
  request: Request
): Promise<{ ok: true; data: PageWriteRequest } | { ok: false; response: Response }> {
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

export async function listPages({ request, env }: Ctx): Promise<Response> {
  const url = new URL(request.url);
  const q = (url.searchParams.get('q') ?? '').trim();

  let result: D1Result<PageRecord>;
  if (q) {
    const escaped = q.replace(/[%_\\]/g, '\\$&');
    const pattern = `%${escaped}%`;
    result = await env.PAGES_DB.prepare(
      `SELECT id, title, description, size, created_at, updated_at
       FROM pages
       WHERE id LIKE ? ESCAPE '\\'
          OR title LIKE ? ESCAPE '\\'
          OR description LIKE ? ESCAPE '\\'
       ORDER BY updated_at DESC`
    )
      .bind(pattern, pattern, pattern)
      .all<PageRecord>();
  } else {
    result = await env.PAGES_DB.prepare(
      `SELECT id, title, description, size, created_at, updated_at
       FROM pages
       ORDER BY updated_at DESC`
    ).all<PageRecord>();
  }

  const pages = (result.results ?? []).map((row) => ({
    ...row,
    url: buildPageUrl(request, row.id),
  }));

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

  const existing = await env.PAGES_DB.prepare(
    'SELECT id, created_at FROM pages WHERE id = ?'
  )
    .bind(id)
    .first<{ id: string; created_at: string }>();

  if (existing && !data.overwrite) {
    return errorJson(
      `The path /${id} is already taken. To replace that page, tick the replace option (or pass -f on the command line).`,
      409,
      'ID_EXISTS'
    );
  }

  const now = new Date().toISOString();
  const createdAt = existing?.created_at ?? now;
  const title = resolveTitle(data.title, html, data.filename, id);
  const description = sanitizeDescription(data.description);

  await env.PAGES_KV.put(kvKey(id), html, {
    metadata: { title, updated_at: now, size },
  });

  await env.PAGES_DB.prepare(
    `INSERT INTO pages (id, title, description, size, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       title = excluded.title,
       description = excluded.description,
       size = excluded.size,
       updated_at = excluded.updated_at`
  )
    .bind(id, title, description, size, createdAt, now)
    .run();

  const page: PageWithUrl = {
    id,
    title,
    description,
    size,
    created_at: createdAt,
    updated_at: now,
    url: buildPageUrl(request, id),
  };

  return json<PageWriteResponse>(
    {
      page,
      url: page.url,
      overwritten: Boolean(existing),
    },
    existing ? 200 : 201
  );
}

export async function getPage({ request, env }: Ctx, id: string): Promise<Response> {
  const check = validatePageId(id);
  if (!check.ok) {
    return errorJson(check.error, 400, 'INVALID_ID');
  }

  const record = await env.PAGES_DB.prepare(
    'SELECT id, title, description, size, created_at, updated_at FROM pages WHERE id = ?'
  )
    .bind(check.id)
    .first<PageRecord>();

  if (!record) {
    return errorJson(`No page with the ID "${check.id}"`, 404, 'NOT_FOUND');
  }

  const html = (await env.PAGES_KV.get(kvKey(check.id), 'text')) ?? '';

  return json<PageResponse>({
    page: {
      ...record,
      url: buildPageUrl(request, record.id),
    },
    html,
  });
}

export async function updatePage({ request, env, ctx }: Ctx, id: string): Promise<Response> {
  const auth = await requireAdmin(request, env, ctx);
  if (auth instanceof Response) return auth;

  const check = validatePageId(id);
  if (!check.ok) {
    return errorJson(check.error, 400, 'INVALID_ID');
  }

  const existing = await env.PAGES_DB.prepare(
    'SELECT id, title, description, size, created_at, updated_at FROM pages WHERE id = ?'
  )
    .bind(check.id)
    .first<PageRecord>();

  if (!existing) {
    return errorJson(`No page with the ID "${check.id}"`, 404, 'NOT_FOUND');
  }

  let nextTitle: string | undefined;
  let nextDescription: string | undefined;
  let nextHtml: string | undefined;
  let filename: string | undefined;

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
  } else {
    try {
      const body = (await request.json()) as Record<string, unknown>;
      if (typeof body.title === 'string') nextTitle = body.title;
      if (typeof body.description === 'string') nextDescription = body.description;
      if (typeof body.html === 'string') nextHtml = body.html;
      if (typeof body.filename === 'string') filename = body.filename;
    } catch {
      return errorJson('The request body is not valid JSON', 400, 'INVALID_JSON');
    }
  }

  let size = existing.size;
  let htmlForTitle = '';
  const now = new Date().toISOString();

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
    htmlForTitle = nextHtml;
  }

  const resolvedTitle =
    nextTitle !== undefined
      ? resolveTitle(nextTitle, htmlForTitle, filename, existing.id)
      : existing.title;
  const resolvedDescription =
    nextDescription !== undefined
      ? sanitizeDescription(nextDescription)
      : existing.description;

  if (nextHtml !== undefined) {
    await env.PAGES_KV.put(kvKey(existing.id), nextHtml, {
      metadata: { title: resolvedTitle, updated_at: now, size },
    });
  }

  await env.PAGES_DB.prepare(
    `UPDATE pages
     SET title = ?, description = ?, size = ?, updated_at = ?
     WHERE id = ?`
  )
    .bind(resolvedTitle, resolvedDescription, size, now, existing.id)
    .run();

  const updated: PageWithUrl = {
    id: existing.id,
    title: resolvedTitle,
    description: resolvedDescription,
    size,
    created_at: existing.created_at,
    updated_at: now,
    url: buildPageUrl(request, existing.id),
  };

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

  const existing = await env.PAGES_DB.prepare('SELECT id FROM pages WHERE id = ?')
    .bind(check.id)
    .first<{ id: string }>();

  if (!existing) {
    return errorJson(`No page with the ID "${check.id}"`, 404, 'NOT_FOUND');
  }

  await Promise.all([
    env.PAGES_KV.delete(kvKey(check.id)),
    env.PAGES_DB.prepare('DELETE FROM pages WHERE id = ?').bind(check.id).run(),
  ]);

  return json({ ok: true, id: check.id });
}
