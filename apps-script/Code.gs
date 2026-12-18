/**
 * Receives feedback rows from the ra-class-attendance Worker and adds them to the "Feedback" tab.
 * Setup: docs/SHEET_APPS_SCRIPT.md. Put this in the sheet: Extensions, Apps Script.
 * The shared password is NOT in this file: it is the script property SHEET_KEY (Project settings, Script properties).
 */
var SHEET_NAME = 'Feedback';

function doPost(e) {
  try {
    var body = JSON.parse(e.postData.contents);
    var key = PropertiesService.getScriptProperties().getProperty('SHEET_KEY');
    if (!key || body.key !== key) return reply_({ ok: false, error: 'unauthorized' });
    var rows = body.values;
    if (!Array.isArray(rows) || rows.length === 0) return reply_({ ok: false, error: 'no rows' });

    var lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try {
      var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_NAME);
      if (!sheet) return reply_({ ok: false, error: 'tab not found' });
      var last = sheet.getLastRow();
      var ids = last > 1 ? sheet.getRange(2, 2, last - 1, 1).getValues().map(function (r) { return String(r[0]); }) : [];
      var added = 0;
      rows.forEach(function (row) {
        var id = String(row[1]);
        if (ids.indexOf(id) !== -1) return; // booking already in the sheet: a retry must not add it twice
        var safeRow = row.map(safe_);
        sheet.getRange(sheet.getLastRow() + 1, 1, 1, safeRow.length).setValues([safeRow]);
        ids.push(id);
        added++;
      });
      return reply_({ ok: true, added: added });
    } finally {
      lock.releaseLock();
    }
  } catch (err) {
    return reply_({ ok: false, error: String(err) });
  }
}

/** A guest's text that starts with = + - or @ would run as a formula. A leading apostrophe stores it as plain text. */
function safe_(v) {
  return typeof v === 'string' && /^[=+\-@]/.test(v) ? "'" + v : v;
}

function reply_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
