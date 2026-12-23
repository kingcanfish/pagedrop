#!/usr/bin/env node

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import type {
  ApiErrorBody,
  AuthStatus,
  PageListResponse,
  PageResponse,
  PageWriteRequest,
  PageWriteResponse,
  Visibility,
} from '../src/lib/api.ts';

// Node runs this file directly by stripping the types (22.18 or later), so it
// stays dependency-free: only Node built-ins and type-only imports here.

interface Config {
  url?: string;
  token?: string;
}

type Flags = Record<string, string | boolean | undefined>;

const CONFIG_PATH = path.join(os.homedir(), '.pagedrop.json');

function printHelp(): void {
  console.log(`pagedrop CLI - publish HTML files to your own Pagedrop site

Usage:
  pages upload <file|-> [options]   Publish an HTML file ("-" reads from stdin)
  pages list [--q <kw>] [--json]    List pages (without a token, public ones only)
  pages pull <id> [-o <file>]       Download a page's HTML source
  pages delete <id>                 Delete a page
  pages config [options]            Show or save the site URL and token

upload options:
  --id <id>          Page ID, used as its path (default: a generated UUID)
  --title <title>    Page title (default: the HTML <title>)
  --desc <text>      Note shown in the page list
  --visibility <v>   Who can open it: public, link (share link only) or private
                     (signed-in only). Default: public, or unchanged with -f
  -f, --force        Replace the page if the ID already exists
  -o, --open         Open the page in a browser afterwards

Global options:
  --url <url>        Site URL (default: ~/.pagedrop.json, or the PAGES_URL env var)
  --token <token>    CLI token (default: ~/.pagedrop.json, or the PAGES_TOKEN env var)
                     Create one under Account in the web UI; ADMIN_TOKEN works too
  -h, --help         Show this help

Examples:
  pages config --url https://pages.example.com --token pd_xxxxxxxx
  pages upload ./demo.html
  pages upload ./demo.html --id hello --title "My demo" -f -o
  echo "<h1>Hi</h1>" | pages upload - --title "Inline"
`);
}

function loadConfig(): Config {
  try {
    return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
  } catch {
    return {};
  }
}

function saveConfig(cfg: Config): void {
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2) + '\n', {
    mode: 0o600,
  });
}

function parseArgs(argv: string[]): { positionals: string[]; flags: Flags } {
  const positionals: string[] = [];
  const flags: Flags = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--') {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      if (eq !== -1) {
        flags[arg.slice(2, eq)] = arg.slice(eq + 1);
      } else {
        const key = arg.slice(2);
        const next = argv[i + 1];
        if (
          ['force', 'open', 'json', 'help'].includes(key) ||
          next === undefined ||
          next.startsWith('-')
        ) {
          flags[key] = true;
        } else {
          flags[key] = next;
          i++;
        }
      }
    } else if (arg.startsWith('-') && arg.length > 1) {
      const short = arg.slice(1);
      if (short === 'f') flags.force = true;
      else if (short === 'o') {
        const next = argv[i + 1];
        if (next && !next.startsWith('-') && positionals[0] === 'pull') {
          flags.output = next;
          i++;
        } else {
          flags.open = true;
        }
      } else if (short === 'h') flags.help = true;
      else if (short === 'q') {
        flags.q = argv[++i];
      } else {
        flags[short] = true;
      }
    } else {
      positionals.push(arg);
    }
  }
  return { positionals, flags };
}

// Everything each command understands. Anything else is an error: silently ignoring
// a mistyped option could publish a page to everyone.
const COMMANDS: Record<string, { args: number; flags: string[] }> = {
  config: { args: 0, flags: [] },
  upload: { args: 1, flags: ['id', 'title', 'desc', 'visibility', 'force', 'open'] },
  list: { args: 0, flags: ['q', 'json'] },
  pull: { args: 1, flags: ['output'] },
  delete: { args: 1, flags: [] },
};
const GLOBAL_FLAGS = ['url', 'token', 'help'];
const ALIASES: Record<string, string> = { push: 'upload', ls: 'list', get: 'pull', rm: 'delete' };

