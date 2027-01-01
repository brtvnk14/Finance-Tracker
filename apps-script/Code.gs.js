/**
 * Finance Tracker — Google Sheets sync endpoint (Google Apps Script).
 *
 * Paste this whole file into the Apps Script editor of YOUR Google Sheet
 * (Extensions → Apps Script), set TOKEN below, then Deploy → New deployment →
 * type "Web app", Execute as "Me", Who has access "Anyone".
 *
 * What it stores: one encrypted text blob per "sync name", split into rows of
 * 40,000 characters on the "FT_Data" sheet, plus a version number on "FT_Meta".
 * The data is encrypted in your browser with YOUR password before it is sent,
 * so this script and the sheet only ever see unreadable ciphertext.
 *
 * Security: anyone who has both the web app URL and the TOKEN can read or
 * overwrite the stored (encrypted) blob. Use a long random TOKEN, keep it private.
 * Instead of editing the constant you can set a Script property named TOKEN
 * (Project Settings → Script properties); it wins over the constant.
 */

var TOKEN = 'CHANGE-ME-TO-A-LONG-RANDOM-STRING';

var DATA_SHEET = 'FT_Data';
var META_SHEET = 'FT_Meta';
var CHUNK_SIZE = 40000;          // Google Sheets allows 50,000 characters per cell
var MAX_CHARS = 8000000;         // refuse absurdly large uploads
var PLACEHOLDER = 'CHANGE-ME-TO-A-LONG-RANDOM-STRING';

function doGet() {
  return json_({ ok: true, app: 'finance-tracker-sync', note: 'Use the Finance Tracker app to sync (POST).' });
}

function doPost(e) {
  var req;
  try {
    req = JSON.parse(e.postData.contents);
  } catch (err) {
    return json_({ ok: false, error: 'Bad request.' });
  }

  var secret = token_();
  if (!secret || secret === PLACEHOLDER || secret.length < 12) {
    return json_({ ok: false, error: 'Set a TOKEN of at least 12 characters in the script first.' });
  }
  if (!safeEqual_(String(req.token || ''), secret)) {
    return json_({ ok: false, error: 'Wrong token.' });
  }

  var profile = String(req.profile || '').trim().slice(0, 60);
  if (!profile) return json_({ ok: false, error: 'Missing sync name.' });

  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
  } catch (err) {
    return json_({ ok: false, error: 'The server is busy, try again in a moment.' });
  }
  try {
    switch (req.action) {
      case 'info':   return info_(profile);
      case 'pull':   return pull_(profile);
      case 'push':   return push_(profile, req);
      case 'delete': return delete_(profile);
      default:       return json_({ ok: false, error: 'Unknown action.' });
    }
  } catch (err) {
    return json_({ ok: false, error: 'Server error: ' + (err && err.message ? err.message : err) });
  } finally {
    lock.releaseLock();
  }
}

/* ---------------- actions ---------------- */

function info_(profile) {
  var m = findMeta_(profile);
  if (!m) return json_({ ok: true, version: 0 });
  return json_({ ok: true, version: m.version, updatedAt: m.updatedAt, device: m.device, size: m.size });
}

function pull_(profile) {
  var m = findMeta_(profile);
  if (!m) return json_({ ok: true, version: 0, data: null });
  var chunks = rows_(dataSheet_(), 3)
    .filter(function (r) { return String(r[0]) === profile; })
    .sort(function (a, b) { return Number(a[1]) - Number(b[1]); });
  if (chunks.length !== m.chunks) {
    return json_({ ok: false, error: 'Stored data is incomplete (' + chunks.length + ' of ' + m.chunks + ' parts). Upload again from the app.' });
  }
  var data = chunks.map(function (r) { return String(r[2]).slice(2); }).join('');   // drop the "c:" marker
  return json_({ ok: true, version: m.version, updatedAt: m.updatedAt, device: m.device, data: data });
}

function push_(profile, req) {
  var data = req.data;
  if (typeof data !== 'string' || !data.length) return json_({ ok: false, error: 'Nothing to store.' });
  if (data.length > MAX_CHARS) return json_({ ok: false, error: 'The data is too large for a sheet.' });

  var m = findMeta_(profile);
  var current = m ? m.version : 0;
  if (!req.force && Number(req.baseVersion || 0) !== current) {
    return json_({ ok: false, conflict: true, version: current, updatedAt: m ? m.updatedAt : '', device: m ? m.device : '' });
  }

  // Data rows: keep other profiles, replace this one. Each chunk is prefixed with "c:" so Sheets never
  // mistakes it for a number or formula.
  var dSheet = dataSheet_();
  var keep = rows_(dSheet, 3).filter(function (r) { return String(r[0]) !== profile; });
  var mine = [];
  for (var i = 0, n = 0; i < data.length; i += CHUNK_SIZE, n++) {
    mine.push([profile, n, 'c:' + data.slice(i, i + CHUNK_SIZE)]);
  }
  replaceRows_(dSheet, 3, keep.concat(mine));

  var version = current + 1;
  var updatedAt = new Date().toISOString();
  var mSheet = metaSheet_();
  var others = rows_(mSheet, 6).filter(function (r) { return String(r[0]) !== profile; });
  others.push([profile, version, updatedAt, mine.length, data.length, String(req.device || '').slice(0, 40)]);
  replaceRows_(mSheet, 6, others);

  return json_({ ok: true, version: version, updatedAt: updatedAt });
}

function delete_(profile) {
  var dSheet = dataSheet_();
  replaceRows_(dSheet, 3, rows_(dSheet, 3).filter(function (r) { return String(r[0]) !== profile; }));
  var mSheet = metaSheet_();
  replaceRows_(mSheet, 6, rows_(mSheet, 6).filter(function (r) { return String(r[0]) !== profile; }));
  return json_({ ok: true, version: 0 });
}

/* ---------------- helpers ---------------- */

function token_() {
  var p = PropertiesService.getScriptProperties().getProperty('TOKEN');
  return p ? String(p) : String(TOKEN);
}

function safeEqual_(a, b) {                       // compares without stopping at the first difference
  var diff = a.length ^ b.length;
  for (var i = 0; i < Math.max(a.length, b.length); i++) {
    diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return diff === 0;
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function sheet_(name, header) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.getRange(1, 1, 1, header.length).setValues([header]);
  }
  return sh;
}
function dataSheet_() { return sheet_(DATA_SHEET, ['sync name', 'part', 'encrypted data']); }
function metaSheet_() { return sheet_(META_SHEET, ['sync name', 'version', 'updated', 'parts', 'characters', 'device']); }

function rows_(sh, cols) {
  var n = sh.getLastRow();
  return n < 2 ? [] : sh.getRange(2, 1, n - 1, cols).getValues();
}

function replaceRows_(sh, cols, rows) {
  var n = sh.getLastRow();
  if (n > 1) sh.getRange(2, 1, n - 1, cols).clearContent();
  if (rows.length) {
    var r = sh.getRange(2, 1, rows.length, cols);
    r.setNumberFormat('@');                       // plain text
    r.setValues(rows);
  }
}

function findMeta_(profile) {
  var rows = rows_(metaSheet_(), 6);
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i][0]) === profile) {
      return { version: Number(rows[i][1]), updatedAt: String(rows[i][2]), chunks: Number(rows[i][3]), size: Number(rows[i][4]), device: String(rows[i][5]) };
    }
  }
  return null;
}