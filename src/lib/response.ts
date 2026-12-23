export function json<T = unknown>(
  data: T,
  status = 200,
  extraHeaders: Record<string, string> = {}
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
  });
}

export function errorJson(
  message: string,
  status = 400,
  code?: string
): Response {
  return json(
    {
      error: message,
      ...(code ? { code } : {}),
    },
    status
  );
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function notFoundHtml(id: string): Response {
  return messagePage(
    404,
    'Page not found',
    `<p>No page at <code>/${escapeHtml(id)}</code></p>
    <p class="muted">It may have been deleted, or it is not public. If you own this site, sign in to open it. If someone shared it with you, ask for a new link.</p>
    <a href="/?open=${encodeURIComponent(id)}">Sign in</a>
    <a class="secondary" href="/">All pages</a>`
  );
}

/** Shown when a page can't be checked or read, so nothing about it is known or revealed. */
export function unavailableHtml(): Response {
  return messagePage(
    503,
    'Temporarily unavailable',
    `<p>This page can't be opened right now</p>
    <p class="muted">Try again in a minute.</p>`,
    { 'Retry-After': '60' }
  );
}

/** A small standalone page. The body is HTML: escape anything that comes from a request. */
function messagePage(
  status: number,
  title: string,
  body: string,
  extraHeaders: Record<string, string> = {}
): Response {
  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${status} - ${title}</title>
  <style>
    :root { color-scheme: light dark; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      display: grid;
      place-items: center;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: #0b0d12;
      color: #e6edf3;
      padding: 24px;
    }
    @media (prefers-color-scheme: light) {
      body { background: #f8fafc; color: #0f172a; }
      .card { background: #ffffff; border-color: #e2e8f0; }
      .muted { color: #64748b; }
      code { background: #f1f5f9; color: #0f172a; }
    }
    .card {
      max-width: 460px;
      width: 100%;
      padding: 32px;
      border-radius: 16px;
      border: 1px solid #262c36;
      background: #12161f;
      text-align: center;
    }
    h1 { margin: 0 0 8px; font-size: 48px; line-height: 1; letter-spacing: -0.04em; }
    p { margin: 12px 0; line-height: 1.6; }
    .muted { color: #8b949e; font-size: 14px; }
    code {
      padding: 2px 8px;
      border-radius: 6px;
      background: #1d2330;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 13px;
      word-break: break-all;
    }
    a {
      display: inline-block;
      margin-top: 16px;
      padding: 10px 20px;
      border-radius: 10px;
      background: #2563eb;
      color: #ffffff;
      text-decoration: none;
      font-weight: 500;
      font-size: 14px;
    }
    a:hover { background: #1d4ed8; }
    a.secondary { background: none; color: inherit; }
    a.secondary:hover { text-decoration: underline; }
  </style>
</head>
<body>
  <main class="card">
    <h1>${status}</h1>
    ${body}
  </main>
</body>
</html>`;

  return new Response(html, {
    status,
    headers: {
      ...extraHeaders,
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}
