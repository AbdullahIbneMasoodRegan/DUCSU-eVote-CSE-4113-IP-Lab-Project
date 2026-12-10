// M1 — FR-17 mailer: the Gmail relay transport (fetch mocked, no real email sent).
import { describe, it, expect, vi, afterEach } from 'vitest';
import config, { loadConfig, parseAddress } from '../../src/core/config.js';
import notify from '../../src/modules/notify/index.js';

const original = structuredClone(config.mail);
const RELAY_URL = 'https://script.google.com/macros/s/AKfy-test_123/exec';
const SECRET = 'relay-secret-0123456789';

function useGmailRelay() {
  config.mail.transport = 'gscript';
  config.mail.gscript = { url: RELAY_URL, secret: SECRET };
  config.mail.fromAddress = { name: 'DUCSU eVote', email: 'ducsu.evote@gmail.com' };
}

const json = (body, status = 200) => new Response(JSON.stringify(body), { status });

afterEach(() => {
  Object.assign(config.mail, structuredClone(original));
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Gmail relay transport', () => {
  it('posts the rendered email and the shared secret to the relay', async () => {
    useGmailRelay();
    const fetchMock = vi.fn(async () => json({ ok: true, remaining: 99 }));
    vi.stubGlobal('fetch', fetchMock);

    await notify.send({
      to: 'voter@example.com',
      template: 'otp',
      data: { name: 'Rahim', code: '123456', minutes: 5 },
      lang: 'bn',
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, opts] = fetchMock.mock.calls[0];
    expect(url).toBe(RELAY_URL);
    expect(opts.method).toBe('POST');
    expect(opts.redirect).toBe('follow');
    const body = JSON.parse(opts.body);
    expect(body).toMatchObject({ secret: SECRET, to: 'voter@example.com', name: 'DUCSU eVote' });
    expect(body.subject).toContain('123456');
    expect(body.subject).toContain('ডাকসু');
    expect(body.html).toContain('123456');
    expect(body.text).toContain('123456');
  });

  it("reports the relay's error without leaking the secret", async () => {
    useGmailRelay();
    vi.stubGlobal('fetch', vi.fn(async () => json({ ok: false, error: 'forbidden' })));
    const err = await notify
      .send({ to: 'v@example.com', template: 'otp', data: { name: 'R', code: '1', minutes: 5 } })
      .catch((e) => e);
    expect(err.message).toMatch(/Gmail relay did not send.*forbidden/);
    expect(err.message).not.toContain(SECRET);
  });

  it("fails cleanly when Google answers with an HTML error page", async () => {
    useGmailRelay();
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>Error</html>', { status: 500 })));
    const err = await notify
      .send({ to: 'v@example.com', template: 'otp', data: { name: 'R', code: '1', minutes: 5 } })
      .catch((e) => e);
    expect(err.message).toMatch(/HTTP 500/);
  });

  it('never sends to reserved test domains: prints to the log instead', async () => {
    useGmailRelay();
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const r = await notify.send({
      to: 'voter001@ducsu-evote.test',
      template: 'otp',
      data: { name: 'R', code: '1', minutes: 5 },
    });
    expect(r).toEqual({ skipped: true });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('mail configuration', () => {
  const base = { DATABASE_URL: 'postgres://x/y', OTP_SECRET: 'a-long-enough-secret' };

  it('parses MAIL_FROM', () => {
    expect(parseAddress('DUCSU eVote <a@b.com>')).toEqual({ name: 'DUCSU eVote', email: 'a@b.com' });
    expect(parseAddress('"EC Office" <ec@du.ac.bd>')).toEqual({ name: 'EC Office', email: 'ec@du.ac.bd' });
    expect(parseAddress('a@b.com')).toEqual({ name: 'DUCSU eVote', email: 'a@b.com' });
    expect(parseAddress('not an address')).toBeNull();
  });

  it('refuses to start with gscript but no valid relay URL or secret', () => {
    const gs = { ...base, MAIL_TRANSPORT: 'gscript' };
    expect(() => loadConfig({ ...gs, GSCRIPT_SECRET: SECRET })).toThrow(/GSCRIPT_URL/);
    expect(() => loadConfig({ ...gs, GSCRIPT_URL: 'https://evil.example/exec', GSCRIPT_SECRET: SECRET })).toThrow(
      /GSCRIPT_URL/,
    );
    expect(() => loadConfig({ ...gs, GSCRIPT_URL: RELAY_URL, GSCRIPT_SECRET: 'short' })).toThrow(/GSCRIPT_SECRET/);
    const c = loadConfig({ ...gs, GSCRIPT_URL: ` ${RELAY_URL} `, GSCRIPT_SECRET: SECRET });
    expect(c.mail.transport).toBe('gscript');
    expect(c.mail.gscript).toEqual({ url: RELAY_URL, secret: SECRET });
  });

  it('accepts a Google Workspace relay URL', () => {
    const url = 'https://script.google.com/a/macros/du.ac.bd/s/AKfy-x/exec';
    const c = loadConfig({ ...base, MAIL_TRANSPORT: 'gscript', GSCRIPT_URL: url, GSCRIPT_SECRET: SECRET });
    expect(c.mail.gscript.url).toBe(url);
  });

  it('no longer accepts the removed brevo transport', () => {
    expect(() => loadConfig({ ...base, MAIL_TRANSPORT: 'brevo' })).toThrow(/MAIL_TRANSPORT/);
  });

  it('treats a blank MAIL_FROM as the default', () => {
    expect(loadConfig({ ...base, MAIL_FROM: '' }).mail.from).toContain('DUCSU eVote');
  });
});
