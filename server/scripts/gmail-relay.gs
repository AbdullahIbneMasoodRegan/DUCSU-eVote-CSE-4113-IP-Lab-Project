// DUCSU eVote — Gmail relay (Google Apps Script), used by MAIL_TRANSPORT=gscript.
//
// Sends the server's emails from the project Gmail account over HTTPS, so it
// works on hosts that block SMTP. Set up (docs/operations.md, "Email"):
//   1. script.google.com, signed in as the project Gmail -> New project -> paste this file.
//   2. Project settings -> Script properties -> add SECRET = a long random string
//      (the same value as GSCRIPT_SECRET on the server).
//   3. Run `authorize` once and allow sending email as you.
//   4. Deploy -> New deployment -> Web app; Execute as: Me; Who has access: Anyone.
//      Copy the URL ending in /exec into GSCRIPT_URL.
// After editing this file, Deploy -> Manage deployments -> edit -> New version,
// or the old code keeps running at the same URL.

function doPost(e) {
  try {
    var secret = PropertiesService.getScriptProperties().getProperty('SECRET');
    var req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    if (!secret || req.secret !== secret) return reply({ ok: false, error: 'forbidden' });

    var to = String(req.to || '').trim();
    // One plain address only, so the relay cannot be used to mail lists.
    if (!/^[^\s@,;<>]+@[^\s@,;<>]+$/.test(to)) return reply({ ok: false, error: 'bad recipient' });
    if (!req.subject) return reply({ ok: false, error: 'missing subject' });

    MailApp.sendEmail({
      to: to,
      subject: String(req.subject),
      body: String(req.text || ''),
      htmlBody: req.html ? String(req.html) : undefined,
      name: String(req.name || 'DUCSU eVote'),
    });
    return reply({ ok: true, remaining: MailApp.getRemainingDailyQuota() });
  } catch (err) {
    return reply({ ok: false, error: String((err && err.message) || err) });
  }
}

// Visiting the URL in a browser shows that the relay is up (no secret needed).
function doGet() {
  return reply({ ok: true, service: 'DUCSU eVote Gmail relay' });
}

// Run once from the editor to grant the "send email as you" permission.
function authorize() {
  Logger.log('Emails left today: ' + MailApp.getRemainingDailyQuota());
}

function reply(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
