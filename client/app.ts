import type {
  ApiErrorBody,
  AuthStatus,
  CredentialInfo,
  PageListResponse,
  PageResponse,
  PageWithUrl,
  PageWriteRequest,
  PageWriteResponse,
  PasskeyListResponse,
  TokenCreateResponse,
  TokenListResponse,
  Visibility,
} from '../src/lib/api';
import { errorMessage, lang, locale, switchLanguage, t, translateDocument } from './i18n';

const THEME_KEY = 'pagedrop_theme';
const COUNT_KEY = 'pagedrop_page_count';
const PREVIEW_WIDTH = 1280;
const PREVIEW_TIMEOUT = 5000;
const wideScreen = window.matchMedia('(min-width: 961px)');
const passkeysSupported = Boolean(window.PublicKeyCredential && navigator.credentials);

/** Elements index.html provides, so a mistyped id or wrong element type fails typecheck. */
interface Elements {
  accountBtn: HTMLButtonElement;
  accountDialog: HTMLDialogElement;
  addPasskeyBtn: HTMLButtonElement;
  cliBtn: HTMLButtonElement;
  cliConfigCode: HTMLElement;
  cliCurlCode: HTMLElement;
  cliDialog: HTMLDialogElement;
  codePanel: HTMLElement;
  descInput: HTMLInputElement;
  dropzone: HTMLButtonElement;
  dropzoneMeta: HTMLElement;
  dropzoneTitle: HTMLElement;
  editorDialog: HTMLDialogElement;
  editorError: HTMLElement;
  editorForm: HTMLFormElement;
  editorSubmit: HTMLButtonElement;
  editorTitle: HTMLElement;
  fileInput: HTMLInputElement;
  filePanel: HTMLElement;
  htmlInput: HTMLTextAreaElement;
  idHint: HTMLElement;
  idInput: HTMLInputElement;
  langBtn: HTMLButtonElement;
  loginDialog: HTMLDialogElement;
  loginError: HTMLElement;
  loginPasskey: HTMLElement;
  loginSetup: HTMLElement;
  logoutBtn: HTMLButtonElement;
  notice: HTMLElement;
  noticeActions: HTMLElement;
  noticeCliBtn: HTMLButtonElement;
  noticePublishBtn: HTMLButtonElement;
  noticeText: HTMLElement;
  noticeTitle: HTMLElement;
  overwriteInput: HTMLInputElement;
  overwriteRow: HTMLElement;
  pageIndex: HTMLElement;
  passkeyInvite: HTMLElement;
  passkeyList: HTMLElement;
  passkeyLoginBtn: HTMLButtonElement;
  passkeyUnsupported: HTMLElement;
  pathPrefix: HTMLElement;
  previewActions: HTMLElement;
  previewFrame: HTMLElement;
  previewIframe: HTMLIFrameElement;
  previewMeta: HTMLElement;
  previewPath: HTMLAnchorElement;
  publishBtn: HTMLButtonElement;
  searchInput: HTMLInputElement;
  siteCount: HTMLElement;
  siteName: HTMLElement;
  tabCode: HTMLButtonElement;
  tabFile: HTMLButtonElement;
  themeBtn: HTMLButtonElement;
  titleInput: HTMLInputElement;
  toasts: HTMLElement;
  tokenCreateForm: HTMLFormElement;
  tokenForm: HTMLFormElement;
  tokenInput: HTMLInputElement;
  tokenLead: HTMLElement;
  tokenList: HTMLElement;
  tokenLogin: HTMLDetailsElement;
  tokenNameInput: HTMLInputElement;
  tokenReveal: HTMLElement;
  tokenRevealCode: HTMLElement;
  tokenRevealCopy: HTMLButtonElement;
  tokenSubmit: HTMLButtonElement;
  visibilityField: HTMLFieldSetElement;
  visibilityFilter: HTMLElement;
  visibilityHint: HTMLElement;
  workspace: HTMLElement;
}

const $ = <K extends keyof Elements>(id: K) => document.getElementById(id) as Elements[K];

type Sort = 'updated_desc' | 'created_desc' | 'title_asc' | 'size_desc';
type EditorTab = 'file' | 'code';
type Filter = Visibility | 'all';

interface State {
  pages: PageWithUrl[];
  loaded: boolean;
  search: string;
  filter: Filter;
  sort: Sort;
  selectedId: string | null;
  auth: AuthStatus;
  afterLogin: (() => void) | null;
  editor: {
    mode: 'create' | 'edit';
    id: string | null;
    tab: EditorTab;
    fileHtml: string;
    fileName: string;
    /** The user picked a visibility, rather than leaving the one the editor filled in. */
    visibilityPicked: boolean;
  };
}

