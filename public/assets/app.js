import { errorMessage, lang, locale, switchLanguage, t, translateDocument } from './i18n.js';

const THEME_KEY = 'pagedrop_theme';
const COUNT_KEY = 'pagedrop_page_count';
const PREVIEW_WIDTH = 1280;
const wideScreen = window.matchMedia('(min-width: 961px)');
const passkeysSupported = Boolean(window.PublicKeyCredential && navigator.credentials);

const $ = (id) => document.getElementById(id);

const state = {
  pages: [],
  loaded: false,
  search: '',
  sort: 'updated_desc',
  selectedId: null,
  auth: { authenticated: false, passkeys: 0, adminTokenConfigured: true },
  afterLogin: null,
  editor: { mode: 'create', id: null, tab: 'file', fileHtml: '', fileName: '' },
};

// ---- Small helpers ------------------------------------------------------------

async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(path, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  let data = {};
  try {
    data = await res.json();
  } catch {
    /* non-JSON error body */
  }
  if (!res.ok) {
    const err = new Error(errorMessage(data) || t('Request failed ({status})', { status: res.status }));
    err.status = res.status;
    err.code = data.code;
    throw err;
  }
  return data;
}

function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (value !== false && value != null) node.setAttribute(key, value === true ? '' : value);
  }
  for (const child of [].concat(children)) {
    if (child) node.append(child);
  }
  return node;
}

function toast(message, kind = 'info') {
  const node = el('div', { class: 'toast', 'data-kind': kind, text: message });
  $('toasts').append(node);
  setTimeout(() => node.remove(), kind === 'error' ? 5000 : 3000);
}

async function copyText(text, message = t('Copied')) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const area = el('textarea', { class: 'visually-hidden' });
    area.value = text;
    document.body.append(area);
    area.select();
    document.execCommand('copy');
    area.remove();
  }
  toast(message);
}

