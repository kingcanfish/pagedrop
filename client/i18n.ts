// A small dictionary-based i18n layer. English is the source language: the HTML
// and every t() call carry English text, and ZH maps that text to Chinese.
// The language follows the browser unless the visitor picked one explicitly.

import type { ApiErrorBody } from '../src/lib/api';

type Lang = 'zh' | 'en';

const LANG_KEY = 'pagedrop_lang';

function detect(): Lang {
  const saved = localStorage.getItem(LANG_KEY);
  if (saved === 'zh' || saved === 'en') return saved;
  return /^zh\b/i.test(navigator.language || '') ? 'zh' : 'en';
}

export const lang = detect();
export const locale = lang === 'zh' ? 'zh-CN' : 'en';

const ZH: Record<string, string> = {
  // Masthead and list
  'Site actions': '站点操作',
  'Appearance: follow system': '外观：跟随系统',
  'Appearance: light': '外观：浅色',
  'Appearance: dark': '外观：深色',
  'Switch language': '切换语言',
  CLI: '命令行',
  'Sign in': '登录',
  Account: '账户',
  'Publish page': '发布页面',
  'Search pages': '搜索页面',
  'Search by title, path or note': '搜索标题、路径或备注',
  'Filter by who can open it': '按可见性筛选',
  All: '全部',
  'Sort by': '排序方式',
  'Recently updated': '最近更新',
  Newest: '最新创建',
  Title: '标题',
  Size: '大小',
  'All pages': '全部页面',
  'Page preview': '页面预览',
  'Pagedrop: HTML page hosting on Cloudflare Workers.': 'Pagedrop，运行在 Cloudflare Workers 上的 HTML 页面托管。',
  '{count} page': '{count} 个页面',
  '{count} pages': '{count} 个页面',
  '{found} of {total}': '{total}中找到 {found} 个',
  'No matching pages': '没有找到匹配的页面',
  'No title, path or note contains “{query}”. Try another search.': '标题、路径和备注里都没有“{query}”。换个关键词试试。',
  'None of your pages has this setting: {setting}.': '没有可见性为“{setting}”的页面。',
  'No page matching “{query}” has this setting: {setting}.': '可见性为“{setting}”的页面里，没有匹配“{query}”的。',
  'No pages yet': '这里还没有页面',
  'Publish an HTML file and it gets a link you can share right away.': '发布一个 HTML 文件，它会立刻得到一个可以分享的链接。',
  'Publish from the command line': '用命令行发布',
  'Copy link': '复制链接',
  'Link copied': '链接已复制',
  Copied: '已复制',
  Open: '打开',
  Edit: '编辑',
  Delete: '删除',
  'Confirm delete': '确认删除',
  Note: '备注',
  Updated: '更新于',
  Created: '创建于',
  'Updated {when}': '更新于 {when}',
  'just now': '刚刚',
  "Couldn't load pages: {error}": '页面列表加载失败：{error}',
  'Deleted /{id}': '已删除 /{id}',
  "Couldn't delete: {error}": '删除失败：{error}',
  'Request failed ({status})': '请求失败（{status}）',

  // Editor
  Close: '关闭',
  'Edit page': '编辑页面',
  'Upload file': '上传文件',
  'Paste code': '粘贴代码',
  'Drop an .html file here, or click to choose': '把 .html 文件拖到这里，或点击选择',
  'Drop a new .html file to replace the content, or click to choose': '拖入新的 .html 文件来替换内容，或点击选择',
  'One HTML file, up to 20 MiB': '单个 HTML 文件，最大 20 MiB',
  '{size}. Click to choose a different file.': '{size}，点击可以换一个文件',
  'HTML code': 'HTML 代码',
  Path: '路径',
  'auto-generated': '留空则自动生成',
  'Letters, numbers, - and _': '字母、数字、- 和 _',
  "The path can't change after publishing": '发布后路径不能修改',
  "Defaults to the page's <title>": '留空则使用页面的 <title>',
  'Optional, shown only in the list': '可选，只显示在列表里',
  'Who can open it': '谁可以看',
  Everyone: '公开',
  'People with the link': '仅限分享链接',
  'Signed-in only': '仅登录可看',
  'Listed on the home page, and anyone can open it.': '显示在首页列表里，任何人都能打开。',
  'Not listed. Copy the share link after saving. Choosing another option later turns that link off for good.':
    '不显示在列表里。保存后复制分享链接发给别人；以后改成其他选项，这个链接就永久失效。',
  'Not listed. Opens only in a browser that is signed in to this site.': '不显示在列表里，只有登录本站后才能打开。',
  'This page was changed elsewhere. Who can open it: {setting}': '这个页面在别处被修改过，现在的可见性是：{setting}',
  'Replace the existing page if the path is taken': '路径已被占用时，替换原来的页面',
  Cancel: '取消',
  Publish: '发布',
  Save: '保存',
  'Publishing…': '正在发布…',
  'Saving…': '正在保存…',
  'Loading source…': '正在加载源码…',
  "Couldn't load the source: {error}": '源码加载失败：{error}',
  'Choose an HTML file first.': '先选择一个 HTML 文件。',
  'Paste some HTML first.': '先粘贴 HTML 代码。',
  'Saved /{id}': '已保存 /{id}',
  'Published /{id}': '已发布 /{id}',

  // Sign-in
  "Use this device's fingerprint, face or screen lock. Nothing to type.": '用这台设备的指纹、面容或系统密码登录，不需要输入任何密钥。',
  'Sign in with a passkey': '用通行密钥登录',
  'This site has no admin token yet, so nobody can sign in. Run this in the project directory and enter a long random string:':
    '这个站点还没有设置管理密钥，暂时无法登录。在项目目录运行下面的命令，设置一个足够长的随机字符串：',
  'Use the admin token instead': '改用管理密钥登录',
  "Enter the <code>ADMIN_TOKEN</code> you set when deploying. Add a passkey after signing in and you won't need it again.":
    '输入部署时设置的 <code>ADMIN_TOKEN</code>。登录后添加一个通行密钥，以后就不用再输入它。',
  'Admin token': '管理密钥',
  'Signed in': '已登录',
  'Signed in. Add a passkey under Account to skip the token next time.': '已登录。在“账户”里添加通行密钥，下次不用再输密钥',
  'Your session expired. Sign in again.': '登录已过期，请重新登录',
  'Signed out': '已退出登录',
  'This device already has a passkey for this site': '这台设备已经添加过通行密钥了',
  'Passkeys need HTTPS or localhost': '当前域名不能使用通行密钥，请通过 HTTPS 或 localhost 访问',
  'Passkey verification failed': '通行密钥验证失败',

  // Account
  Passkeys: '通行密钥',
  'Add passkey': '添加通行密钥',
  'Add a passkey to sign in with your fingerprint or face next time, without the admin token.':
    '添加一个通行密钥，下次用指纹或面容就能登录，不用再记管理密钥。',
  "This browser doesn't support passkeys.": '这个浏览器不支持通行密钥。',
  'Passkey added': '已添加通行密钥',
  'Passkey removed': '已移除通行密钥',
  Remove: '移除',
  'Confirm remove': '确认移除',
  'CLI tokens': '命令行令牌',
  'Separate tokens for the CLI and scripts. Revoke any of them at any time; if you lose one, revoke it and create another.':
    '给命令行或脚本用的独立令牌，可以随时撤销。忘了就撤销旧的，再生成一个新的。',
  'Token name': '令牌名称',
  'Name, e.g. MacBook': '名称，例如 MacBook',
  'Create token': '生成令牌',
  'This token is shown only once. Run this command in your terminal to save it:': '令牌只显示这一次。在终端运行下面的命令保存它：',
  'Copy command': '复制命令',
  'Command copied': '命令已复制',
  Revoke: '撤销',
  'Confirm revoke': '确认撤销',
  'Token revoked': '已撤销令牌',
  'No tokens yet.': '还没有令牌。',
  "Couldn't create token: {error}": '生成令牌失败：{error}',
  "Couldn't load account: {error}": '账户信息加载失败：{error}',
  'Sign out': '退出登录',
  'Added {when}, {used}': '{when}添加，{used}',
  'last used {when}': '上次使用 {when}',
  'never used': '还没用过',
  '{browser} on {device}': '{device} 上的 {browser}',
  Device: '设备',

  // Command-line help
  'Install the <code>pages</code> command from the Pagedrop project directory.': '在 Pagedrop 项目目录安装 <code>pages</code> 命令。',
  'Sign in, create a CLI token under Account, then save the site URL and token.': '登录后在“账户”里生成一个命令行令牌，然后保存站点地址和令牌。',
  'Publish a file. <code>--id</code> sets the path, <code>-f</code> replaces an existing page, <code>-o</code> opens it afterwards.':
    '发布一个文件。加 <code>--id</code> 指定路径，<code>-f</code> 替换已有页面，<code>-o</code> 发布后打开。',
  'List, download or delete pages.': '查看、取回或删除页面。',
  'Or skip the CLI and use curl:': '不想装命令行，也可以直接用 curl：',
  '<cli-token>': '<命令行令牌>',
  'Click to copy': '点击复制',
};