const state: State = {
  pages: [],
  loaded: false,
  search: '',
  filter: 'all',
  sort: 'updated_desc',
  selectedId: null,
  auth: { authenticated: false, method: null, passkeys: 0, adminTokenConfigured: true },
  afterLogin: null,
  editor: { mode: 'create', id: null, tab: 'file', fileHtml: '', fileName: '', visibilityPicked: false },
};

// ---- Small helpers ------------------------------------------------------------

class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string
  ) {
    super(message);
  }
}

const isUnauthorized = (err: unknown) => err instanceof ApiError && err.status === 401;
const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** Call the JSON API. T is the success body, as declared in src/lib/api.ts. */
async function api<T = unknown>(
  path: string,
  { method = 'GET', body }: { method?: string; body?: unknown } = {}
): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  let data: unknown = {};
  try {
    data = await res.json();
  } catch {
    /* non-JSON error body */
  }
  if (!res.ok) {
    const error = (data ?? {}) as ApiErrorBody;
    const message = errorMessage(error) || t('Request failed ({status})', { status: res.status });
    throw new ApiError(message, res.status, error.code);
  }
  return data as T;
}

type Child = Node | string | null;
type Props = Record<string, string | boolean | null | undefined | (() => void)>;

/** Create an element: "class" and "text" are shorthands, "on…" adds a listener. */
function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Props = {},
  children: Child[] = []
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === false || value == null) continue;
    if (typeof value === 'function') node.addEventListener(key.slice(2), value);
    else if (key === 'class') node.className = String(value);
    else if (key === 'text') node.textContent = String(value);
    else node.setAttribute(key, value === true ? '' : value);
  }
  for (const child of children) {
    if (child) node.append(child);
  }
  return node;
}

function toast(message: string, kind: 'info' | 'error' = 'info'): void {
  const node = el('div', { class: 'toast', 'data-kind': kind, text: message });
  $('toasts').append(node);
  setTimeout(() => node.remove(), kind === 'error' ? 5000 : 3000);
}

async function copyText(text: string, message = t('Copied')): Promise<void> {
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

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

const relativeTime = new Intl.RelativeTimeFormat(locale, { numeric: 'always' });

function countLabel(count: number): string {
  return t(count === 1 ? '{count} page' : '{count} pages', { count });
}

function formatRelative(iso: string): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  const seconds = Math.round((Date.now() - ts) / 1000);
  if (seconds < 60) return t('just now');
  if (seconds < 3600) return relativeTime.format(-Math.floor(seconds / 60), 'minute');
  if (seconds < 86400) return relativeTime.format(-Math.floor(seconds / 3600), 'hour');
  if (seconds < 2592000) return relativeTime.format(-Math.floor(seconds / 86400), 'day');
  return new Date(ts).toLocaleDateString(locale);
}

function formatExact(iso: string): string {
  const ts = Date.parse(iso);
  return Number.isFinite(ts) ? new Date(ts).toLocaleString(locale) : '';
}

function showError(node: HTMLElement, message: string): void {
  node.textContent = message;
  node.classList.toggle('hidden', !message);
}

// ---- Theme --------------------------------------------------------------------

type Theme = 'auto' | 'light' | 'dark';

const THEME_LABELS: Record<Theme, string> = {
  auto: 'Appearance: follow system',
  light: 'Appearance: light',
  dark: 'Appearance: dark',
};

function currentTheme(): Theme {
  const { theme } = document.documentElement.dataset;
  return theme === 'light' || theme === 'dark' ? theme : 'auto';
}

function labelThemeButton(): string {
  const label = t(THEME_LABELS[currentTheme()]);
  $('themeBtn').setAttribute('aria-label', label);
  $('themeBtn').title = label;
  return label;
}

/** Step through follow system, light, dark. "auto" is stored as no choice at all. */
const NEXT_THEME: Record<Theme, Theme> = { auto: 'light', light: 'dark', dark: 'auto' };

function cycleTheme(): void {
  const next = NEXT_THEME[currentTheme()];
  if (next === 'auto') {
    delete document.documentElement.dataset.theme;
    localStorage.removeItem(THEME_KEY);
  } else {
    document.documentElement.dataset.theme = next;
    localStorage.setItem(THEME_KEY, next);
  }
  toast(labelThemeButton());
}

