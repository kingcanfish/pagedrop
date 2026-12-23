import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { ADMIN_TOKEN, type Send, startSite, visit } from './helpers.ts';

const cli = path.resolve(import.meta.dirname, '../bin/pages.ts');

let site: Awaited<ReturnType<typeof startSite>>;
let send: Send;
let server: http.Server;
let file: string;
let requests: string[];
/** Behave like a release from before visibility: accept the field, but drop it. */
let oldServer: boolean;

before(async () => {
  site = await startSite();
  file = await site.writeTemp('secret.html', '<p>secret text</p>');
  server = http.createServer(async (req, res) => {
    requests.push(`${req.method} ${req.url}`);
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    const response = await send(
      new Request(`http://${req.headers.host}${req.url}`, {
        method: req.method,
        headers: req.headers as Record<string, string>,
        body: chunks.length ? Buffer.concat(chunks) : undefined,
      })
    );
    let body = await response.text();
    if (oldServer) {
      const { visibilities, ...rest } = JSON.parse(body);
      body = JSON.stringify(rest);
    }
    res.writeHead(response.status, { 'Content-Type': 'application/json' }).end(body);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
});
after(async () => {
  server.close();
  await site.stop();
});
beforeEach(async () => {
  await site.reset();
  send = await site.newInstance();
  requests = [];
  oldServer = false;
});

function pages(args: string[], token = ADMIN_TOKEN): Promise<{ code: number; out: string; err: string }> {
  const env = {
    ...process.env,
    HOME: site.dir, // away from the real ~/.pagedrop.json
    USERPROFILE: site.dir,
    PAGES_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    PAGES_TOKEN: token,
  };
  return new Promise((resolve) => {
    execFile(process.execPath, [cli, ...args], { env }, (error, out, err) =>
      resolve({ code: error ? Number(error.code) : 0, out, err })
    );
  });
}

test('upload --visibility publishes with that setting', async () => {
  const { code, out } = await pages(['upload', file, '--id', 'secret', '--visibility', 'private']);
  assert.equal(code, 0);
  assert.match(out, /signed-in only/);
  assert.equal((await visit(send, '/secret')).status, 404);
  assert.match((await pages(['pull', 'secret'])).out, /secret text/);
});

test('upload --visibility sends nothing to a server that would ignore it', async () => {
  oldServer = true;
  const { code, err } = await pages(['upload', file, '--visibility', 'private']);
  assert.equal(code, 1);
  assert.match(err, /older version/);
  assert.deepEqual(requests, ['GET /api/auth/status']);
});

for (const args of [['--private'], ['--visibilty', 'private'], ['-p'], ['private']]) {
  test(`upload refuses ${args.join(' ')} instead of publishing to everyone`, async () => {
    const { code, err } = await pages(['upload', file, ...args]);
    assert.equal(code, 1);
    assert.match(err, /has no option|unexpected argument/);
    assert.deepEqual(requests, []);
  });
}

test('the documented options still work, aliases included', async () => {
  for (const args of [
    ['upload', file, '--id', 'demo', '--title', 'T', '--desc', 'D'],
    ['push', file, '--id=demo', '-f'],
    ['list', '--q', 'demo', '--json'],
    ['ls', '-q', 'demo'],
    ['pull', 'demo', '-o', path.join(site.dir, 'out.html')],
    ['get', 'demo'],
    ['rm', 'demo'],
    ['config'],
  ]) {
    const { code, err } = await pages(args);
    assert.equal(code, 0, `${args.join(' ')}: ${err}`);
  }
});

test('list and pull report a revoked token', async () => {
  for (const args of [['list'], ['pull', 'demo']]) {
    const { code, err } = await pages(args, 'pd_revoked');
    assert.equal(code, 1);
    assert.match(err, /401/);
  }
});
