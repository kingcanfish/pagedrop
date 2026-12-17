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
  const safeId = escapeHtml(id);
  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>404 - Page not found</title>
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
  </style>
</head>
<body>
  <main class="card">
    <h1>404</h1>
    <p>No page at <code>/${safeId}</code></p>
    <p class="muted">It may not have been published yet, or it was deleted.</p>
    <a href="/">Back to all pages</a>
  </main>
</body>
</html>`;

  return new Response(html, {
    status: 404,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}