// ---- Visibility ---------------------------------------------------------------

/** Labels match the options in index.html. */
const VISIBILITY: Record<Visibility, { label: string; hint: string }> = {
  public: {
    label: 'Everyone',
    hint: 'Listed on the home page, and anyone can open it.',
  },
  link: {
    label: 'People with the link',
    hint: 'Not listed. Copy the share link after saving. Choosing another option later turns that link off for good.',
  },
  private: {
    label: 'Signed-in only',
    hint: 'Not listed. Opens only in a browser that is signed in to this site.',
  },
};

const visibilityInputs = () => [...$('visibilityField').querySelectorAll('input')];

function chosenVisibility(): Visibility {
  return (visibilityInputs().find((input) => input.checked)?.value ?? 'public') as Visibility;
}

function setVisibility(value: Visibility): void {
  for (const input of visibilityInputs()) input.checked = input.value === value;
  $('visibilityHint').textContent = t(VISIBILITY[value].hint);
}

/** Show a page's current setting, unless the user has already picked one. */
function suggestVisibility(value: Visibility): void {
  if (!state.editor.visibilityPicked) setVisibility(value);
}

/** Replacing a page keeps its setting by default, so show that one. */
function matchReplacedPage(): void {
  if (state.editor.mode !== 'create' || !$('overwriteInput').checked) return;
  const id = $('idInput').value.trim();
  const replaced = state.pages.find((p) => p.id === id);
  if (replaced) suggestVisibility(replaced.visibility);
}

/**
 * The visibility to save. A setting the user didn't pick may be out of date, so it
 * is left to the server, which keeps the page's own. "Private" is always sent: it
 * can only close a page, and content shown as private must not end up public.
 */
function visibilityToSave(): Visibility | undefined {
  const shown = chosenVisibility();
  return state.editor.visibilityPicked || shown === 'private' ? shown : undefined;
}

// ---- Index --------------------------------------------------------------------

function visiblePages(): PageWithUrl[] {
  const q = state.search.trim().toLowerCase();
  const list = state.pages.filter(
    (p) =>
      (state.filter === 'all' || p.visibility === state.filter) &&
      [p.title, p.id, p.description || ''].some((v) => v.toLowerCase().includes(q))
  );

  const by: Record<Sort, (a: PageWithUrl, b: PageWithUrl) => number> = {
    updated_desc: (a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at),
    created_desc: (a, b) => Date.parse(b.created_at) - Date.parse(a.created_at),
    title_asc: (a, b) => a.title.localeCompare(b.title, locale),
    size_desc: (a, b) => (b.size || 0) - (a.size || 0),
  };
  return list.sort(by[state.sort]);
}

function pageActions(page: PageWithUrl): HTMLElement[] {
  const { url } = page;
  const actions: HTMLElement[] = [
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
function confirmButton(label: string, confirmLabel: string, action: () => void): HTMLButtonElement {
  let timer: number | undefined;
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
    timer = window.setTimeout(disarm, 4000);
  });
  button.addEventListener('blur', disarm);
  return button;
}

/** Mark one button of a group as the current choice. */
function pressOne(buttons: Iterable<HTMLElement>, isPressed: (button: HTMLElement) => boolean): void {
  for (const button of buttons) button.setAttribute('aria-pressed', String(isPressed(button)));
}

function setFilter(filter: Filter): void {
  state.filter = filter;
  pressOne($('visibilityFilter').querySelectorAll('button'), (b) => b.dataset.filter === filter);
}

/** Why nothing is listed although the site has pages. */
function noMatchText(): string {
  const query = state.search.trim();
  if (state.filter === 'all') {
    return t('No title, path or note contains “{query}”. Try another search.', { query });
  }
  const setting = t(VISIBILITY[state.filter].label);
  return query
    ? t('No page matching “{query}” has this setting: {setting}.', { query, setting })
    : t('None of your pages has this setting: {setting}.', { setting });
}