function pageUrl(id) {
  return `${location.origin}/${encodeURIComponent(id)}`;
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

const relativeTime = new Intl.RelativeTimeFormat(locale, { numeric: 'always' });

function countLabel(count) {
  return t(count === 1 ? '{count} page' : '{count} pages', { count });
}

function formatRelative(iso) {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  const seconds = Math.round((Date.now() - ts) / 1000);
  if (seconds < 60) return t('just now');
  if (seconds < 3600) return relativeTime.format(-Math.floor(seconds / 60), 'minute');
  if (seconds < 86400) return relativeTime.format(-Math.floor(seconds / 3600), 'hour');
  if (seconds < 2592000) return relativeTime.format(-Math.floor(seconds / 86400), 'day');
  return new Date(ts).toLocaleDateString(locale);
}

function formatExact(iso) {
  const ts = Date.parse(iso);
  return Number.isFinite(ts) ? new Date(ts).toLocaleString(locale) : '';
}

function showError(node, message) {
  node.textContent = message || '';
  node.classList.toggle('hidden', !message);
}

// ---- Theme --------------------------------------------------------------------

const THEME_LABELS = {
  auto: 'Appearance: follow system',
  light: 'Appearance: light',
  dark: 'Appearance: dark',
};

function currentTheme() {
  return document.documentElement.dataset.theme || 'auto';
}

function labelThemeButton() {
  const label = t(THEME_LABELS[currentTheme()]);
  $('themeBtn').setAttribute('aria-label', label);
  $('themeBtn').title = label;
  return label;
}

/** Step through follow system, light, dark. "auto" is stored as no choice at all. */
function cycleTheme() {
  const next = { auto: 'light', light: 'dark', dark: 'auto' }[currentTheme()];
  if (next === 'auto') {
    delete document.documentElement.dataset.theme;
    localStorage.removeItem(THEME_KEY);
  } else {
    document.documentElement.dataset.theme = next;
    localStorage.setItem(THEME_KEY, next);
  }
  toast(labelThemeButton());
}

// ---- Index --------------------------------------------------------------------

function visiblePages() {
  const q = state.search.trim().toLowerCase();
  const list = q
    ? state.pages.filter((p) =>
        [p.title, p.id, p.description || ''].some((v) => v.toLowerCase().includes(q))
      )
    : [...state.pages];

  const by = {
    updated_desc: (a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at),
    created_desc: (a, b) => Date.parse(b.created_at) - Date.parse(a.created_at),
    title_asc: (a, b) => a.title.localeCompare(b.title, locale),
    size_desc: (a, b) => (b.size || 0) - (a.size || 0),
  };
  return list.sort(by[state.sort]);
}

function pageActions(page) {
  const url = pageUrl(page.id);
  const actions = [
    el('button', {
      type: 'button',
      class: 'btn btn-quiet btn-small',
      text: t('Copy link'),
      onclick: () => copyText(url, t('Link copied')),
    }),
    el('a', {
      class: 'btn btn-quiet btn-small',
      href: url,
      target: '_blank',
      rel: 'noopener',
      text: t('Open'),
    }),
  ];
  if (state.auth.authenticated) {
    actions.push(
      el('button', {
        type: 'button',
        class: 'btn btn-quiet btn-small',
        text: t('Edit'),
        onclick: () => openEditor(page),
      }),
      confirmButton(t('Delete'), t('Confirm delete'), () => deletePage(page))
    );
  }
  return actions;
}

/** A destructive button that asks for a second click instead of a browser dialog. */
function confirmButton(label, confirmLabel, action) {
  let timer;
  const button = el('button', { type: 'button', class: 'btn btn-quiet btn-danger btn-small', text: label });
  const disarm = () => {
    clearTimeout(timer);
    button.removeAttribute('data-armed');
    button.textContent = label;
  };
  button.addEventListener('click', () => {
    if (button.hasAttribute('data-armed')) {
      disarm();
      action();
      return;
    }
    button.setAttribute('data-armed', '');
    button.textContent = confirmLabel;
    timer = setTimeout(disarm, 4000);
  });
  button.addEventListener('blur', disarm);
  return button;
}

function renderIndex() {
  const list = $('pageIndex');
  const items = visiblePages();
  list.replaceChildren();

  const searching = Boolean(state.search.trim());
  $('siteCount').textContent = !state.loaded
    ? ''
    : searching
      ? t('{found} of {total}', { found: items.length, total: countLabel(state.pages.length) })
      : countLabel(state.pages.length);

  $('workspace').toggleAttribute('data-empty', state.loaded && items.length === 0);
  $('notice').classList.toggle('hidden', !state.loaded || items.length > 0);

  if (state.loaded && items.length === 0) {
    if (searching) {
      $('noticeTitle').textContent = t('No matching pages');
      $('noticeText').textContent = t('No title, path or note contains “{query}”. Try another search.', {
        query: state.search.trim(),
      });
      $('noticeActions').classList.add('hidden');
    } else {
      $('noticeTitle').textContent = t('No pages yet');
      $('noticeText').textContent = t('Publish an HTML file and it gets a link you can share right away.');
      $('noticeActions').classList.remove('hidden');
    }
    renderPreview(null);
    return;
  }

  if (!items.some((p) => p.id === state.selectedId)) {
    state.selectedId = wideScreen.matches && items.length ? items[0].id : null;
  }

  for (const page of items) {
    const row = el(
      'li',
      {
        class: 'row',
        'data-id': page.id,
        'aria-current': page.id === state.selectedId ? 'true' : false,
      },
      [
        el('a', {
          class: 'row-title',
          href: pageUrl(page.id),
          target: '_blank',
          rel: 'noopener',
          text: page.title || page.id,
          onfocus: () => selectPage(page.id),
        }),
        el('span', { class: 'row-path', text: `/${page.id}`, title: `/${page.id}` }),
        el('span', { class: 'row-size', text: formatBytes(page.size) }),
        el('time', {
          class: 'row-time',
          datetime: page.updated_at,
          title: t('Updated {when}', { when: formatExact(page.updated_at) }),
          text: formatRelative(page.updated_at),
        }),
        page.description ? el('p', { class: 'row-desc', text: page.description }) : null,
        el('div', { class: 'row-actions' }, pageActions(page)),
      ]
    );
    list.append(row);
  }

  renderPreview(state.pages.find((p) => p.id === state.selectedId) || null);
}

function selectPage(id) {
  if (state.selectedId === id) return;
  state.selectedId = id;
  for (const row of $('pageIndex').children) {
    if (row.dataset.id === id) row.setAttribute('aria-current', 'true');
    else row.removeAttribute('aria-current');
  }
  renderPreview(state.pages.find((p) => p.id === id) || null);
}

/**
 * What to show while the list loads. The page count from the last visit decides,
 * so the layout that appears first is the one that stays: an empty site goes
 * straight to its empty state, and a first visit shows nothing until it knows.
 */
function renderPlaceholders() {
  const known = localStorage.getItem(COUNT_KEY);
  if (known === '0') {
    state.loaded = true;
    renderIndex();
    return;
  }
  const count = Number(known);
  if (!(count > 0)) return; // unknown: stay blank
  $('workspace').removeAttribute('data-pending');
  $('pageIndex').replaceChildren(
    ...Array.from({ length: Math.min(count, 8) }, () =>
      el('li', { class: 'row-placeholder', 'aria-hidden': 'true' })
    )
  );
}

// ---- Preview pane -------------------------------------------------------------

let previewedKey = '';

function renderPreview(page) {
  if (!page) {
    previewedKey = '';
    $('previewIframe').removeAttribute('src');
    return;
  }

  const url = pageUrl(page.id);
  $('previewPath').textContent = `${location.host}/${page.id}`;
  $('previewPath').href = url;
  $('previewActions').replaceChildren(...pageActions(page));

  const meta = [
    page.description ? [t('Note'), page.description, true] : null,
    [t('Size'), formatBytes(page.size)],
    [t('Updated'), formatExact(page.updated_at)],
    [t('Created'), formatExact(page.created_at)],
  ].filter(Boolean);
  $('previewMeta').replaceChildren(
    ...meta.map(([term, value, wide]) =>
      el('div', { class: wide ? 'meta-wide' : '' }, [el('dt', { text: term }), el('dd', { text: value })])
    )
  );

  // Only reload the frame when the page or its content actually changed.
  const key = `${page.id}@${page.updated_at}`;
  if (key !== previewedKey && wideScreen.matches) {
    previewedKey = key;
    $('previewIframe').src = url;
  }
  fitPreview();
}

/** Render the page at desktop width, then scale it down to fit the pane. */
function fitPreview() {
  const frame = $('previewFrame');
  const scale = frame.clientWidth / PREVIEW_WIDTH;
  if (!scale) return;
  const iframe = $('previewIframe');
  iframe.style.transform = `scale(${scale})`;
  iframe.style.height = `${frame.clientHeight / scale}px`;
}

// ---- Data ---------------------------------------------------------------------

async function loadPages({ quiet = false } = {}) {
  if (!quiet) renderPlaceholders();
  try {
    const data = await api('/api/pages');
    state.pages = Array.isArray(data.pages) ? data.pages : [];
    state.loaded = true;
    localStorage.setItem(COUNT_KEY, String(state.pages.length));
    $('workspace').removeAttribute('data-pending');
    renderIndex();
  } catch (err) {
    $('pageIndex').replaceChildren();
    $('workspace').setAttribute('data-pending', '');
    toast(t("Couldn't load pages: {error}", { error: err.message }), 'error');
  }
}

async function deletePage(page) {
  try {
    await api(`/api/pages/${encodeURIComponent(page.id)}`, { method: 'DELETE' });
    toast(t('Deleted /{id}', { id: page.id }));
    await loadPages({ quiet: true });
  } catch (err) {
    if (err.status === 401) return sessionExpired(() => deletePage(page));
    toast(t("Couldn't delete: {error}", { error: err.message }), 'error');
  }
}

// ---- Sign-in ------------------------------------------------------------------

function canUsePasskey() {
  return passkeysSupported && state.auth.passkeys > 0;
}

async function refreshAuth() {
  try {
    state.auth = await api('/api/auth/status');
  } catch {
    /* keep the previous state; the next action will surface the error */
  }
  $('accountBtn').textContent = state.auth.authenticated ? t('Account') : t('Sign in');
  if (state.loaded) renderIndex();
}

function requireLogin(then) {
  if (state.auth.authenticated) return then();
  state.afterLogin = then;
  startLogin();
}

function sessionExpired(retry) {
  state.auth.authenticated = false;
  $('accountBtn').textContent = t('Sign in');
  renderIndex();
  toast(t('Your session expired. Sign in again.'), 'error');
  state.afterLogin = retry || null;
  startLogin();
}

async function startLogin() {
  // With a passkey on file, one click goes straight to the system prompt.
  if (canUsePasskey()) {
    const ok = await passkeyLogin({ silent: true });
    if (ok) return;
  }
  openLoginDialog();
}

function openLoginDialog(errorMessage = '') {
  const passkey = canUsePasskey();
  const tokenReady = state.auth.adminTokenConfigured;
  $('loginPasskey').classList.toggle('hidden', !passkey);
  $('loginSetup').classList.toggle('hidden', passkey || tokenReady);
  $('tokenLogin').classList.toggle('hidden', !tokenReady);
  $('tokenLogin').toggleAttribute('data-only', !passkey);
  $('tokenLogin').open = !passkey;
  $('tokenLead').classList.toggle('hidden', passkey);
  $('tokenInput').value = '';
  showError($('loginError'), errorMessage);
  if (!$('loginDialog').open) $('loginDialog').showModal();
  if (!passkey && tokenReady) $('tokenInput').focus();
}

async function finishLogin(method) {
  await refreshAuth();
  $('loginDialog').close();
  const pending = state.afterLogin;
  state.afterLogin = null;

  const shouldInvite = method === 'token' && passkeysSupported && state.auth.passkeys === 0;
  if (pending) {
    toast(shouldInvite ? t('Signed in. Add a passkey under Account to skip the token next time.') : t('Signed in'));
    pending();
  } else if (shouldInvite) {
    openAccount();
  } else {
    toast(t('Signed in'));
  }
}

async function tokenLogin(event) {
  event.preventDefault();
  const token = $('tokenInput').value.trim();
  if (!token) return;
  $('tokenSubmit').disabled = true;
  showError($('loginError'), '');
  try {
    await api('/api/auth/login', { method: 'POST', body: { token } });
    await finishLogin('token');
  } catch (err) {
    showError($('loginError'), err.message);
  } finally {
    $('tokenSubmit').disabled = false;
  }
}

// ---- Passkeys (WebAuthn) ------------------------------------------------------

function toBuffer(base64url) {
  const b64 = base64url.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

function toBase64Url(buffer) {
  let bin = '';
  for (const byte of new Uint8Array(buffer)) bin += String.fromCharCode(byte);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function passkeyErrorMessage(err) {
  if (err?.name === 'NotAllowedError') return '';
  if (err?.name === 'InvalidStateError') return t('This device already has a passkey for this site');
  if (err?.name === 'SecurityError') return t('Passkeys need HTTPS or localhost');
  return err?.message || t('Passkey verification failed');
}

async function passkeyLogin({ silent = false } = {}) {
  $('passkeyLoginBtn').disabled = true;
  try {
    const options = await api('/api/auth/passkey/login/options', { method: 'POST' });
    const credential = await navigator.credentials.get({
      publicKey: {
        ...options,
        challenge: toBuffer(options.challenge),
        allowCredentials: (options.allowCredentials || []).map((c) => ({ ...c, id: toBuffer(c.id) })),
      },
    });
    const r = credential.response;
    await api('/api/auth/passkey/login/verify', {
      method: 'POST',
      body: {
        response: {
          id: credential.id,
          rawId: toBase64Url(credential.rawId),
          type: credential.type,
          clientExtensionResults: credential.getClientExtensionResults(),
          response: {
            clientDataJSON: toBase64Url(r.clientDataJSON),
            authenticatorData: toBase64Url(r.authenticatorData),
            signature: toBase64Url(r.signature),
            userHandle: r.userHandle ? toBase64Url(r.userHandle) : undefined,
          },
        },
      },
    });
    await finishLogin('passkey');
    return true;
  } catch (err) {
    const message = passkeyErrorMessage(err);
    if (silent) {
      // Cancelled or failed: fall back to the dialog, which also offers the token.
      if (message) openLoginDialog(message);
    } else {
      showError($('loginError'), message);
    }
    return false;
  } finally {
    $('passkeyLoginBtn').disabled = false;
  }
}

function deviceName() {
  const ua = navigator.userAgent;
  const device = /iPhone/.test(ua)
    ? 'iPhone'
    : /iPad/.test(ua)
      ? 'iPad'
      : /Android/.test(ua)
        ? 'Android'
        : /Mac/.test(ua)
          ? 'Mac'
          : /Windows/.test(ua)
            ? 'Windows'
            : /Linux/.test(ua)
              ? 'Linux'
              : t('Device');
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /Firefox\//.test(ua)
      ? 'Firefox'
      : /Chrome\//.test(ua)
        ? 'Chrome'
        : /Safari\//.test(ua)
          ? 'Safari'
          : '';
  return browser ? t('{browser} on {device}', { browser, device }) : device;
}

async function addPasskey() {
  $('addPasskeyBtn').disabled = true;
  try {
    const options = await api('/api/auth/passkey/register/options', { method: 'POST' });
    const credential = await navigator.credentials.create({
      publicKey: {
        ...options,
        challenge: toBuffer(options.challenge),
        user: { ...options.user, id: toBuffer(options.user.id) },
        excludeCredentials: (options.excludeCredentials || []).map((c) => ({ ...c, id: toBuffer(c.id) })),
      },
    });
    const r = credential.response;
    await api('/api/auth/passkey/register/verify', {
      method: 'POST',
      body: {
        name: deviceName(),
        response: {
          id: credential.id,
          rawId: toBase64Url(credential.rawId),
          type: credential.type,
          clientExtensionResults: credential.getClientExtensionResults(),
          response: {
            clientDataJSON: toBase64Url(r.clientDataJSON),
            attestationObject: toBase64Url(r.attestationObject),
            transports: typeof r.getTransports === 'function' ? r.getTransports() : undefined,
          },
        },
      },
    });
    toast(t('Passkey added'));
    await refreshAuth();
    await loadAccount();
  } catch (err) {
    if (err.status === 401) return sessionExpired();
    const message = passkeyErrorMessage(err);
    if (message) toast(message, 'error');
  } finally {
    $('addPasskeyBtn').disabled = false;
  }
}

// ---- Account dialog -----------------------------------------------------------

function credentialItem(name, detail, removeLabel, confirmLabel, onRemove) {
  return el('li', {}, [
    el('span', { class: 'credential-name' }, [name, el('span', { class: 'credential-detail', text: detail })]),
    confirmButton(removeLabel, confirmLabel, onRemove),
  ]);
}

function usageDetail(item) {
  const used = item.last_used_at ? t('last used {when}', { when: formatRelative(item.last_used_at) })
    : t('never used');
  return t('Added {when}, {used}', { when: formatRelative(item.created_at), used });
}

async function loadAccount() {
  $('addPasskeyBtn').classList.toggle('hidden', !passkeysSupported);
  $('passkeyUnsupported').classList.toggle('hidden', passkeysSupported);
  try {
    const [{ passkeys }, { tokens }] = await Promise.all([
      api('/api/auth/passkeys'),
      api('/api/tokens'),
    ]);
    $('passkeyInvite').classList.toggle('hidden', !passkeysSupported || passkeys.length > 0);
    $('passkeyList').replaceChildren(
      ...passkeys.map((p) =>
        credentialItem(p.name, usageDetail(p), t('Remove'), t('Confirm remove'), () => removeCredential('passkey', p.id))
      )
    );
    $('tokenList').replaceChildren(
      ...(tokens.length
        ? tokens.map((token) =>
            credentialItem(
              token.name,
              `${token.hint} · ${usageDetail(token)}`,
              t('Revoke'),
              t('Confirm revoke'),
              () =>
              removeCredential('token', token.id)
            )
          )
        : [el('li', { class: 'credential-empty', text: t('No tokens yet.') })])
    );
  } catch (err) {
    if (err.status === 401) {
      $('accountDialog').close();
      return sessionExpired(openAccount);
    }
    toast(t("Couldn't load account: {error}", { error: err.message }), 'error');
  }
}

async function removeCredential(kind, id) {
  const path = kind === 'passkey' ? '/api/auth/passkeys/' : '/api/tokens/';
  try {
    await api(path + encodeURIComponent(id), { method: 'DELETE' });
    toast(kind === 'passkey' ? t('Passkey removed') : t('Token revoked'));
    await refreshAuth();
    await loadAccount();
  } catch (err) {
    toast(err.message, 'error');
  }
}

async function createToken(event) {
  event.preventDefault();
  try {
    const { token } = await api('/api/tokens', {
      method: 'POST',
      body: { name: $('tokenNameInput').value.trim() },
    });
    $('tokenNameInput').value = '';
    $('tokenRevealCode').textContent = `pages config --url ${location.origin} --token ${token}`;
    $('tokenReveal').classList.remove('hidden');
    await loadAccount();
  } catch (err) {
    toast(t("Couldn't create token: {error}", { error: err.message }), 'error');
  }
}

function openAccount() {
  $('tokenReveal').classList.add('hidden');
  $('tokenRevealCode').textContent = '';
  $('accountDialog').showModal();
  loadAccount();
}

async function logout() {
  try {
    await api('/api/auth/logout', { method: 'POST' });
  } catch {
    /* the cookie is cleared server-side on a best-effort basis */
  }
  $('accountDialog').close();
  await refreshAuth();
  toast(t('Signed out'));
}

// ---- Editor (publish / edit) --------------------------------------------------

function setEditorTab(tab) {
  state.editor.tab = tab;
  $('tabFile').setAttribute('aria-selected', String(tab === 'file'));
  $('tabCode').setAttribute('aria-selected', String(tab === 'code'));
  $('filePanel').classList.toggle('hidden', tab !== 'file');
  $('codePanel').classList.toggle('hidden', tab !== 'code');
}

function resetDropzone(editing) {
  state.editor.fileHtml = '';
  state.editor.fileName = '';
  $('fileInput').value = '';
  $('dropzone').removeAttribute('data-filled');
  $('dropzoneTitle').textContent = editing
    ? t('Drop a new .html file to replace the content, or click to choose')
    : t('Drop an .html file here, or click to choose');
  $('dropzoneMeta').textContent = t('One HTML file, up to 20 MiB');
}

async function pickFile(file) {
  if (!file) return;
  state.editor.fileHtml = await file.text();
  state.editor.fileName = file.name;
  $('dropzone').setAttribute('data-filled', '');
  $('dropzoneTitle').textContent = file.name;
  $('dropzoneMeta').textContent = t('{size}. Click to choose a different file.', { size: formatBytes(file.size) });
  showError($('editorError'), '');
}

function openEditor(page = null) {
  if (!state.auth.authenticated) return requireLogin(() => openEditor(page));

  const editing = Boolean(page);
  state.editor.mode = editing ? 'edit' : 'create';
  state.editor.id = editing ? page.id : null;

  $('editorTitle').textContent = editing ? t('Edit page') : t('Publish page');
  $('editorSubmit').textContent = editing ? t('Save') : t('Publish');
  $('editorSubmit').disabled = false;
  $('titleInput').value = editing ? page.title || '' : '';
  $('idInput').value = editing ? page.id : '';
  $('idInput').disabled = editing;
  $('idHint').textContent = editing ? t("The path can't change after publishing") : t('Letters, numbers, - and _');
  $('descInput').value = editing ? page.description || '' : '';
  $('htmlInput').value = '';
  $('overwriteInput').checked = false;
  $('overwriteRow').classList.toggle('hidden', editing);
  showError($('editorError'), '');
  resetDropzone(editing);
  setEditorTab(editing ? 'code' : 'file');
  $('editorDialog').showModal();

  if (editing) loadSource(page.id);
}

async function loadSource(id) {
  $('htmlInput').disabled = true;
  $('htmlInput').placeholder = t('Loading source…');
  $('editorSubmit').disabled = true;
  try {
    const data = await api(`/api/pages/${encodeURIComponent(id)}`);
    if (state.editor.id === id) $('htmlInput').value = data.html ?? '';
  } catch (err) {
    showError($('editorError'), t("Couldn't load the source: {error}", { error: err.message }));
  } finally {
    $('htmlInput').disabled = false;
    $('htmlInput').placeholder = '<!doctype html>\n<html>\n  …\n</html>';
    $('editorSubmit').disabled = false;
  }
}

async function submitEditor(event) {
  event.preventDefault();
  const { mode, id, tab, fileHtml, fileName } = state.editor;
  const editing = mode === 'edit';
  const html = tab === 'file' ? fileHtml : $('htmlInput').value;

  if (!html.trim()) {
    showError($('editorError'), tab === 'file' ? t('Choose an HTML file first.') : t('Paste some HTML first.'));
    return;
  }

  const submit = $('editorSubmit');
  const label = submit.textContent;
  submit.disabled = true;
  submit.textContent = editing ? t('Saving…') : t('Publishing…');
  showError($('editorError'), '');

  try {
    const common = {
      title: $('titleInput').value.trim(),
      description: $('descInput').value.trim(),
      html,
      filename: tab === 'file' ? fileName : undefined,
    };
    const data = editing
      ? await api(`/api/pages/${encodeURIComponent(id)}`, { method: 'PUT', body: common })
      : await api('/api/pages', {
          method: 'POST',
          body: {
            ...common,
            title: common.title || undefined,
            id: $('idInput').value.trim() || undefined,
            overwrite: $('overwriteInput').checked,
          },
        });

    $('editorDialog').close();
    state.search = '';
    $('searchInput').value = '';
    state.selectedId = data.page.id;
    await loadPages({ quiet: true });
    $('pageIndex').querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' });
    toast(editing ? t('Saved /{id}', { id: data.page.id }) : t('Published /{id}', { id: data.page.id }));
  } catch (err) {
    if (err.status === 401) {
      $('editorDialog').close();
      return sessionExpired();
    }
    showError($('editorError'), err.message);
  } finally {
    submit.disabled = false;
    submit.textContent = label;
  }
}

// ---- Command-line help --------------------------------------------------------

function openCli() {
  const origin = location.origin;
  $('cliConfigCode').textContent = `pages config --url ${origin} --token ${t('<cli-token>')}`;
  $('cliCurlCode').textContent = [
    `curl -X POST ${origin}/api/pages \\`,
    `  -H "Authorization: Bearer ${t('<cli-token>')}" \\`,
    '  -F "file=@./index.html" \\',
    '  -F "id=my-demo"',
  ].join('\n');
  $('cliDialog').showModal();
}

// ---- Wiring -------------------------------------------------------------------

function bindEvents() {
  $('themeBtn').addEventListener('click', cycleTheme);
  $('langBtn').addEventListener('click', switchLanguage);
  $('cliBtn').addEventListener('click', openCli);
  $('noticeCliBtn').addEventListener('click', openCli);
  $('publishBtn').addEventListener('click', () => openEditor());
  $('noticePublishBtn').addEventListener('click', () => openEditor());
  $('accountBtn').addEventListener('click', () =>
    state.auth.authenticated ? openAccount() : startLogin()
  );

  $('searchInput').addEventListener('input', (e) => {
    state.search = e.target.value;
    renderIndex();
  });

  for (const option of document.querySelectorAll('.sort-option')) {
    option.addEventListener('click', () => {
      state.sort = option.dataset.sort;
      for (const other of document.querySelectorAll('.sort-option')) {
        other.setAttribute('aria-pressed', String(other === option));
      }
      renderIndex();
    });
  }

  // Pointing at a row previews it; a short dwell keeps a pass-through from reloading the frame.
  let hoverTimer;
  $('pageIndex').addEventListener('mouseover', (e) => {
    const row = e.target.closest('.row');
    if (!row || !wideScreen.matches) return;
    clearTimeout(hoverTimer);
    hoverTimer = setTimeout(() => selectPage(row.dataset.id), 140);
  });
  $('pageIndex').addEventListener('mouseleave', () => clearTimeout(hoverTimer));
  $('pageIndex').addEventListener('click', (e) => {
    const row = e.target.closest('.row');
    if (row && !e.target.closest('a, button')) selectPage(row.dataset.id);
  });

  new ResizeObserver(fitPreview).observe($('previewFrame'));
  wideScreen.addEventListener('change', () => {
    previewedKey = '';
    renderIndex();
  });

  // Dialogs: explicit close buttons, plus a click on the backdrop.
  for (const dialog of document.querySelectorAll('dialog')) {
    dialog.addEventListener('click', (e) => {
      if (e.target === dialog || e.target.closest('[data-close]')) dialog.close();
    });
  }
  $('loginDialog').addEventListener('close', () => {
    if (!state.auth.authenticated) state.afterLogin = null;
  });

  for (const snippet of document.querySelectorAll('.snippet')) {
    snippet.title = t('Click to copy');
    snippet.addEventListener('click', () => copyText(snippet.textContent, t('Copied')));
  }

  $('passkeyLoginBtn').addEventListener('click', () => passkeyLogin());
  $('tokenForm').addEventListener('submit', tokenLogin);
  $('addPasskeyBtn').addEventListener('click', addPasskey);
  $('tokenCreateForm').addEventListener('submit', createToken);
  $('tokenRevealCopy').addEventListener('click', () =>
    copyText($('tokenRevealCode').textContent, t('Command copied'))
  );
  $('logoutBtn').addEventListener('click', logout);

  $('tabFile').addEventListener('click', () => setEditorTab('file'));
  $('tabCode').addEventListener('click', () => setEditorTab('code'));
  $('dropzone').addEventListener('click', () => $('fileInput').click());
  $('fileInput').addEventListener('change', (e) => pickFile(e.target.files?.[0]));
  $('dropzone').addEventListener('dragover', (e) => {
    e.preventDefault();
    $('dropzone').setAttribute('data-over', '');
  });
  $('dropzone').addEventListener('dragleave', () => $('dropzone').removeAttribute('data-over'));
  $('dropzone').addEventListener('drop', (e) => {
    e.preventDefault();
    $('dropzone').removeAttribute('data-over');
    pickFile(e.dataTransfer?.files?.[0]);
  });
  $('editorForm').addEventListener('submit', submitEditor);
}

async function init() {
  translateDocument();
  // The button names the language it switches to.
  $('langBtn').textContent = lang === 'zh' ? 'English' : '中文';
  labelThemeButton();
  $('siteName').textContent = location.host;
  $('pathPrefix').textContent = `${location.host}/`;
  document.title = location.host;
  bindEvents();
  await Promise.all([loadPages(), refreshAuth()]);
}

init();