// The API answers in English; errors are translated by their stable code.
const ZH_ERRORS: Record<string, string> = {
  UNAUTHORIZED: '未登录或凭证无效，请先登录',
  FORBIDDEN: '此操作需要在网页端登录后进行，命令行令牌无权执行',
  INVALID_TOKEN: '管理密钥不正确',
  ADMIN_TOKEN_NOT_CONFIGURED: '服务端尚未配置 ADMIN_TOKEN。请运行 wrangler secret put ADMIN_TOKEN 后重试。',
  TOO_MANY_PASSKEYS: '通行密钥数量已达上限，请先移除不用的',
  CHALLENGE_EXPIRED: '验证已过期，请重试',
  PASSKEY_INVALID: '通行密钥验证失败',
  NO_PASSKEYS: '还没有添加通行密钥，请先用管理密钥登录',
  PASSKEY_UNKNOWN: '这个通行密钥不属于本站，或已被移除',
  LAST_PASSKEY: '这是最后一个通行密钥，且服务端没有配置 ADMIN_TOKEN，移除后将无法再登录',
  TOO_MANY_TOKENS: '命令行令牌数量已达上限，请先撤销不用的',
  NOT_FOUND: '找不到这个页面或条目',
  INVALID_JSON: '请求体 JSON 格式错误',
  UNSUPPORTED_MEDIA_TYPE: '不支持的 Content-Type',
  EMPTY_HTML: 'HTML 内容不能为空',
  PAYLOAD_TOO_LARGE: 'HTML 文件过大，最大支持 20 MiB',
  INVALID_ID: '路径只能包含字母、数字、- 和 _，以字母或数字开头，且不能是系统保留路径',
  INVALID_VISIBILITY: '可见性只能是 public、link 或 private',
  ID_EXISTS: '这个路径已被占用。要替换原来的页面，请勾选替换选项。',
  INTERNAL_ERROR: '服务器内部错误，请稍后重试',
};

