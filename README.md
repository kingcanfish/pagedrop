# Pagedrop

English | [简体中文](README.zh-CN.md)

Turn a single HTML file into a link you can share. Self-hosted on Cloudflare, and small enough to run on the free plan.

- **Fast to publish**: drop a file, paste code, or run `pages upload ./demo.html`, and it is live at `https://your-domain/<path>`
- **No secret to remember**: sign in to the admin UI with a passkey (Touch ID, Face ID, Windows Hello)
- **You choose who sees it**: each page is open to everyone, to people with its share link, or only after signing in
- **Everything in one list**: search and sort your pages, and point at a row to see a live preview next to it
- **English and Chinese**: the admin UI follows the browser language, with a switch in the header
- **Nothing to operate**: one Worker plus D1 and KV. Tables are created on first request, so there is no migration step

## One-click deploy

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/kingcanfish/pagedrop)

Cloudflare copies the repository into your account, creates the KV namespace and D1 database, and asks for one secret:

| Name | Purpose |
| --- | --- |
| `ADMIN_TOKEN` | Used for the first sign-in and for recovery. Use a long random string, such as the output of `openssl rand -hex 32` |

After it deploys:

1. Open the site, choose **Sign in**, and enter your `ADMIN_TOKEN`
2. In the **Account** dialog that opens, choose **Add passkey**
3. From then on, **Sign in** only asks for your fingerprint

## Manual deploy

```bash
git clone https://github.com/kingcanfish/pagedrop.git
cd pagedrop
pnpm install
npx wrangler login
npx wrangler deploy              # the first deploy creates the KV namespace and D1 database
npx wrangler secret put ADMIN_TOKEN
```

To use your own domain, add it in the Cloudflare dashboard under Workers → your Worker → Settings → Domains & Routes.

> Passkeys are bound to the domain. After changing domains, sign in once with `ADMIN_TOKEN` and add a passkey on the new domain.

## Ways to sign in

| Method | Used by | Notes |
| --- | --- | --- |
| Passkey | Web UI | For everyday use. Add one per device and remove any of them at any time |
| `ADMIN_TOKEN` | Web UI, API | First sign-in and fallback. Stored as a Cloudflare secret; if you lose it, set a new one with `wrangler secret put ADMIN_TOKEN` |
| CLI token | CLI, scripts, curl | Created under **Account** after signing in. Shown once and revocable on its own. Cannot manage passkeys or create other tokens |

The web UI keeps you signed in with an HttpOnly session cookie that lasts 30 days.

## Who can open a page

Set it when publishing, or later under **Edit**:

| Setting | API / CLI value | On the home page | Who can open it |
| --- | --- | --- | --- |
| Everyone | `public` (default) | Yes | Anyone |
| People with the link | `link` | Only when signed in | Anyone with the full share link, which carries a random key: `/my-demo?key=…` |
| Signed-in only | `private` | Only when signed in | You, after signing in |

To turn off a share link, switch the page to another setting. Switching back creates a new link. Someone without access sees the same "not found" page as for a path that doesn't exist.

Replacing a page with `pages upload -f` or the API keeps its setting unless you pass a new one.

## Command line

```bash
npm link                         # run in the project directory to install the `pages` command (Node 22.18+)

pages config --url https://your-domain --token <cli-token>

pages upload ./demo.html                       # generated path, title taken from <title>
pages upload ./demo.html --id my-demo -f -o    # set the path, replace an existing page, open it afterwards
pages upload ./demo.html --visibility link     # public, link or private; prints the share link
echo "<h1>Hello</h1>" | pages upload - --title "Quick"

pages list
pages pull my-demo -o backup.html
pages delete my-demo
```

The API works without the CLI too:

```bash
curl -X POST https://your-domain/api/pages \
  -H "Authorization: Bearer <cli-token>" \
  -F "file=@./index.html" \
  -F "id=my-demo"
```

## Local development

```bash
pnpm install
cp .dev.vars.example .dev.vars   # set an ADMIN_TOKEN for local use
pnpm dev                         # http://localhost:8788
pnpm typecheck
pnpm test                        # runs the Worker and CLI against temporary local storage
```

Passkeys work on `localhost` as well.

Everything is TypeScript. Wrangler bundles the admin UI from `client/` into `public/assets/app.js` before each dev run and deploy, so edit the source, not the bundle. Node runs the CLI's TypeScript directly, which needs Node 22.18 or later.

## Security model

- Pages are **public** unless you choose otherwise (see [Who can open a page](#who-can-open-a-page)). Publishing, editing and deleting require signing in
- A share link works for anyone who gets hold of it, so treat it like a password
- A change of visibility applies at once and together with any new content, so you can remove something from a private page and make it public in the same save
- Published pages share a domain with the admin UI. Their scripts cannot read the session cookie, but while you are signed in they can call the admin API as you, which includes reading your non-public pages. **Only publish HTML you trust**
- To host pages you do not fully trust, set `SANDBOX_PAGES` to `"true"` in `wrangler.jsonc`. Pages then run in an isolated origin and cannot reach the admin API. The cost is that those pages cannot use `localStorage` or cookies
- `ADMIN_TOKEN`, sessions and CLI tokens are stored only as a secret or as hashes. A token's plaintext is shown once, when it is created

## Cloudflare usage

Everything fits in the Workers free plan, which stops serving when a daily limit is reached instead of billing you.

| Product | Used for | Cost per action |
| --- | --- | --- |
| Workers | API and page views | 1 request per page view or API call |
| Static assets | The admin UI | Free, not counted as Worker requests |
| KV | The HTML of each page | 1 read per page view, 1 write per publish or edit, 1 delete per edit or removal |
| D1 | Page metadata, passkeys, sessions, CLI tokens | 1 row read per page view, a few per list or sign-in check |

A single page can be up to 20 MiB (KV values are capped at 25 MiB). See [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/) for the current limits.

## Project layout

```
src/index.ts          Request router
src/routes/           Page API, sign-in API, page serving
src/lib/              Auth, page storage and access, schema, shared helpers
src/lib/api.ts        API types shared by the Worker, admin UI and CLI
client/app.ts         Admin UI
client/i18n.ts        Chinese translations for the admin UI
public/               HTML, styles and the bundled admin UI
bin/pages.ts          Zero-dependency CLI
test/                 Tests for the Worker and the CLI
wrangler.jsonc        Worker, KV and D1 bindings
```

## License

MIT