function renderIndex(): void {
  // Visitors only ever see public pages, so there is nothing for them to filter.
  $('visibilityFilter').classList.toggle('hidden', !state.auth.authenticated);
  if (!state.auth.authenticated) setFilter('all');

  const list = $('pageIndex');
  const items = visiblePages();
  list.replaceChildren();

  const narrowed = Boolean(state.search.trim()) || state.filter !== 'all';
  const total = countLabel(state.pages.length);
  const count = $('siteCount');
  count.textContent = !state.loaded ? '' : narrowed ? `${items.length} / ${state.pages.length}` : total;
  count.title = narrowed ? t('{found} of {total}', { found: items.length, total }) : '';
  count.dataset.total = total; // the badge keeps this width, see styles.css

  $('workspace').toggleAttribute('data-empty', state.loaded && items.length === 0);
  $('notice').classList.toggle('hidden', !state.loaded || items.length > 0);

  if (state.loaded && items.length === 0) {
    if (narrowed && state.pages.length > 0) {
      $('noticeTitle').textContent = t('No matching pages');
      $('noticeText').textContent = noMatchText();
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
        el('div', { class: 'row-head' }, [
          el('a', {
            class: 'row-title',
            href: page.url,
            target: '_blank',
            rel: 'noopener',
            text: page.title || page.id,
            onfocus: () => selectPage(page.id),
          }),
          el('span', {
            class: 'row-badge',
            'data-visibility': page.visibility,
            title: t(VISIBILITY[page.visibility].hint),
            text: t(VISIBILITY[page.visibility].label),
          }),
        ]),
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

function selectPage(id: string): void {
  if (state.selectedId === id) return;
  state.selectedId = id;
  for (const row of $('pageIndex').querySelectorAll<HTMLElement>('.row')) {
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
function renderPlaceholders(): void {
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
let revealTimer: number | undefined;

/** Load a page behind the placeholder; a slow one is shown as far as it got. */
function loadPreview(url: string): void {
  clearTimeout(revealTimer);
  $('previewFrame').setAttribute('aria-busy', 'true');
  $('previewIframe').src = url;
  revealTimer = window.setTimeout(revealPreview, PREVIEW_TIMEOUT);
}

function revealPreview(): void {
  clearTimeout(revealTimer);
  $('previewFrame').setAttribute('aria-busy', 'false');
}

function renderPreview(page: PageWithUrl | null): void {
  if (!page) {
    previewedKey = '';
    clearTimeout(revealTimer);
    $('previewFrame').setAttribute('aria-busy', 'true');
    $('previewIframe').removeAttribute('src');
    return;
  }

  const { url } = page;
  $('previewPath').textContent = `${location.host}/${page.id}`;
  $('previewPath').href = url;
  $('previewActions').replaceChildren(...pageActions(page));

  const meta: { term: string; value: string; wide?: boolean }[] = [
    { term: t('Who can open it'), value: t(VISIBILITY[page.visibility].label) },
    { term: t('Size'), value: formatBytes(page.size) },
    { term: t('Updated'), value: formatExact(page.updated_at) },
    { term: t('Created'), value: formatExact(page.created_at) },
  ];
  if (page.description) meta.unshift({ term: t('Note'), value: page.description, wide: true });
  $('previewMeta').replaceChildren(
    ...meta.map(({ term, value, wide }) =>
      el('div', { class: wide ? 'meta-wide' : '' }, [el('dt', { text: term }), el('dd', { text: value })])
    )
  );

  // Only reload the frame when the page or its content actually changed.
  const key = `${page.id}@${page.updated_at}`;
  if (key !== previewedKey && wideScreen.matches) {
    previewedKey = key;
    loadPreview(url);
  }
  fitPreview();
}

/** Render the page at desktop width, then scale it down to fit the pane. */
function fitPreview(): void {
  const frame = $('previewFrame');
  const scale = frame.clientWidth / PREVIEW_WIDTH;
  if (!scale) return;
  const iframe = $('previewIframe');
  iframe.style.transform = `scale(${scale})`;
  iframe.style.height = `${frame.clientHeight / scale}px`;
}

// ---- Data ---------------------------------------------------------------------

async function loadPages({ quiet = false } = {}): Promise<void> {
  if (!quiet) renderPlaceholders();
  try {
    const data = await api<PageListResponse>('/api/pages');
    state.pages = Array.isArray(data.pages) ? data.pages : [];
    state.loaded = true;
    localStorage.setItem(COUNT_KEY, String(state.pages.length));
    $('workspace').removeAttribute('data-pending');
    renderIndex();
  } catch (err) {
    $('pageIndex').replaceChildren();
    $('workspace').setAttribute('data-pending', '');
    toast(t("Couldn't load pages: {error}", { error: messageOf(err) }), 'error');
  }
}

async function deletePage(page: PageWithUrl): Promise<void> {
  try {
    await api(`/api/pages/${encodeURIComponent(page.id)}`, { method: 'DELETE' });
    toast(t('Deleted /{id}', { id: page.id }));
    await loadPages({ quiet: true });
  } catch (err) {
    if (isUnauthorized(err)) return sessionExpired(() => deletePage(page));
    toast(t("Couldn't delete: {error}", { error: messageOf(err) }), 'error');
  }
}

// ---- Sign-in ------------------------------------------------------------------

function canUsePasskey(): boolean {
  return passkeysSupported && state.auth.passkeys > 0;
}

async function refreshAuth(): Promise<void> {
  try {
    state.auth = await api<AuthStatus>('/api/auth/status');
  } catch {
    /* keep the previous state; the next action will surface the error */
  }
  $('accountBtn').textContent = state.auth.authenticated ? t('Account') : t('Sign in');
  if (state.loaded) renderIndex();
}

function requireLogin(then: () => void): void {
  if (state.auth.authenticated) return then();
  state.afterLogin = then;
  startLogin();
}

function sessionExpired(retry: (() => void) | null = null): void {
  state.auth.authenticated = false;
  $('accountBtn').textContent = t('Sign in');
  loadPages({ quiet: true });
  toast(t('Your session expired. Sign in again.'), 'error');
  state.afterLogin = retry;
  startLogin();
}

async function startLogin(): Promise<void> {
  // With a passkey on file, one click goes straight to the system prompt.
  if (canUsePasskey()) {
    const ok = await passkeyLogin({ silent: true });
    if (ok) return;
  }
  openLoginDialog();
}

function openLoginDialog(message = ''): void {
  const passkey = canUsePasskey();
  const tokenReady = state.auth.adminTokenConfigured;
  $('loginPasskey').classList.toggle('hidden', !passkey);
  $('loginSetup').classList.toggle('hidden', passkey || tokenReady);
  $('tokenLogin').classList.toggle('hidden', !tokenReady);
  $('tokenLogin').toggleAttribute('data-only', !passkey);
  $('tokenLogin').open = !passkey;
  $('tokenLead').classList.toggle('hidden', passkey);
  $('tokenInput').value = '';
  showError($('loginError'), message);
  if (!$('loginDialog').open) $('loginDialog').showModal();
  if (!passkey && tokenReady) $('tokenInput').focus();
}

async function finishLogin(method: 'token' | 'passkey'): Promise<void> {
  await Promise.all([refreshAuth(), loadPages({ quiet: true })]); // the list now includes non-public pages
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

async function tokenLogin(event: SubmitEvent): Promise<void> {
  event.preventDefault();
  const token = $('tokenInput').value.trim();
  if (!token) return;
  $('tokenSubmit').disabled = true;
  showError($('loginError'), '');
  try {
    await api('/api/auth/login', { method: 'POST', body: { token } });
    await finishLogin('token');
  } catch (err) {
    showError($('loginError'), messageOf(err));
  } finally {
    $('tokenSubmit').disabled = false;
  }
}

// ---- Passkeys (WebAuthn) ------------------------------------------------------

function toBuffer(base64url: string): Uint8Array<ArrayBuffer> {
  const b64 = base64url.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

function toBase64Url(buffer: ArrayBuffer): string {
  let bin = '';
  for (const byte of new Uint8Array(buffer)) bin += String.fromCharCode(byte);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** DOMExceptions from the browser are named; an empty result means the user cancelled. */
function passkeyErrorMessage(err: unknown): string {
  const name = err instanceof Error ? err.name : '';
  if (name === 'NotAllowedError') return '';
  if (name === 'InvalidStateError') return t('This device already has a passkey for this site');
  if (name === 'SecurityError') return t('Passkeys need HTTPS or localhost');
  return messageOf(err) || t('Passkey verification failed');
}

const toDescriptors = (list: PublicKeyCredentialDescriptorJSON[] = []) =>
  list.map((c) => ({ ...c, id: toBuffer(c.id) }) as PublicKeyCredentialDescriptor);

async function passkeyLogin({ silent = false } = {}): Promise<boolean> {
  $('passkeyLoginBtn').disabled = true;
  try {
    const options = await api<PublicKeyCredentialRequestOptionsJSON>('/api/auth/passkey/login/options', {
      method: 'POST',
    });
    const credential = (await navigator.credentials.get({
      publicKey: {
        ...options,
        challenge: toBuffer(options.challenge),
        allowCredentials: toDescriptors(options.allowCredentials),
      } as PublicKeyCredentialRequestOptions,
    })) as PublicKeyCredential;
    const r = credential.response as AuthenticatorAssertionResponse;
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

function deviceName(): string {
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

async function addPasskey(): Promise<void> {
  $('addPasskeyBtn').disabled = true;
  try {
    const options = await api<PublicKeyCredentialCreationOptionsJSON>('/api/auth/passkey/register/options', {
      method: 'POST',
    });
    const credential = (await navigator.credentials.create({
      publicKey: {
        ...options,
        challenge: toBuffer(options.challenge),
        user: { ...options.user, id: toBuffer(options.user.id) },
        excludeCredentials: toDescriptors(options.excludeCredentials),
      } as PublicKeyCredentialCreationOptions,
    })) as PublicKeyCredential;
    const r = credential.response as AuthenticatorAttestationResponse;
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
    if (isUnauthorized(err)) return sessionExpired();
    const message = passkeyErrorMessage(err);
    if (message) toast(message, 'error');
  } finally {
    $('addPasskeyBtn').disabled = false;
  }
}

// ---- Account dialog -----------------------------------------------------------

function credentialItem(
  name: string,
  detail: string,
  removeLabel: string,
  confirmLabel: string,
  onRemove: () => void
): HTMLLIElement {
  return el('li', {}, [
    el('span', { class: 'credential-name' }, [name, el('span', { class: 'credential-detail', text: detail })]),
    confirmButton(removeLabel, confirmLabel, onRemove),
  ]);
}

function usageDetail(item: CredentialInfo): string {
  const used = item.last_used_at ? t('last used {when}', { when: formatRelative(item.last_used_at) })
    : t('never used');
  return t('Added {when}, {used}', { when: formatRelative(item.created_at), used });
}

async function loadAccount(): Promise<void> {
  $('addPasskeyBtn').classList.toggle('hidden', !passkeysSupported);
  $('passkeyUnsupported').classList.toggle('hidden', passkeysSupported);
  try {
    const [{ passkeys }, { tokens }] = await Promise.all([
      api<PasskeyListResponse>('/api/auth/passkeys'),
      api<TokenListResponse>('/api/tokens'),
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
    if (isUnauthorized(err)) {
      $('accountDialog').close();
      return sessionExpired(openAccount);
    }
    toast(t("Couldn't load account: {error}", { error: messageOf(err) }), 'error');
  }
}

async function removeCredential(kind: 'passkey' | 'token', id: string): Promise<void> {
  const path = kind === 'passkey' ? '/api/auth/passkeys/' : '/api/tokens/';
  try {
    await api(path + encodeURIComponent(id), { method: 'DELETE' });
    toast(kind === 'passkey' ? t('Passkey removed') : t('Token revoked'));
    await refreshAuth();
    await loadAccount();
  } catch (err) {
    toast(messageOf(err), 'error');
  }
}

async function createToken(event: SubmitEvent): Promise<void> {
  event.preventDefault();
  try {
    const { token } = await api<TokenCreateResponse>('/api/tokens', {
      method: 'POST',
      body: { name: $('tokenNameInput').value.trim() },
    });
    $('tokenNameInput').value = '';
    $('tokenRevealCode').textContent = `pages config --url ${location.origin} --token ${token}`;
    $('tokenReveal').classList.remove('hidden');
    await loadAccount();
  } catch (err) {
    toast(t("Couldn't create token: {error}", { error: messageOf(err) }), 'error');
  }
}

function openAccount(): void {
  $('tokenReveal').classList.add('hidden');
  $('tokenRevealCode').textContent = '';
  $('accountDialog').showModal();
  loadAccount();
}

async function logout(): Promise<void> {
  try {
    await api('/api/auth/logout', { method: 'POST' });
  } catch {
    /* the cookie is cleared server-side on a best-effort basis */
  }
  $('accountDialog').close();
  await Promise.all([refreshAuth(), loadPages({ quiet: true })]);
  toast(t('Signed out'));
}

// ---- Editor (publish / edit) --------------------------------------------------

function setEditorTab(tab: EditorTab): void {
  state.editor.tab = tab;
  $('tabFile').setAttribute('aria-selected', String(tab === 'file'));
  $('tabCode').setAttribute('aria-selected', String(tab === 'code'));
  $('filePanel').classList.toggle('hidden', tab !== 'file');
  $('codePanel').classList.toggle('hidden', tab !== 'code');
}

function resetDropzone(editing: boolean): void {
  state.editor.fileHtml = '';
  state.editor.fileName = '';
  $('fileInput').value = '';
  $('dropzone').removeAttribute('data-filled');
  $('dropzoneTitle').textContent = editing
    ? t('Drop a new .html file to replace the content, or click to choose')
    : t('Drop an .html file here, or click to choose');
  $('dropzoneMeta').textContent = t('One HTML file, up to 20 MiB');
}

async function pickFile(file: File | undefined): Promise<void> {
  if (!file) return;
  state.editor.fileHtml = await file.text();
  state.editor.fileName = file.name;
  $('dropzone').setAttribute('data-filled', '');
  $('dropzoneTitle').textContent = file.name;
  $('dropzoneMeta').textContent = t('{size}. Click to choose a different file.', { size: formatBytes(file.size) });
  showError($('editorError'), '');
}

function openEditor(page: PageWithUrl | null = null): void {
  if (!state.auth.authenticated) return requireLogin(() => openEditor(page));

  const editing = page !== null;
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
  state.editor.visibilityPicked = false;
  setVisibility(editing ? page.visibility : 'public');
  showError($('editorError'), '');
  resetDropzone(editing);
  setEditorTab(editing ? 'code' : 'file');
  $('editorDialog').showModal();

  if (editing) loadSource(page.id);
}

async function loadSource(id: string): Promise<void> {
  $('htmlInput').disabled = true;
  $('htmlInput').placeholder = t('Loading source…');
  $('editorSubmit').disabled = true;
  try {
    const data = await api<PageResponse>(`/api/pages/${encodeURIComponent(id)}`);
    if (state.editor.id === id) {
      $('htmlInput').value = data.html;
      suggestVisibility(data.page.visibility); // the list may be older than this
    }
  } catch (err) {
    showError($('editorError'), t("Couldn't load the source: {error}", { error: messageOf(err) }));
  } finally {
    $('htmlInput').disabled = false;
    $('htmlInput').placeholder = '<!doctype html>\n<html>\n  …\n</html>';
    $('editorSubmit').disabled = false;
  }
}

async function submitEditor(event: SubmitEvent): Promise<void> {
  event.preventDefault();
  const { mode, id, tab, fileHtml, fileName } = state.editor;
  const editing = mode === 'edit' && id !== null;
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
    const common: PageWriteRequest = {
      title: $('titleInput').value.trim(),
      description: $('descInput').value.trim(),
      html,
      filename: tab === 'file' ? fileName : undefined,
      visibility: visibilityToSave(),
    };
    const shown = chosenVisibility();
    const data = editing
      ? await api<PageWriteResponse>(`/api/pages/${encodeURIComponent(id)}`, { method: 'PUT', body: common })
      : await api<PageWriteResponse>('/api/pages', {
          method: 'POST',
          body: {
            ...common,
            title: common.title || undefined,
            id: $('idInput').value.trim() || undefined,
            overwrite: $('overwriteInput').checked,
          } satisfies PageWriteRequest,
        });

    $('editorDialog').close();
    state.search = '';
    $('searchInput').value = '';
    if (state.filter !== data.page.visibility) setFilter('all'); // keep the saved page in sight
    state.selectedId = data.page.id;
    await loadPages({ quiet: true });
    $('pageIndex').querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' });
    toast(editing ? t('Saved /{id}', { id: data.page.id }) : t('Published /{id}', { id: data.page.id }));
    if (data.page.visibility !== shown) {
      const setting = t(VISIBILITY[data.page.visibility].label);
      toast(t('This page was changed elsewhere. Who can open it: {setting}', { setting }), 'error');
    }
  } catch (err) {
    if (isUnauthorized(err)) {
      $('editorDialog').close();
      return sessionExpired();
    }
    showError($('editorError'), messageOf(err));
  } finally {
    submit.disabled = false;
    submit.textContent = label;
  }
}

// ---- Command-line help --------------------------------------------------------

function openCli(): void {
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

function bindEvents(): void {
  $('themeBtn').addEventListener('click', cycleTheme);
  $('langBtn').addEventListener('click', switchLanguage);
  $('cliBtn').addEventListener('click', openCli);
  $('noticeCliBtn').addEventListener('click', openCli);
  $('publishBtn').addEventListener('click', () => openEditor());
  $('noticePublishBtn').addEventListener('click', () => openEditor());
  $('accountBtn').addEventListener('click', () =>
    state.auth.authenticated ? openAccount() : startLogin()
  );

  $('searchInput').addEventListener('input', () => {
    state.search = $('searchInput').value;
    renderIndex();
  });

  const sortOptions = document.querySelectorAll<HTMLElement>('[data-sort]');
  for (const option of sortOptions) {
    option.addEventListener('click', () => {
      state.sort = option.dataset.sort as Sort;
      pressOne(sortOptions, (other) => other === option);
      renderIndex();
    });
  }
  for (const option of $('visibilityFilter').querySelectorAll('button')) {
    option.addEventListener('click', () => {
      setFilter(option.dataset.filter as Filter);
      renderIndex();
    });
  }

  // Pointing at a row previews it; a short dwell keeps a pass-through from reloading the frame.
  const rowAt = (e: Event) => (e.target as Element).closest<HTMLElement>('.row');
  const preview = (row: HTMLElement) => selectPage(row.dataset.id ?? '');
  let hoverTimer: number | undefined;
  $('pageIndex').addEventListener('mouseover', (e) => {
    const row = rowAt(e);
    if (!row || !wideScreen.matches) return;
    clearTimeout(hoverTimer);
    hoverTimer = window.setTimeout(() => preview(row), 140);
  });
  $('pageIndex').addEventListener('mouseleave', () => clearTimeout(hoverTimer));
  $('pageIndex').addEventListener('click', (e) => {
    const row = rowAt(e);
    if (row && !(e.target as Element).closest('a, button')) preview(row);
  });

  $('previewIframe').addEventListener('load', () => {
    if (previewedKey) revealPreview(); // ignore the blank document of an empty frame
  });
  new ResizeObserver(fitPreview).observe($('previewFrame'));
  wideScreen.addEventListener('change', () => {
    previewedKey = '';
    renderIndex();
  });

  // Dialogs: explicit close buttons, plus a click on the backdrop.
  for (const dialog of document.querySelectorAll('dialog')) {
    dialog.addEventListener('click', (e) => {
      if (e.target === dialog || (e.target as Element).closest('[data-close]')) dialog.close();
    });
  }
  $('loginDialog').addEventListener('close', () => {
    if (!state.auth.authenticated) state.afterLogin = null;
  });

  for (const snippet of document.querySelectorAll<HTMLElement>('.snippet')) {
    snippet.title = t('Click to copy');
    snippet.addEventListener('click', () => copyText(snippet.textContent ?? '', t('Copied')));
  }

  $('passkeyLoginBtn').addEventListener('click', () => passkeyLogin());
  $('tokenForm').addEventListener('submit', tokenLogin);
  $('addPasskeyBtn').addEventListener('click', addPasskey);
  $('tokenCreateForm').addEventListener('submit', createToken);
  $('tokenRevealCopy').addEventListener('click', () =>
    copyText($('tokenRevealCode').textContent ?? '', t('Command copied'))
  );
  $('logoutBtn').addEventListener('click', logout);

  $('tabFile').addEventListener('click', () => setEditorTab('file'));
  $('tabCode').addEventListener('click', () => setEditorTab('code'));
  $('dropzone').addEventListener('click', () => $('fileInput').click());
  $('fileInput').addEventListener('change', () => pickFile($('fileInput').files?.[0]));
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
  // "click" also fires for arrow keys, and for confirming the option already selected.
  for (const input of visibilityInputs()) {
    input.addEventListener('click', () => {
      state.editor.visibilityPicked = true;
      setVisibility(chosenVisibility());
    });
  }
  $('idInput').addEventListener('change', matchReplacedPage);
  $('overwriteInput').addEventListener('change', matchReplacedPage);
  $('editorForm').addEventListener('submit', submitEditor);
}

/** The not-found page links here as /?open=<id>, to sign in and then return to a page. */
function openRequestedPage(): void {
  const id = new URLSearchParams(location.search).get('open');
  if (id === null) return;
  history.replaceState(null, '', '/');
  if (!/^[a-zA-Z0-9][\w-]*$/.test(id)) return;
  const go = () => location.assign(`/${id}`);
  if (state.auth.authenticated) return go();
  state.afterLogin = go;
  openLoginDialog(); // not startLogin: the passkey prompt needs a click first
}

async function init(): Promise<void> {
  translateDocument();
  // The button names the language it switches to.
  $('langBtn').textContent = lang === 'zh' ? 'English' : '中文';
  labelThemeButton();
  $('siteName').textContent = location.host;
  $('pathPrefix').textContent = `${location.host}/`;
  document.title = location.host;
  bindEvents();
  await Promise.all([loadPages(), refreshAuth()]);
  openRequestedPage();
}

init();
