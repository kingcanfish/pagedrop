import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { ADMIN_TOKEN, type Send, call, callSlowly, override, startSite, visit } from './helpers.ts';

let site: Awaited<ReturnType<typeof startSite>>;
let send: Send;

before(async () => {
  site = await startSite();
});
after(() => site.stop());
beforeEach(async () => {
  await site.reset();
  send = await site.newInstance();
});

const publish = (id: string, visibility?: string, extra: object = {}) =>
  call(send, 'POST', '/api/pages', { id, html: `<p>${id} text</p>`, visibility, ...extra });
const change = (id: string, body: object) => call(send, 'PUT', `/api/pages/${id}`, body);
const storedKeys = async () => (await site.kv.list()).keys.map((key) => key.name);

// ---- Who can open a page ------------------------------------------------------

test('a new page is public', async () => {
  const { status, data } = await publish('demo');
  assert.equal(status, 201);
  assert.equal(data.page.visibility, 'public');
  const page = await visit(send, '/demo');
  assert.equal(page.status, 200);
  assert.match(page.body, /demo text/);
});

test('non-public pages look missing to visitors', async () => {
  await publish('page-a', 'link');
  await publish('page-b', 'private');
  const missing = await visit(send, '/nothing');
  assert.equal(missing.status, 404);
  for (const id of ['page-a', 'page-b']) {
    const page = await visit(send, `/${id}`);
    assert.equal(page.status, 404);
    assert.equal(page.body.replaceAll(id, 'nothing'), missing.body);
    assert.equal((await call(send, 'GET', `/api/pages/${id}`, undefined, {})).status, 404);
  }
});

test('visitors find only public pages in the list and in search', async () => {
  await publish('open');
  await publish('shared', 'link');
  await publish('secret', 'private');
  const ids = async (route: string, headers?: Record<string, string>) =>
    (await call(send, 'GET', route, undefined, headers)).data.pages.map((p: any) => p.id).sort();
  assert.deepEqual(await ids('/api/pages', {}), ['open']);
  assert.deepEqual(await ids('/api/pages?q=secret', {}), []);
  assert.deepEqual(await ids('/api/pages'), ['open', 'secret', 'shared']);
});

test('a share link opens its own page only, uncached and unindexed', async () => {
  const { data } = await publish('shared', 'link');
  await publish('secret', 'private');
  const page = await visit(send, data.url);
  assert.equal(page.status, 200);
  assert.equal(page.headers.get('Cache-Control'), 'private, no-store');
  assert.equal(page.headers.get('X-Robots-Tag'), 'noindex');
  assert.equal((await visit(send, '/shared?key=wrong')).status, 404);
  assert.equal((await visit(send, `/secret${new URL(data.url).search}`)).status, 404);
});

test('leaving "link" retires the share link for good', async () => {
  const { data } = await publish('shared', 'link');
  assert.equal((await change('shared', { title: 'New title' })).data.url, data.url);
  await change('shared', { visibility: 'private' });
  assert.equal((await visit(send, data.url)).status, 404);
  const again = await change('shared', { visibility: 'link' });
  assert.equal((await visit(send, again.data.url)).status, 200);
  assert.equal((await visit(send, data.url)).status, 404);
});

test('a browser session opens non-public pages', async () => {
  await publish('secret', 'private');
  const login = await send(
    new Request('https://pages.test/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: ADMIN_TOKEN }),
    })
  );
  const Cookie = login.headers.get('Set-Cookie')!.split(';')[0];
  assert.equal((await visit(send, '/secret', { Cookie })).status, 200);
  assert.equal((await visit(send, '/secret', { Cookie: 'pd_session=made-up' })).status, 404);
});

test('replacing a page keeps its visibility unless told otherwise', async () => {
  await publish('secret', 'private');
  const kept = await publish('secret', undefined, { overwrite: true });
  assert.equal(kept.data.page.visibility, 'private');
  const opened = await publish('secret', 'public', { overwrite: true });
  assert.equal(opened.data.page.visibility, 'public');
});

test('an unknown visibility is refused', async () => {
  assert.equal((await publish('demo', 'hidden')).data.code, 'INVALID_VISIBILITY');
  assert.equal((await visit(send, '/demo')).status, 404);
  await publish('demo');
  assert.equal((await change('demo', { visibility: '' })).status, 400);
});

test('storage keys never reach the client', async () => {
  const replies = [await publish('demo', 'link'), await change('demo', { title: 'x' }), await call(send, 'GET', '/api/pages')];
  assert.doesNotMatch(JSON.stringify(replies), /share_key|html_key/);
});

test('a wrong token is an error, not a visitor', async () => {
  await publish('open');
  const headers = { Authorization: 'Bearer pd_revoked' };
  assert.equal((await call(send, 'GET', '/api/pages', undefined, headers)).status, 401);
  assert.equal((await call(send, 'GET', '/api/pages/open', undefined, headers)).status, 401);
  assert.equal((await visit(send, '/open')).status, 200);
});

// ---- Saving while something else happens --------------------------------------

test('a slow save does not undo a page being made private', async () => {
  await publish('demo');
  const saved = await callSlowly(send, 'PUT', '/api/pages/demo', { html: '<p>new</p>' }, () =>
    change('demo', { visibility: 'private' })
  );
  assert.equal(saved.status, 200);
  assert.equal(saved.data.page.visibility, 'private');
  assert.equal((await visit(send, '/demo')).status, 404);
});

test('replacing a page does not undo it being made private either', async () => {
  await publish('demo');
  const slowKv = override(site.kv, {
    async put(key, value, options) {
      await change('demo', { visibility: 'private' });
      return site.kv.put(key, value, options);
    },
  });
  const slow = await site.newInstance({ PAGES_KV: slowKv });
  const saved = await call(slow, 'POST', '/api/pages', { id: 'demo', html: '<p>new</p>', overwrite: true });
  assert.equal(saved.data.page.visibility, 'private');
  assert.equal((await visit(send, '/demo')).status, 404);
});

