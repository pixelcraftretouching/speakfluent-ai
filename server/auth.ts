import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { getDb } from './db.ts';

const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const EMAIL_LOGIN_TOKEN_TTL_MS = 10 * 60 * 1000;
const EMAIL_LOGIN_COOLDOWN_MS = 60 * 1000;
const EMAIL_LOGIN_HOURLY_LIMIT = 5;

export function isEmailLoginEnabled(): boolean {
  return Boolean((process.env.LOGIN_EMAIL || '').trim());
}

export function isEmailLoginReady(): boolean {
  return (
    isEmailLoginEnabled() &&
    Boolean((process.env.RESEND_API_KEY || '').trim()) &&
    Boolean((process.env.EMAIL_FROM || '').trim())
  );
}

function hashWithSalt(passcode: string, salt: string): Buffer {
  return crypto.scryptSync(passcode, salt, 64);
}

function safeEqualString(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function getAuthStatus(): {
  configured: boolean;
  usingEnv: boolean;
  emailLoginEnabled: boolean;
  emailLoginReady: boolean;
} {
  if (isEmailLoginEnabled()) {
    return {
      configured: true,
      usingEnv: true,
      emailLoginEnabled: true,
      emailLoginReady: isEmailLoginReady(),
    };
  }

  const envPasscode = (process.env.APP_PASSCODE || '').trim();
  if (envPasscode.length > 0) {
    return { configured: true, usingEnv: true, emailLoginEnabled: false, emailLoginReady: false };
  }
  const db = getDb();
  const row = db
    .prepare('SELECT passcode_hash FROM user_settings WHERE id = 1')
    .get() as { passcode_hash: string | null } | undefined;
  return {
    configured: Boolean(row?.passcode_hash),
    usingEnv: false,
    emailLoginEnabled: false,
    emailLoginReady: false,
  };
}

export async function requestEmailLogin(email: string, appUrl: string): Promise<boolean> {
  if (!isEmailLoginReady()) {
    throw new Error('Email sign-in is not fully configured on the server.');
  }

  const allowedEmail = (process.env.LOGIN_EMAIL || '').trim().toLowerCase();
  const requestedEmail = email.trim().toLowerCase();
  if (
    requestedEmail !== allowedEmail ||
    requestedEmail.length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(requestedEmail)
  ) {
    return false;
  }

  const db = getDb();
  const nowMs = Date.now();
  const now = new Date(nowMs).toISOString();
  const cutoff = new Date(nowMs - 60 * 60 * 1000).toISOString();
  db.prepare('DELETE FROM email_login_tokens WHERE expires_at <= ?').run(now);
  const recent = db
    .prepare(
      `SELECT COUNT(*) AS count, MAX(created_at) AS latest
       FROM email_login_tokens WHERE email = ? AND created_at >= ?`
    )
    .get(allowedEmail, cutoff) as { count: number; latest: string | null };

  if (
    Number(recent.count) >= EMAIL_LOGIN_HOURLY_LIMIT ||
    (recent.latest !== null &&
      nowMs - Date.parse(recent.latest) < EMAIL_LOGIN_COOLDOWN_MS)
  ) {
    return false;
  }

  const rawToken = crypto.randomBytes(32).toString('base64url');
  const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
  const expiresAt = new Date(nowMs + EMAIL_LOGIN_TOKEN_TTL_MS).toISOString();
  db.prepare(
    `INSERT INTO email_login_tokens (token_hash, email, expires_at, created_at)
     VALUES (?, ?, ?, ?)`
  ).run(tokenHash, allowedEmail, expiresAt, now);

  const loginUrl = new URL('/', appUrl);
  loginUrl.hash = new URLSearchParams({ email_token: rawToken }).toString();
  const safeLoginUrl = loginUrl.toString();
  const from = (process.env.EMAIL_FROM || '').trim();
  const apiKey = (process.env.RESEND_API_KEY || '').trim();

  let response: globalThis.Response;
  try {
    response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from,
        to: [allowedEmail],
        subject: 'Your KothaCoach sign-in link',
        text: `Use this one-time link to sign in to KothaCoach. It expires in 10 minutes:\n\n${safeLoginUrl}\n\nIf you did not request this link, you can ignore this email.`,
        html: `<p>Use this one-time link to sign in to KothaCoach. It expires in 10 minutes:</p><p><a href="${safeLoginUrl}">Sign in to KothaCoach</a></p><p>If you did not request this link, you can ignore this email.</p>`,
      }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch (err) {
    db.prepare('UPDATE email_login_tokens SET used_at = ? WHERE token_hash = ?').run(now, tokenHash);
    throw err;
  }

  if (!response.ok) {
    db.prepare('UPDATE email_login_tokens SET used_at = ? WHERE token_hash = ?').run(now, tokenHash);
    console.error(`[Email login] Resend rejected the request with HTTP ${response.status}.`);
    throw new Error('Could not send the sign-in email. Check the email provider configuration.');
  }

  return true;
}

export function verifyEmailLoginToken(token: string): string | null {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;

  const now = new Date().toISOString();
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  const result = getDb()
    .prepare(
      `UPDATE email_login_tokens SET used_at = ?
       WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?`
    )
    .run(now, tokenHash, now);

  return Number(result.changes) === 1 ? issueSessionToken() : null;
}

export function claimFirstRunPasscode(passcode: string): boolean {
  const trimmed = passcode.trim();
  if (trimmed.length < 4 || trimmed.length > 128) {
    throw new Error('Passcode must be between 4 and 128 characters.');
  }
  const envPasscode = (process.env.APP_PASSCODE || '').trim();
  if (envPasscode.length > 0) {
    return false;
  }

  const db = getDb();
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = hashWithSalt(trimmed, salt).toString('hex');
  const now = new Date().toISOString();

  // Atomic check-and-set so setup locks once claimed
  const result = db
    .prepare(
      `UPDATE user_settings
       SET passcode_hash = ?, passcode_salt = ?, updated_at = ?
       WHERE id = 1 AND (passcode_hash IS NULL OR passcode_hash = '')`
    )
    .run(hash, salt, now);

  return Number(result.changes) === 1;
}

export function verifyPasscode(passcode: string): boolean {
  const trimmed = passcode.trim();
  if (!trimmed) return false;

  const envPasscode = (process.env.APP_PASSCODE || '').trim();
  if (envPasscode.length > 0) {
    return safeEqualString(trimmed, envPasscode);
  }

  const db = getDb();
  const row = db
    .prepare('SELECT passcode_hash, passcode_salt FROM user_settings WHERE id = 1')
    .get() as { passcode_hash: string | null; passcode_salt: string | null } | undefined;

  if (!row?.passcode_hash || !row?.passcode_salt) {
    return false;
  }

  const derived = hashWithSalt(trimmed, row.passcode_salt);
  const stored = Buffer.from(row.passcode_hash, 'hex');
  if (derived.length !== stored.length) return false;
  return crypto.timingSafeEqual(derived, stored);
}

export function updatePasscode(currentPasscode: string, newPasscode: string): boolean {
  if (isEmailLoginEnabled()) {
    throw new Error('Passcode login is disabled while email sign-in is enabled.');
  }
  const envPasscode = (process.env.APP_PASSCODE || '').trim();
  if (envPasscode.length > 0) {
    throw new Error('Passcode is managed via APP_PASSCODE environment secret.');
  }
  if (!verifyPasscode(currentPasscode)) {
    return false;
  }
  const trimmedNew = newPasscode.trim();
  if (trimmedNew.length < 4 || trimmedNew.length > 128) {
    throw new Error('New passcode must be between 4 and 128 characters.');
  }
  const db = getDb();
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = hashWithSalt(trimmedNew, salt).toString('hex');
  db.prepare(
    'UPDATE user_settings SET passcode_hash = ?, passcode_salt = ?, updated_at = ? WHERE id = 1'
  ).run(hash, salt, new Date().toISOString());
  return true;
}

export function issueSessionToken(): string {
  const payload = JSON.stringify({
    sub: 'personal-learner',
    iat: Date.now(),
    exp: Date.now() + TOKEN_TTL_MS,
    nonce: crypto.randomBytes(8).toString('hex'),
  });
  const encoded = Buffer.from(payload, 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifySessionToken(token: string | undefined | null): boolean {
  if (!token || typeof token !== 'string') return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return false;

  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encoded)
    .digest('base64url');
  if (!safeEqualString(sig, expectedSig)) return false;

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as {
      exp?: number;
    };
    if (!parsed.exp || Date.now() > parsed.exp) return false;
    return true;
  } catch {
    return false;
  }
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!verifySessionToken(token)) {
    res.status(401).json({ error: 'Authentication required. Please sign in to continue.' });
    return;
  }
  next();
}
