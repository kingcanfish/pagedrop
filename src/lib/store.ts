import type { Visibility } from './api';
import { randomToken } from './auth';
import type { Env } from './env';
import { PAGE_COLUMNS, type PageRow } from './pages';

// A page is a row in D1 that points at its HTML in KV. KV can go on serving an
// old value for a minute after a write, so HTML is never overwritten: each save
// gets a new key, and the row switches to it together with the visibility. What a
// page said while it was private therefore can't surface once it is public.

/** Pages saved before html_key existed keep their HTML under the page id alone. */
const htmlKey = (row: Pick<PageRow, 'id' | 'html_key'>) => row.html_key ?? `html:${row.id}`;

async function putHtml(env: Env, id: string, html: string, size: number): Promise<string> {
  const key = `html:${id}:${randomToken(12)}`; // ids have no ":", so keys of two pages never meet
  await env.PAGES_KV.put(key, html, { metadata: { size, updated_at: new Date().toISOString() } });
  return key;
}

/** Drop HTML no row points at. Nothing can read it any more, so a failure is only logged. */
function discardHtml(env: Env, ctx: ExecutionContext, key: string): void {
  ctx.waitUntil(env.PAGES_KV.delete(key).catch((err) => console.error(err)));
}

export function findPage(env: Env, id: string): Promise<PageRow | null> {
  return env.PAGES_DB.prepare(`SELECT ${PAGE_COLUMNS} FROM pages WHERE id = ?`)
    .bind(id)
    .first<PageRow>();
}

/** A page with its HTML, or null if it doesn't exist or `mayRead` turns the reader away. */
export async function openPage(
  env: Env,
  id: string,
  mayRead: (page: PageRow) => Promise<boolean>
): Promise<{ page: PageRow; html: string | null } | null> {
  for (let attempt = 1; ; attempt++) {
    const page = await findPage(env, id);
    if (!page || !(await mayRead(page))) return null;
    const html = await env.PAGES_KV.get(htmlKey(page), 'text');
    // A save may have replaced the HTML since the row was read. Start over from
    // the row, because that save may have changed who can read the page as well.
    if (html !== null || attempt === 2) return { page, html };
  }
}

export interface NewPage {
  id: string;
  title: string;
  description: string;
  html: string;
  size: number;
  visibility: Visibility;
}

/** Store a new page, or return null if the id has been taken. */
export async function insertPage(
  env: Env,
  ctx: ExecutionContext,
  page: NewPage
): Promise<PageRow | null> {
  const key = await putHtml(env, page.id, page.html, page.size);
  const now = new Date().toISOString();
  const row = await env.PAGES_DB.prepare(
    `INSERT INTO pages (id, title, description, size, visibility, share_key, html_key, created_at, updated_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8)
     ON CONFLICT(id) DO NOTHING
     RETURNING ${PAGE_COLUMNS}`
  )
    .bind(
      page.id,
      page.title,
      page.description,
      page.size,
      page.visibility,
      page.visibility === 'link' ? newShareKey() : null,
      key,
      now
    )
    .first<PageRow>();
  if (!row) discardHtml(env, ctx, key);
  return row;
}

const newShareKey = () => randomToken(16);

export type PageChange = Partial<Omit<NewPage, 'id'>>;

/**
 * Change a page, or return null if it no longer exists. Only the given fields are
 * written, so a slow save can't undo a visibility change made in the meantime.
 */
export async function changePage(
  env: Env,
  ctx: ExecutionContext,
  id: string,
  change: PageChange
): Promise<PageRow | null> {
  const { title, description, html, size, visibility } = change;
  const key = html === undefined ? null : await putHtml(env, id, html, size ?? 0);

  // One transaction, so `before` holds exactly the HTML this save replaces.
  // A share link lasts while the page stays on "link"; leaving that retires it.
  const [before, after] = await env.PAGES_DB.batch<PageRow>([
    env.PAGES_DB.prepare(`SELECT ${PAGE_COLUMNS} FROM pages WHERE id = ?`).bind(id),
    env.PAGES_DB.prepare(
      `UPDATE pages SET
         title = COALESCE(?2, title),
         description = COALESCE(?3, description),
         size = COALESCE(?4, size),
         html_key = COALESCE(?5, html_key),
         visibility = COALESCE(?6, visibility),
         share_key = CASE
           WHEN ?6 IS NULL THEN share_key
           WHEN ?6 <> 'link' THEN NULL
           WHEN visibility = 'link' THEN COALESCE(share_key, ?7)
           ELSE ?7
         END,
         updated_at = ?8
       WHERE id = ?1
       RETURNING ${PAGE_COLUMNS}`
    ).bind(
      id,
      title ?? null,
      description ?? null,
      size ?? null,
      key,
      visibility ?? null,
      newShareKey(),
      new Date().toISOString()
    ),
  ]);

  const row = after.results[0] ?? null;
  if (key) discardHtml(env, ctx, row ? htmlKey(before.results[0]) : key);
  return row;
}

/** Returns false if there was no such page. */
export async function removePage(env: Env, ctx: ExecutionContext, id: string): Promise<boolean> {
  const row = await env.PAGES_DB.prepare(`DELETE FROM pages WHERE id = ? RETURNING ${PAGE_COLUMNS}`)
    .bind(id)
    .first<PageRow>();
  if (row) discardHtml(env, ctx, htmlKey(row));
  return Boolean(row);
}
