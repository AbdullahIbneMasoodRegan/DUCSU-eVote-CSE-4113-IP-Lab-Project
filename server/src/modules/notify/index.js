// M1 — mailer (frozen signature):
//
//   await notify.send({ to, template, data, lang })
//
// Transports (MAIL_TRANSPORT):
//   console — development default: prints the email so nobody needs SMTP
//   memory  — test default: keeps emails in notify.outbox for assertions
//   gscript — real email from the project Gmail account through a Google Apps
//             Script web app (server/scripts/gmail-relay.gs) over HTTPS, so it
//             works on hosts that block outgoing SMTP ports (Render free).
//             Needs GSCRIPT_URL and GSCRIPT_SECRET. Gmail allows about 100
//             emails a day from a free account.
//   smtp    — real email through any SMTP server (Gmail app password); only
//             where outgoing SMTP ports are open (a laptop, a paid host)
//
// With a real transport (gscript/smtp), addresses on reserved test domains
// (.test, .example, .invalid, .localhost — the seeded dummy voters) are never
// sent: the email is printed to the log instead, like the console transport.
// Real people get real email while dummy voters still work in demos, and no
// bounces eat into the daily email quota. send() then resolves { skipped: true }.
import nodemailer from 'nodemailer';
import config from '../../core/config.js';
import logger from '../../core/logger.js';
import { render } from './templates.js';

const RESERVED_TLDS = new Set(['test', 'example', 'invalid', 'localhost']);
const REAL_TRANSPORTS = new Set(['gscript', 'smtp']);
const outbox = [];
let smtp;

export function isReservedAddress(address) {
  const tld = String(address).trim().toLowerCase().split('.').pop();
  return RESERVED_TLDS.has(tld);
}

function printToLog(msg, reason) {
  console.log(
    `\n----- EMAIL (${reason}) -----\nTo: ${msg.to}\nSubject: ${msg.subject}\n\n${msg.text}\n-------------------------------------\n`,
  );
}

function smtpTransport() {
  if (!smtp) {
    const { host, port, user, pass } = config.mail.smtp;
    if (!host) throw new Error('SMTP_HOST is not set (MAIL_TRANSPORT=smtp)');
    smtp = nodemailer.createTransport({
      host,
      port,
      secure: port === 465,
      auth: user ? { user, pass } : undefined,
    });
  }
  return smtp;
}

// The relay answers JSON { ok, remaining } or { ok: false, error }. Apps Script
// replies to a POST with a redirect to the result, which fetch follows.
async function sendViaGmailScript(msg) {
  const { url, secret } = config.mail.gscript;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      secret,
      to: msg.to,
      subject: msg.subject,
      text: msg.text,
      html: msg.html,
      name: config.mail.fromAddress?.name ?? 'DUCSU eVote',
    }),
    redirect: 'follow',
    signal: AbortSignal.timeout(30_000),
  });
  let body = null;
  try {
    body = await res.json();
  } catch {
    /* not JSON: Google's own error page */
  }
  if (!res.ok || body?.ok !== true) {
    const detail = typeof body?.error === 'string' ? ` ${body.error}` : '';
    throw new Error(`Gmail relay did not send the email (HTTP ${res.status})${detail}`);
  }
  return body;
}

async function send({ to, template, data = {}, lang = 'en' }) {
  const msg = { to, ...render(template, data, lang) };
  const transport = config.mail.transport;

  if (REAL_TRANSPORTS.has(transport) && isReservedAddress(to)) {
    printToLog(msg, 'test address, not sent');
    return { skipped: true };
  }

  switch (transport) {
    case 'memory':
      outbox.push({ ...msg, template, data, lang });
      return {};
    case 'console':
      printToLog(msg, 'console transport');
      return {};
    case 'gscript': {
      const { remaining } = await sendViaGmailScript(msg);
      logger.info('email sent', { template, transport: 'gscript', remainingToday: remaining });
      return {};
    }
    case 'smtp':
      await smtpTransport().sendMail({ from: config.mail.from, ...msg });
      logger.info('email sent', { template, transport: 'smtp' });
      return {};
    default:
      throw new Error(`notify: unknown transport ${transport}`);
  }
}

export const notify = { send, outbox, isReservedAddress };
export default notify;