function checkUsage(cmd: string, positionals: string[], flags: Flags): void {
  const { args, flags: known } = COMMANDS[cmd];
  const unknown = Object.keys(flags).find((name) => ![...known, ...GLOBAL_FLAGS].includes(name));
  if (unknown !== undefined) {
    console.error(`Error: "pages ${cmd}" has no option ${unknown.length === 1 ? '-' : '--'}${unknown}. See: pages --help`);
    process.exit(1);
  }
  const extra = positionals[args + 1];
  if (extra !== undefined) {
    console.error(`Error: unexpected argument "${extra}" for "pages ${cmd}". See: pages --help`);
    process.exit(1);
  }
}

function resolveEnv(flags: Flags): { baseUrl: string; token: string } {
  const cfg = loadConfig();
  const baseUrl = String(flags.url || process.env.PAGES_URL || cfg.url || '').replace(/\/+$/, '');
  if (!baseUrl) {
    console.error('Error: no site URL configured. Run: pages config --url https://your-domain --token <token>');
    process.exit(1);
  }
  const token = String(flags.token || process.env.PAGES_TOKEN || cfg.token || '');
  return { baseUrl, token };
}

const VISIBILITY_LABELS: Record<Visibility, string> = {
  public: 'everyone',
  link: 'people with the link',
  private: 'signed-in only',
};

/** Reading works without a token, but then covers public pages only. */
function readHeaders(token: string): Record<string, string> {
  return token ? { Authorization: `Bearer ${token}` } : {};
}

function maskToken(token: string): string {
  if (!token) return '(not set)';
  if (token.length <= 8) return '*'.repeat(token.length);
  return `${token.slice(0, 4)}...${token.slice(-4)}`;
}

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8');
}

function openInBrowser(url: string): void {
  const cmd =
    process.platform === 'darwin'
      ? 'open'
      : process.platform === 'win32'
        ? 'cmd'
        : 'xdg-open';
  const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url];
  execFile(cmd, args, () => {});
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

/** Parse a response as T, or print the API's error and exit. */
async function readResponse<T>(res: Response, failure: string): Promise<T> {
  const data: unknown = await res.json().catch(() => ({}));
  if (!res.ok) {
    const { error } = (data ?? {}) as ApiErrorBody;
    console.error(`${failure} (${res.status}): ${error || res.statusText}`);
    process.exit(1);
  }
  return data as T;
}

async function cmdConfig(flags: Flags): Promise<void> {
  const cfg = loadConfig();
  let changed = false;
  if (typeof flags.url === 'string') {
    cfg.url = flags.url.replace(/\/+$/, '');
    changed = true;
  }
  if (typeof flags.token === 'string') {
    cfg.token = flags.token.trim();
    changed = true;
  }
  if (changed) {
    saveConfig(cfg);
    console.log(`Saved to ${CONFIG_PATH}`);
  }
  console.log(`URL:   ${cfg.url || '(not set)'}`);
  console.log(`Token: ${maskToken(cfg.token || '')}`);
}

/** An older server ignores visibility and would publish the page to everyone, so ask before sending it. */
async function requireVisibilitySupport(baseUrl: string): Promise<void> {
  const res = await fetch(`${baseUrl}/api/auth/status`);
  const status = await readResponse<AuthStatus>(res, "Couldn't check the site's version");
  if (status.visibilities) return;
  console.error('Error: this site runs an older version that ignores --visibility. Nothing was published. Deploy the current version, then try again.');
  process.exit(1);
}

async function cmdUpload(positionals: string[], flags: Flags): Promise<void> {
  const target = positionals[1];
  if (!target) {
    console.error('Error: pass the HTML file to publish (or "-" to read from stdin)');
    process.exit(1);
  }

  const { baseUrl, token } = resolveEnv(flags);
  if (!token) {
    console.error('Error: no token configured. Sign in to the web UI, create a CLI token under Account, then run: pages config --token <token>');
    process.exit(1);
  }

  let html: string;
  let filename: string | undefined;
  if (target === '-') {
    html = await readStdin();
  } else {
    const resolvedPath = path.resolve(target);
    if (!fs.existsSync(resolvedPath)) {
      console.error(`Error: file not found: ${resolvedPath}`);
      process.exit(1);
    }
    html = fs.readFileSync(resolvedPath, 'utf8');
    filename = path.basename(resolvedPath);
  }

  const payload: PageWriteRequest = {
    id: typeof flags.id === 'string' ? flags.id : undefined,
    title: typeof flags.title === 'string' ? flags.title : undefined,
    description: typeof flags.desc === 'string' ? flags.desc : undefined,
    // The server rejects anything it doesn't know, including a flag with no value.
    visibility: flags.visibility === undefined ? undefined : (String(flags.visibility) as Visibility),
    overwrite: Boolean(flags.force),
    filename,
    html,
  };

  if (payload.visibility !== undefined) await requireVisibilitySupport(baseUrl);

  const res = await fetch(`${baseUrl}/api/pages`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });

  const data = await readResponse<PageWriteResponse>(res, 'Publish failed');

  const page = data.page;
  const url = data.url || `${baseUrl}/${page.id}`;
  console.log(`${data.overwritten ? 'Replaced' : 'Published'}`);
  console.log(`  Title: ${page.title}`);
  console.log(`  ID:    ${page.id}`);
  console.log(`  Size:  ${formatBytes(page.size)}`);
  if (page.visibility) console.log(`  Open to: ${VISIBILITY_LABELS[page.visibility]}`);
  console.log(`  URL:   ${url}`);

  if (flags.open) {
    openInBrowser(url);
  }
}

