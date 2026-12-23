// The schema is created lazily on first use, so a fresh deployment needs no
// migration step: provision the D1 database, deploy, done.
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS pages (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    size INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    visibility TEXT NOT NULL DEFAULT 'public',
    share_key TEXT,
    html_key TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_pages_updated_at ON pages (updated_at DESC)`,
  `CREATE TABLE IF NOT EXISTS passkeys (
    id TEXT PRIMARY KEY,
    public_key TEXT NOT NULL,
    counter INTEGER NOT NULL DEFAULT 0,
    transports TEXT NOT NULL DEFAULT '',
    name TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    last_used_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS sessions (
    id_hash TEXT PRIMARY KEY,
    method TEXT NOT NULL,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS api_tokens (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    hint TEXT NOT NULL,
    created_at TEXT NOT NULL,
    last_used_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS challenges (
    id TEXT PRIMARY KEY,
    challenge TEXT NOT NULL,
    kind TEXT NOT NULL,
    expires_at TEXT NOT NULL
  )`,
];

// Columns added to pages after the first release, for databases created before them.
const ADDED_PAGE_COLUMNS = {
  visibility: `ALTER TABLE pages ADD COLUMN visibility TEXT NOT NULL DEFAULT 'public'`,
  share_key: `ALTER TABLE pages ADD COLUMN share_key TEXT`,
  html_key: `ALTER TABLE pages ADD COLUMN html_key TEXT`,
};

async function createSchema(db: D1Database): Promise<void> {
  const results = await db.batch<{ name: string }>(
    [...SCHEMA, 'PRAGMA table_info(pages)'].map((sql) => db.prepare(sql))
  );
  const existing = new Set(results[SCHEMA.length].results.map((column) => column.name));
  for (const [name, sql] of Object.entries(ADDED_PAGE_COLUMNS)) {
    if (existing.has(name)) continue;
    try {
      await db.prepare(sql).run();
    } catch (err) {
      // Another instance may have added the column in the meantime.
      if (!/duplicate column/i.test(String(err))) throw err;
    }
  }
}

// Only the finished state is shared. If requests shared the promise, one cancelled
// halfway would leave every later request in this instance waiting on it.
let ready = false;

export async function ensureSchema(db: D1Database): Promise<void> {
  if (ready) return;
  await createSchema(db);
  ready = true;
}
