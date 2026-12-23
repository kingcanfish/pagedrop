import type { PageRecord, PageWithUrl, Visibility } from './api';

export const MAX_HTML_BYTES = 20 * 1024 * 1024; // 20 MiB (KV limit is 25 MiB)

export const RESERVED_IDS = new Set([
  'api',
  'assets',
  'admin',
  'index',
  'login',
  'logout',
  'favicon',
  'robots',
  'sitemap',
  'health',
  'status',
  'settings',
  'setup',
  '_routes',
  '_headers',
  '_redirects',
]);

const ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/;

export function validatePageId(
  rawId: string
): { ok: true; id: string } | { ok: false; error: string } {
  const id = rawId.trim();
  if (!id) {
    return { ok: false, error: 'The page ID cannot be empty' };
  }
  if (id.length > 128) {
    return { ok: false, error: 'The page ID cannot be longer than 128 characters' };
  }
  if (!ID_PATTERN.test(id)) {
    return {
      ok: false,
      error: 'The page ID may contain only letters, numbers, - and _, and must start with a letter or number',
    };
  }
  if (RESERVED_IDS.has(id.toLowerCase())) {
    return { ok: false, error: `"${id}" is a reserved path. Choose another ID.` };
  }
  return { ok: true, id };
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, code) => {
      const n = Number(code);
      return Number.isFinite(n) ? String.fromCodePoint(n) : _;
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const n = parseInt(hex, 16);
      return Number.isFinite(n) ? String.fromCodePoint(n) : _;
    });
}

export function extractTitleFromHtml(html: string): string {
  const match = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (!match) return '';
  const cleaned = decodeHtmlEntities(match[1])
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.slice(0, 200);
}

export function resolveTitle(
  explicitTitle: string | undefined | null,
  html: string,
  filename: string | undefined | null,
  id: string
): string {
  const manual = (explicitTitle ?? '').trim();
  if (manual) return manual.slice(0, 200);

  const fromHtml = extractTitleFromHtml(html);
  if (fromHtml) return fromHtml;

  if (filename) {
    const stem = filename
      .replace(/^.*[\\/]/, '')
      .replace(/\.(html?|xhtml)$/i, '')
      .trim();
    if (stem) return stem.slice(0, 200);
  }

  return id;
}

export function sanitizeDescription(raw: string | undefined | null): string {
  return (raw ?? '').trim().slice(0, 500);
}

export function utf8ByteLength(str: string): number {
  return new TextEncoder().encode(str).byteLength;
}

/** A row of the pages table. The share key leaves the server only inside a page's url. */
export type PageRow = PageRecord & { share_key: string | null; html_key: string | null };

export const PAGE_COLUMNS =
  'id, title, description, size, visibility, share_key, html_key, created_at, updated_at';

export function toPage(request: Request, { share_key, html_key, ...page }: PageRow): PageWithUrl {
  const url = new URL(`/${encodeURIComponent(page.id)}`, request.url);
  if (page.visibility === 'link' && share_key) url.searchParams.set('key', share_key);
  return { ...page, url: url.href };
}

export const VISIBILITIES: Visibility[] = ['public', 'link', 'private'];

export function isVisibility(value: unknown): value is Visibility {
  return (VISIBILITIES as unknown[]).includes(value);
}

export function parseBooleanFlag(val: unknown): boolean {
  if (typeof val === 'boolean') return val;
  if (typeof val === 'string') {
    const lower = val.trim().toLowerCase();
    return lower === 'true' || lower === '1' || lower === 'yes' || lower === 'on';
  }
  return false;
}