async function cmdList(flags: Flags): Promise<void> {
  const { baseUrl, token } = resolveEnv(flags);
  const url = new URL(`${baseUrl}/api/pages`);
  if (typeof flags.q === 'string' && flags.q.trim()) {
    url.searchParams.set('q', flags.q.trim());
  }

  const res = await fetch(url, { headers: readHeaders(token) });
  const data = await readResponse<PageListResponse>(res, "Couldn't list pages");

  if (flags.json) {
    console.log(JSON.stringify(data.pages, null, 2));
    return;
  }

  const pages = data.pages || [];
  if (pages.length === 0) {
    console.log('No pages yet.');
    return;
  }

  console.log(`${pages.length} page${pages.length === 1 ? '' : 's'} (${baseUrl}):\n`);
  for (const p of pages) {
    const time = new Date(p.updated_at).toLocaleString();
    console.log(`• ${p.title}`);
    const access = p.visibility && p.visibility !== 'public' ? ` · ${VISIBILITY_LABELS[p.visibility]}` : '';
    console.log(`  ${p.url || `${baseUrl}/${p.id}`}  (${formatBytes(p.size)} · ${time}${access})`);
    if (p.description) {
      console.log(`  ${p.description}`);
    }
  }
}

async function cmdPull(positionals: string[], flags: Flags): Promise<void> {
  const id = positionals[1];
  if (!id) {
    console.error('Error: pass a page ID, e.g. pages pull my-demo');
    process.exit(1);
  }

  const { baseUrl, token } = resolveEnv(flags);
  const res = await fetch(`${baseUrl}/api/pages/${encodeURIComponent(id)}`, { headers: readHeaders(token) });
  const data = await readResponse<PageResponse>(res, 'Download failed');

  const outFile = typeof flags.output === 'string' ? flags.output : undefined;
  if (outFile) {
    fs.writeFileSync(path.resolve(outFile), data.html ?? '', 'utf8');
    console.log(`Saved to ${path.resolve(outFile)}`);
  } else {
    process.stdout.write(data.html ?? '');
  }
}

async function cmdDelete(positionals: string[], flags: Flags): Promise<void> {
  const id = positionals[1];
  if (!id) {
    console.error('Error: pass the ID of the page to delete, e.g. pages delete my-demo');
    process.exit(1);
  }

  const { baseUrl, token } = resolveEnv(flags);
  if (!token) {
    console.error('Error: no token configured. Sign in to the web UI, create a CLI token under Account, then run: pages config --token <token>');
    process.exit(1);
  }

  const res = await fetch(`${baseUrl}/api/pages/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });
  await readResponse(res, 'Delete failed');
  console.log(`Deleted ${id}`);
}

async function main(): Promise<void> {
  const { positionals, flags } = parseArgs(process.argv.slice(2));
  const cmd = ALIASES[positionals[0]] ?? positionals[0];

  if (!cmd || cmd === 'help' || flags.help) {
    printHelp();
    return;
  }
  if (Object.hasOwn(COMMANDS, cmd)) checkUsage(cmd, positionals, flags);

  switch (cmd) {
    case 'config':
      await cmdConfig(flags);
      break;
    case 'upload':
      await cmdUpload(positionals, flags);
      break;
    case 'list':
      await cmdList(flags);
      break;
    case 'pull':
      await cmdPull(positionals, flags);
      break;
    case 'delete':
      await cmdDelete(positionals, flags);
      break;
    default:
      console.error(`Unknown command: ${cmd}\n`);
      printHelp();
      process.exit(1);
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