/** Translate English source text, filling {name} placeholders from vars. */
export function t(text: string, vars?: Record<string, string | number>): string {
  const template = (lang === 'zh' && ZH[text]) || text;
  return vars ? template.replace(/\{(\w+)\}/g, (_, name: string) => String(vars[name] ?? '')) : template;
}

/** The message to show for a failed API response body. */
export function errorMessage(body: ApiErrorBody): string {
  return (lang === 'zh' && ZH_ERRORS[body.code ?? '']) || body.error || '';
}

/** Save the other language and reload, so every string is rendered afresh. */
export function switchLanguage(): void {
  localStorage.setItem(LANG_KEY, lang === 'zh' ? 'en' : 'zh');
  location.reload();
}

const normalize = (value: string) => value.replace(/\s+/g, ' ').trim();

/**
 * Translate the static markup in place. Text is matched three ways: whole
 * elements that mix text with <code>, single text nodes, and a few attributes.
 */
export function translateDocument(): void {
  if (lang === 'zh') {
    for (const node of document.querySelectorAll('body *:not(script, style, svg, svg *, pre, pre *)')) {
      const children = [...node.children];
      if (children.length && children.every((child) => child.tagName === 'CODE')) {
        const key = normalize(node.innerHTML);
        if (ZH[key]) node.innerHTML = ZH[key];
        continue;
      }
      for (const child of node.childNodes) {
        const text = child.nodeType === Node.TEXT_NODE ? (child.nodeValue ?? '') : '';
        const key = normalize(text);
        if (key && ZH[key]) child.nodeValue = text.replace(text.trim(), ZH[key]);
      }
      for (const attr of ['placeholder', 'aria-label', 'title']) {
        const value = node.getAttribute(attr);
        if (value && ZH[value]) node.setAttribute(attr, ZH[value]);
      }
    }
  }
  document.documentElement.setAttribute('data-i18n-ready', '');
}
