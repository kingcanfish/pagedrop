#!/usr/bin/env node

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';

const CONFIG_PATH = path.join(os.homedir(), '.pagedrop.json');

function printHelp() {
  console.log(`pagedrop CLI - 把 HTML 文件发布到你自己的 Pagedrop 站点

用法:
  pages upload <file|-> [options]   上传 HTML 文件（使用 "-" 从 stdin 读取）
  pages list [--q <kw>] [--json]    查看所有已上传页面
  pages pull <id> [-o <file>]       拉取指定页面的 HTML 源码
  pages delete <id>                 删除指定页面
  pages config [options]            查看或保存站点地址和令牌

upload 选项:
  --id <id>          自定义页面 ID（留空自动生成 UUID）
  --title <title>    页面标题（留空自动提取 HTML 的 <title>）
  --desc <text>      页面备注描述
  -f, --force        如果 ID 已存在则直接覆盖
  -o, --open         上传成功后在浏览器打开页面

全局选项:
  --url <url>        站点地址（默认读取 ~/.pagedrop.json，或环境变量 PAGES_URL）
  --token <token>    命令行令牌（默认读取 ~/.pagedrop.json，或环境变量 PAGES_TOKEN）
                     登录网页端后在「账户」里生成；ADMIN_TOKEN 也可以用
  -h, --help         显示帮助

示例:
  pages config --url https://pages.example.com --token pd_xxxxxxxx
  pages upload ./demo.html
  pages upload ./demo.html --id hello --title "我的示例" -f -o
  echo "<h1>Hi</h1>" | pages upload - --title "Inline"
`);
}

function loadConfig() {
  try {
    return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
  } catch {
    return {};
  }
}

function saveConfig(cfg) {
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2) + '\n', {
    mode: 0o600,
  });
}

function parseArgs(argv) {
  const positionals = [];
  const flags = {};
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

function resolveEnv(flags) {
  const cfg = loadConfig();
  const baseUrl = String(flags.url || process.env.PAGES_URL || cfg.url || '').replace(/\/+$/, '');
  if (!baseUrl) {
    console.error('错误: 还没有配置站点地址。请先运行: pages config --url https://你的域名 --token <令牌>');
    process.exit(1);
  }
  const token = flags.token || process.env.PAGES_TOKEN || cfg.token || '';
  return { baseUrl, token, cfg };
}

function maskToken(token) {
  if (!token) return '(未设置)';
  if (token.length <= 8) return '*'.repeat(token.length);
  return `${token.slice(0, 4)}...${token.slice(-4)}`;
}

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8');
}

function openInBrowser(url) {
  const cmd =
    process.platform === 'darwin'
      ? 'open'
      : process.platform === 'win32'
        ? 'cmd'
        : 'xdg-open';
  const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url];
  execFile(cmd, args, () => {});
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

async function cmdConfig(flags) {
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
    console.log(`配置已保存到 ${CONFIG_PATH}`);
  }
  console.log(`URL:   ${cfg.url || '(未设置)'}`);
  console.log(`Token: ${maskToken(cfg.token || '')}`);
}

async function cmdUpload(positionals, flags) {
  const target = positionals[1];
  if (!target) {
    console.error('错误: 请指定要上传的 HTML 文件路径（或使用 "-" 从 stdin 读取）');
    process.exit(1);
  }

  const { baseUrl, token } = resolveEnv(flags);
  if (!token) {
    console.error('错误: 还没有配置令牌。登录网页端，在「账户」里生成命令行令牌，然后运行: pages config --token <令牌>');
    process.exit(1);
  }

  let html;
  let filename;
  if (target === '-') {
    html = await readStdin();
  } else {
    const resolvedPath = path.resolve(target);
    if (!fs.existsSync(resolvedPath)) {
      console.error(`错误: 找不到文件 ${resolvedPath}`);
      process.exit(1);
    }
    html = fs.readFileSync(resolvedPath, 'utf8');
    filename = path.basename(resolvedPath);
  }

  const payload = {
    id: typeof flags.id === 'string' ? flags.id : undefined,
    title: typeof flags.title === 'string' ? flags.title : undefined,
    description: typeof flags.desc === 'string' ? flags.desc : undefined,
    overwrite: Boolean(flags.force),
    filename,
    html,
  };

  const res = await fetch(`${baseUrl}/api/pages`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.error(`上传失败 (${res.status}): ${data.error || res.statusText}`);
    process.exit(1);
  }

  const page = data.page;
  const url = data.url || `${baseUrl}/${page.id}`;
  console.log(`${data.overwritten ? '已覆盖更新' : '上传成功'}!`);
  console.log(`  标题: ${page.title}`);
  console.log(`  ID:   ${page.id}`);
  console.log(`  大小: ${formatBytes(page.size)}`);
  console.log(`  链接: ${url}`);

  if (flags.open) {
    openInBrowser(url);
  }
}

