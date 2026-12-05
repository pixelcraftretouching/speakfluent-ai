import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const dataDir = mkdtempSync(path.join(os.tmpdir(), 'kothacoach-auth-test-'));
const dbPath = path.join(dataDir, 'kothacoach.db');
const legacyDb = new DatabaseSync(dbPath);
legacyDb.exec(`
  CREATE TABLE preserved_test_data (id INTEGER PRIMARY KEY, value TEXT NOT NULL);
  INSERT INTO preserved_test_data (value) VALUES ('keep this record');
`);
legacyDb.close();

process.env.KOTHACOACH_DATA_DIR = dataDir;
process.env.LOGIN_EMAIL = 'owner@example.com';
process.env.RESEND_API_KEY = 'test-resend-key';
process.env.EMAIL_FROM = 'KothaCoach <login@example.com>';
process.env.SESSION_SECRET = 'test-session-secret';

const { getDb } = await import('./db.ts');
const {
  requestEmailLogin,
  verifyEmailLoginToken,
  verifySessionToken,
} = await import('./auth.ts');

let testDb: DatabaseSync | undefined;
try {
  testDb = getDb();
  const db = testDb;

  const backups = readdirSync(path.join(dataDir, 'backups'));
  assert.equal(backups.length, 1, 'opening an existing database should snapshot it first');
  const snapshot = new DatabaseSync(path.join(dataDir, 'backups', backups[0]));
  assert.equal(
    (snapshot.prepare('SELECT value FROM preserved_test_data WHERE id = 1').get() as { value: string })
      .value,
    'keep this record'
  );
  assert.equal(
    snapshot.prepare("SELECT name FROM sqlite_master WHERE name = 'email_login_tokens'").get(),
    undefined,
    'the snapshot should be from before the email-token migration'
  );
  snapshot.close();

  assert.equal(
    (db.prepare('SELECT value FROM preserved_test_data WHERE id = 1').get() as { value: string })
      .value,
    'keep this record',
    'the migration must preserve existing records'
  );
  assert.equal(
    db.prepare('SELECT version FROM schema_migrations WHERE version = 2').get() !== undefined,
    true
  );

  const originalFetch = globalThis.fetch;
  let sentEmail: Record<string, unknown> | undefined;
  globalThis.fetch = async (_input, init) => {
    sentEmail = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return new Response(JSON.stringify({ id: 'test-email' }), { status: 200 });
  };

  try {
    assert.equal(await requestEmailLogin('not-authorized@example.com', 'https://coach.example'), false);
    assert.equal(await requestEmailLogin('owner@example.com', 'https://coach.example'), true);
    assert.deepEqual(sentEmail?.to, ['owner@example.com']);

    const link = String(sentEmail?.text).match(/https:\/\/coach\.example\/#email_token=([A-Za-z0-9_-]+)/);
    assert.ok(link, 'the email should include a one-time link using a URL fragment');
    const rawToken = link[1];
    const stored = db
      .prepare('SELECT token_hash FROM email_login_tokens WHERE email = ?')
      .get('owner@example.com') as { token_hash: string };
    assert.equal(stored.token_hash, createHash('sha256').update(rawToken).digest('hex'));

    const sessionToken = verifyEmailLoginToken(rawToken);
    assert.ok(sessionToken);
    assert.equal(verifySessionToken(sessionToken), true);
    assert.equal(verifyEmailLoginToken(rawToken), null, 'a one-time link must not be reusable');
    assert.equal(
      await requestEmailLogin('owner@example.com', 'https://coach.example'),
      false,
      'email requests should respect the cooldown'
    );

    const expiredToken = randomBytes(32).toString('base64url');
    db.prepare(
      `INSERT INTO email_login_tokens (token_hash, email, expires_at, created_at)
       VALUES (?, ?, ?, ?)`
    ).run(
      createHash('sha256').update(expiredToken).digest('hex'),
      'owner@example.com',
      new Date(Date.now() - 1000).toISOString(),
      new Date(Date.now() - 60_000).toISOString()
    );
    assert.equal(verifyEmailLoginToken(expiredToken), null, 'expired links must be rejected');
  } finally {
    globalThis.fetch = originalFetch;
  }
} finally {
  testDb?.close();
  rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