for (const body of [{ html: '<p>new</p>' }, { title: 'New title' }]) {
  test(`saving ${Object.keys(body)} does not bring back a deleted page`, async () => {
    await publish('demo');
    const saved = await callSlowly(send, 'PUT', '/api/pages/demo', body, () =>
      call(send, 'DELETE', '/api/pages/demo')
    );
    assert.equal(saved.status, 404);
    assert.equal((await call(send, 'GET', '/api/pages')).data.total, 0);
    assert.deepEqual(await storedKeys(), []);
  });
}

test('two pages published to one path at once: the second is refused', async () => {
  const slowKv = override(site.kv, {
    async put(key, value, options) {
      await publish('demo', 'private');
      return site.kv.put(key, value, options);
    },
  });
  const slow = await site.newInstance({ PAGES_KV: slowKv });
  const late = await call(slow, 'POST', '/api/pages', { id: 'demo', html: '<p>late</p>' });
  assert.equal(late.data.code, 'ID_EXISTS');
  assert.match((await call(send, 'GET', '/api/pages/demo')).data.html, /demo text/);
  assert.equal((await storedKeys()).length, 1);
});

// ---- Stale and replaced HTML ----------------------------------------------------

test('text removed from a private page stays hidden once the page is public', async () => {
  // KV at its worst: whatever was read first keeps being served.
  const cache = new Map<string, string | null>();
  const staleKv = override(site.kv, {
    async get(key) {
      if (!cache.has(key)) cache.set(key, await site.kv.get(key, 'text'));
      return cache.get(key)!;
    },
  });
  send = await site.newInstance({ PAGES_KV: staleKv });
  await publish('demo', 'private', { html: '<p>password: hunter2</p>' });
  assert.match((await visit(send, '/demo', { Authorization: `Bearer ${ADMIN_TOKEN}` })).body, /hunter2/);
  await change('demo', { html: '<p>cleaned up</p>', visibility: 'public' });
  assert.match((await visit(send, '/demo')).body, /cleaned up/);
});

test('a visitor caught in the middle of a save gets the new page, if it is still open to them', async () => {
  for (const [visibility, status] of [['public', 200], ['private', 404]] as const) {
    await site.reset();
    send = await site.newInstance();
    await publish('demo');
    let saved = false;
    const kv = override(site.kv, {
      async get(key) {
        if (!saved) {
          saved = true;
          await change('demo', { html: '<p>newer</p>', visibility });
        }
        return site.kv.get(key, 'text');
      },
    });
    const page = await visit(await site.newInstance({ PAGES_KV: kv }), '/demo');
    assert.equal(page.status, status);
    assert.equal(page.body.includes('newer'), status === 200);
  }
});

test('replaced and deleted HTML is removed from storage', async () => {
  await publish('demo');
  await change('demo', { html: '<p>2</p>' });
  await publish('demo', undefined, { overwrite: true });
  assert.equal((await storedKeys()).length, 1);
  await call(send, 'DELETE', '/api/pages/demo');
  assert.deepEqual(await storedKeys(), []);
});

// ---- Upgrades and outages -------------------------------------------------------

async function createOldDatabase(): Promise<void> {
  await site.db
    .prepare(
      `CREATE TABLE pages (id TEXT PRIMARY KEY, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
       size INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`
    )
    .run();
  await site.db.prepare(`INSERT INTO pages VALUES ('old', 'Old', '', 10, '2026-01-01', '2026-01-01')`).run();
  await site.kv.put('html:old', '<p>old</p>');
}

test('pages from before visibility stay public and can be edited and deleted', async () => {
  await createOldDatabase();
  assert.match((await visit(send, '/old')).body, /old/);
  await change('old', { html: '<p>edited</p>', visibility: 'link' });
  const { url } = (await call(send, 'GET', '/api/pages/old')).data.page;
  assert.match((await visit(send, url)).body, /edited/);
  assert.ok(!(await storedKeys()).includes('html:old'));
  await call(send, 'DELETE', '/api/pages/old');
  assert.deepEqual(await storedKeys(), []);
});

test('several first visits can upgrade the database at once', async () => {
  await createOldDatabase();
  const instances = await Promise.all([1, 2, 3, 4].map(() => site.newInstance()));
  const pages = await Promise.all(instances.flatMap((s) => [visit(s, '/old'), visit(s, '/old')]));
  assert.deepEqual(pages.map((p) => p.status), Array(8).fill(200));
});

test('a first request that never finishes does not block the next one', async () => {
  await publish('demo');
  let first = true;
  const db = override(site.db, {
    batch(statements) {
      if (!first) return site.db.batch(statements);
      first = false;
      return new Promise(() => {});
    },
  });
  const cold = await site.newInstance({ PAGES_DB: db });
  void visit(cold, '/demo'); // stuck, like a request cancelled mid-query
  const next = await Promise.race([
    visit(cold, '/demo'),
    new Promise<null>((resolve) => setTimeout(resolve, 3000, null).unref()),
  ]);
  assert.equal(next?.status, 200);
});

test('while the database is down pages answer 503 and reveal nothing', async (t) => {
  t.mock.method(console, 'error', () => {});
  await publish('secret', 'private');
  const down = () => {
    throw new Error('D1 is down');
  };
  const page = await visit(await site.newInstance({ PAGES_DB: { prepare: down, batch: down } }), '/secret');
  assert.equal(page.status, 503);
  assert.equal(page.headers.get('Retry-After'), '60');
  assert.doesNotMatch(page.body, /secret/);
});