async function cmdList(flags) {
  const { baseUrl } = resolveEnv(flags);
  const url = new URL(`${baseUrl}/api/pages`);
  if (typeof flags.q === 'string' && flags.q.trim()) {
    url.searchParams.set('q', flags.q.trim());
  }

  const res = await fetch(url);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.error(`获取列表失败 (${res.status}): ${data.error || res.statusText}`);
    process.exit(1);
  }

  if (flags.json) {
    console.log(JSON.stringify(data.pages, null, 2));
    return;
  }

  const pages = data.pages || [];
  if (pages.length === 0) {
    console.log('暂无已上传页面。');
    return;
  }

  console.log(`共 ${pages.length} 个页面 (${baseUrl}):\n`);
  for (const p of pages) {
    const time = new Date(p.updated_at).toLocaleString('zh-CN');
    console.log(`• ${p.title}`);
    console.log(`  ${baseUrl}/${p.id}  (${formatBytes(p.size)} · ${time})`);
    if (p.description) {
      console.log(`  ${p.description}`);
    }
  }
}

async function cmdPull(positionals, flags) {
  const id = positionals[1];
  if (!id) {
    console.error('错误: 请指定页面 ID，例如: pages pull my-demo');
    process.exit(1);
  }

  const { baseUrl } = resolveEnv(flags);
  const res = await fetch(`${baseUrl}/api/pages/${encodeURIComponent(id)}`);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.error(`拉取失败 (${res.status}): ${data.error || res.statusText}`);
    process.exit(1);
  }

  const outFile = typeof flags.output === 'string' ? flags.output : undefined;
  if (outFile) {
    fs.writeFileSync(path.resolve(outFile), data.html ?? '', 'utf8');
    console.log(`已保存到 ${path.resolve(outFile)}`);
  } else {
    process.stdout.write(data.html ?? '');
  }
}

async function cmdDelete(positionals, flags) {
  const id = positionals[1];
  if (!id) {
    console.error('错误: 请指定要删除的页面 ID，例如: pages delete my-demo');
    process.exit(1);
  }

  const { baseUrl, token } = resolveEnv(flags);
  if (!token) {
    console.error('错误: 还没有配置令牌。登录网页端，在「账户」里生成命令行令牌，然后运行: pages config --token <令牌>');
    process.exit(1);
  }

  const res = await fetch(`${baseUrl}/api/pages/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.error(`删除失败 (${res.status}): ${data.error || res.statusText}`);
    process.exit(1);
  }
  console.log(`已删除页面: ${id}`);
}

async function main() {
  const { positionals, flags } = parseArgs(process.argv.slice(2));
  const cmd = positionals[0];

  if (!cmd || cmd === 'help' || flags.help) {
    printHelp();
    return;
  }

  switch (cmd) {
    case 'config':
      await cmdConfig(flags);
      break;
    case 'upload':
    case 'push':
      await cmdUpload(positionals, flags);
      break;
    case 'list':
    case 'ls':
      await cmdList(flags);
      break;
    case 'pull':
    case 'get':
      await cmdPull(positionals, flags);
      break;
    case 'delete':
    case 'rm':
      await cmdDelete(positionals, flags);
      break;
    default:
      console.error(`未知命令: ${cmd}\n`);
      printHelp();
      process.exit(1);
  }
}

main().catch((err) => {
  console.error(err?.message || err);
  process.exit(1);
});
