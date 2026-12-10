// M1 — application configuration, read once from environment variables.
// Every tunable value has a safe default and is documented in /.env.example.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { z } from 'zod';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
// Load the repo-root .env (if any). Real environment variables always win.
dotenv.config({ path: path.join(repoRoot, '.env'), quiet: true });

const bool = (fallback) =>
  z
    .enum(['true', 'false', '1', '0'])
    .optional()
    .transform((v) => (v === undefined ? fallback : v === 'true' || v === '1'));

const int = (fallback) => z.coerce.number().int().positive().default(fallback);

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: int(3000),
  DATABASE_URL: z
    .string({ required_error: 'DATABASE_URL is required' })
    .trim()
    .regex(
      /^postgres(ql)?:\/\/[^\s]+$/,
      'DATABASE_URL must be a full connection string starting with postgresql:// (no quotes or spaces)',
    ),
  DATABASE_SSL: bool(false),

  SESSION_COOKIE_NAME: z.string().default('sid'),
  SESSION_IDLE_MINUTES: int(15),
  SESSION_MAX_HOURS: int(12),

  OTP_SECRET: z.string().min(16, 'OTP_SECRET must be at least 16 characters'),
  OTP_TTL_MINUTES: int(5),
  OTP_MAX_ATTEMPTS: int(5),
  OTP_COOLDOWN_MINUTES: int(15),
  OTP_RESEND_SECONDS: int(60),

  // Defaults for the rate limits (NFR-05); the EC can change them on the
  // settings page. Campus Wi-Fi puts many students behind one IP address,
  // so the per-IP limits are deliberately generous.
  RATE_LIMIT_OTP_PER_REGNO_PER_HOUR: int(5),
  RATE_LIMIT_OTP_PER_IP_PER_15MIN: int(300),
  RATE_LIMIT_LOGIN_PER_IP_PER_15MIN: int(100),
  REMINDER_HOURS_BEFORE_CLOSE: int(3),

  // Bulk emails (voting open, reminder, results) go out in batches to stay
  // inside the free email quota (Gmail: about 100 a day).
  NOTIFY_BATCH_SIZE: int(50),
  NOTIFY_INTERVAL_SECONDS: int(60),
  // Off by default outside production, so a laptop sharing the database with
  // staging never sends bulk email by surprise.
  NOTIFY_ENABLED: bool(null),
  // Public address of the site, used for links in emails.
  APP_URL: z
    .string()
    .optional()
    .transform((v) => (v?.trim() || 'http://localhost:5173').replace(/\/+$/, '')),

  MAIL_TRANSPORT: z.enum(['console', 'smtp', 'gscript', 'memory']).optional(),
  // Empty values (e.g. a blank field on Render) fall back to the default.
  MAIL_FROM: z
    .string()
    .optional()
    .transform((v) => v?.trim() || 'DUCSU eVote <no-reply@ducsu-evote.local>'),
  // gscript: the Google Apps Script web app that sends through the project Gmail
  // account (server/scripts/gmail-relay.gs), and the shared secret it checks.
  GSCRIPT_URL: z.string().optional(),
  GSCRIPT_SECRET: z.string().optional(),
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: int(587),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),

  DEV_USER_HEADER: bool(true),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error', 'silent']).optional(),
});

/** "DUCSU eVote <you@gmail.com>" or "you@gmail.com" -> { name, email }, else null. */
export function parseAddress(value) {
  const m = /^\s*(?:"?([^"<]*?)"?\s*<\s*([^\s<>@]+@[^\s<>@]+)\s*>|([^\s<>@]+@[^\s<>@]+))\s*$/.exec(value ?? '');
  if (!m) return null;
  return { name: (m[1] ?? '').trim() || 'DUCSU eVote', email: m[2] ?? m[3] };
}

export function loadConfig(env = process.env) {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid configuration:\n${issues}`);
  }
  const e = parsed.data;
  const isDev = e.NODE_ENV === 'development';
  const isProd = e.NODE_ENV === 'production';

  // The x-dev-user shortcut is only ever allowed in development. If someone
  // explicitly turns it on anywhere else, refuse to start.
  if (!isDev && env.DEV_USER_HEADER !== undefined && e.DEV_USER_HEADER) {
    throw new Error('DEV_USER_HEADER may only be enabled when NODE_ENV=development');
  }
  if (isProd && e.OTP_SECRET.includes('change-me')) {
    throw new Error('OTP_SECRET must be changed in production');
  }
  const from = parseAddress(e.MAIL_FROM);
  const gscript = { url: e.GSCRIPT_URL?.trim(), secret: e.GSCRIPT_SECRET?.trim() };
  if (e.MAIL_TRANSPORT === 'gscript') {
    if (!/^https:\/\/script\.google\.com\/(a\/macros\/[^/]+|macros)\/s\/[\w-]+\/exec$/.test(gscript.url ?? '')) {
      throw new Error(
        'GSCRIPT_URL must be the web app URL of the Gmail relay (https://script.google.com/macros/s/.../exec)',
      );
    }
    if ((gscript.secret ?? '').length < 16) {
      throw new Error('GSCRIPT_SECRET must be at least 16 characters when MAIL_TRANSPORT=gscript');
    }
  }

  return {
    env: e.NODE_ENV,
    isDev,
    isProd,
    isTest: e.NODE_ENV === 'test',
    port: e.PORT,
    repoRoot,
    db: { url: e.DATABASE_URL, ssl: e.DATABASE_SSL },
    session: {
      cookieName: e.SESSION_COOKIE_NAME,
      idleMs: e.SESSION_IDLE_MINUTES * 60_000,
      maxMs: e.SESSION_MAX_HOURS * 3_600_000,
      secureCookie: isProd,
    },
    otp: {
      secret: e.OTP_SECRET,
      ttlMs: e.OTP_TTL_MINUTES * 60_000,
      maxAttempts: e.OTP_MAX_ATTEMPTS,
      cooldownMs: e.OTP_COOLDOWN_MINUTES * 60_000,
      resendMs: e.OTP_RESEND_SECONDS * 1000,
    },
    rateLimit: {
      otpPerRegNoPerHour: e.RATE_LIMIT_OTP_PER_REGNO_PER_HOUR,
      otpPerIpPer15Min: e.RATE_LIMIT_OTP_PER_IP_PER_15MIN,
      loginPerIpPer15Min: e.RATE_LIMIT_LOGIN_PER_IP_PER_15MIN,
    },
    notify: {
      reminderHoursBeforeClose: e.REMINDER_HOURS_BEFORE_CLOSE,
      batchSize: e.NOTIFY_BATCH_SIZE,
      intervalMs: e.NOTIFY_INTERVAL_SECONDS * 1000,
      enabled: e.NOTIFY_ENABLED ?? isProd,
    },
    appUrl: e.APP_URL,
    mail: {
      transport:
        e.MAIL_TRANSPORT ?? (isProd ? 'smtp' : e.NODE_ENV === 'test' ? 'memory' : 'console'),
      from: e.MAIL_FROM,
      fromAddress: from, // { name, email } parsed from MAIL_FROM
      smtp: { host: e.SMTP_HOST, port: e.SMTP_PORT, user: e.SMTP_USER, pass: e.SMTP_PASS },
      gscript,
    },
    devUserHeader: isDev && e.DEV_USER_HEADER,
    logLevel: e.LOG_LEVEL ?? (e.NODE_ENV === 'test' ? 'silent' : 'info'),
  };
}

export const config = loadConfig();
export default config;
