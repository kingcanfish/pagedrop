// Runs the real Worker in Node against Wrangler's local D1 and KV, which start
// empty and are thrown away. Tests can wrap a binding to make it slow, stale or broken.

import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { getPlatformProxy } from 'wrangler';

export const ADMIN_TOKEN = 'test-admin-token';
export const ORIGIN = 'https://pages.test';

/** The parts of the bindings the tests touch. */
export interface Db {
  prepare(sql: string): any;
  batch(statements: any[]): Promise<any[]>;
}
export interface Kv {
  get(key: string, type?: string): Promise<string | null>;
  put(key: string, value: string, options?: object): Promise<void>;
  delete(key: string): Promise<void>;
  list(): Promise<{ keys: { name: string }[] }>;
}
export interface Bindings {
  PAGES_DB: Db;
  PAGES_KV: Kv;
}

const root = path.resolve(import.meta.dirname, '..');
let instances = 0;

/** A copy of an object with some methods replaced; the rest still reach the original. */
export function override<T extends object>(target: T, methods: Partial<T>): T {
  return new Proxy(target, {
    get(_, key) {
      const own = methods[key as keyof T];
      if (own) return own;
      const value = Reflect.get(target, key);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

export async function startSite() {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'pagedrop-test-'));
  const outfile = path.join(dir, 'worker.mjs');
  await build({
    entryPoints: [path.join(root, 'src/index.ts')],
    bundle: true,
    format: 'esm',
    platform: 'node',
    outfile,
    logLevel: 'error',
  });
  const proxy = await getPlatformProxy<Bindings>({
    configPath: path.join(root, 'wrangler.jsonc'),
    persist: false,
  });
  const { PAGES_DB: db, PAGES_KV: kv } = proxy.env;

  /** A new Worker instance, with nothing left in memory from earlier requests. */
  async function newInstance(bindings: Partial<Bindings> = {}) {
    const { default: worker } = await import(`${pathToFileURL(outfile)}?instance=${++instances}`);
    const env = { PAGES_DB: db, PAGES_KV: kv, ADMIN_TOKEN, ...bindings };
    return async (request: Request): Promise<Response> => {
      const background: Promise<unknown>[] = [];
      const response = await worker.fetch(request, env, {
        waitUntil: (promise: Promise<unknown>) => background.push(promise),
      });
      await Promise.all(background);
      return response;
    };
  }

  return {
    db,
    kv,
    newInstance,
    async reset() {
      const { results } = await db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`).all();
      for (const { name } of results as { name: string }[]) {
        if (!/^(_cf|sqlite)_/.test(name)) await db.prepare(`DROP TABLE ${name}`).run();
      }
      for (const { name } of (await kv.list()).keys) await kv.delete(name);
    },
    async stop() {
      await proxy.dispose();
      await rm(dir, { recursive: true, force: true });
    },
    async writeTemp(name: string, content: string) {
      const file = path.join(dir, name);
      await writeFile(file, content);
      return file;
    },
    dir,
  };
}

export type Send = (request: Request) => Promise<Response>;

const admin = { Authorization: `Bearer ${ADMIN_TOKEN}` };

export async function call(
  send: Send,
  method: string,
  route: string,
  body?: unknown,
  headers: Record<string, string> = admin
): Promise<{ status: number; data: any }> {
  const response = await send(
    new Request(ORIGIN + route, {
      method,
      headers: { 'Content-Type': 'application/json', ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  );
  return { status: response.status, data: await response.json() };
}

/** Open a page the way a browser would. */
export async function visit(send: Send, url: string, headers: Record<string, string> = {}) {
  const response = await send(new Request(new URL(url, ORIGIN), { headers }));
  return { status: response.status, headers: response.headers, body: await response.text() };
}

/**
 * Send a request whose body arrives late: `during` runs once the Worker has begun
 * reading it, which is where a large upload spends its time.
 */
export async function callSlowly(
  send: Send,
  method: string,
  route: string,
  body: unknown,
  during: () => Promise<unknown>
) {
  const stream = new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        await during();
        controller.enqueue(new TextEncoder().encode(JSON.stringify(body)));
        controller.close();
      },
    },
    { highWaterMark: 0 }
  );
  const init = {
    method,
    headers: { 'Content-Type': 'application/json', ...admin },
    body: stream,
    duplex: 'half',
  };
  const response = await send(new Request(ORIGIN + route, init as RequestInit));
  return { status: response.status, data: (await response.json()) as any };
}
