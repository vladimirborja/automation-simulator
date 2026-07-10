const { google } = require("googleapis");
const { SHEET_TITLE, LOG_HEADERS } = require("./config");
const { loadState, updateState } = require("./state");

function createSheetsClient(auth) {
  return google.sheets({ version: "v4", auth });
}

async function ensureSpreadsheet(sheets, drive) {
  const state = loadState();
  if (state.spreadsheetId) {
    try {
      console.log(`[Sheets] Verifying spreadsheet: ${state.spreadsheetId}`);
      const meta = await sheets.spreadsheets.get({
        spreadsheetId: state.spreadsheetId,
        fields: "spreadsheetId,spreadsheetUrl,properties.title,sheets.properties.title",
      });
      console.log(`[Sheets] Spreadsheet OK: "${meta.data.properties?.title}"`);
      return {
        spreadsheetId: meta.data.spreadsheetId,
        spreadsheetUrl: meta.data.spreadsheetUrl,
      };
    } catch {
      console.warn("[Sheets] Spreadsheet missing from state — checking Drive by name.");
    }
  }

  if (drive) {
    try {
      const q = `name='${SHEET_TITLE.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}' and mimeType='application/vnd.google-apps.spreadsheet' and trashed=false`;
      console.log(`[Sheets] Searching Drive for existing spreadsheet: "${SHEET_TITLE}"`);
      const res = await drive.files.list({
        q,
        fields: "files(id, name, webViewLink)",
        spaces: "drive",
      });
      const existing = res.data.files?.[0];
      if (existing) {
        console.log(`[Sheets] Reusing existing spreadsheet: ${existing.id}`);
        updateState({
          spreadsheetId: existing.id,
          spreadsheetUrl: existing.webViewLink,
        });
        return {
          spreadsheetId: existing.id,
          spreadsheetUrl: existing.webViewLink,
        };
      }
    } catch (err) {
      console.warn(`[Sheets] Failed to search for existing spreadsheet:`, err.message);
    }
  }

  console.log("[Sheets] Creating new spreadsheet...");
  const created = await sheets.spreadsheets.create({
    requestBody: {
      properties: { title: SHEET_TITLE },
      sheets: [{ properties: { title: "Log" } }],
    },
    fields: "spreadsheetId,spreadsheetUrl",
  });

  const spreadsheetId = created.data.spreadsheetId;
  const spreadsheetUrl = created.data.spreadsheetUrl;
  console.log(`[Sheets] Spreadsheet created: ${spreadsheetId}`);

  await sheets.spreadsheets.values.update({
    spreadsheetId,
    range: "Log!A1",
    valueInputOption: "RAW",
    requestBody: { values: [LOG_HEADERS] },
  });
  console.log("[Sheets] Header row written.");

  updateState({ spreadsheetId, spreadsheetUrl });
  return { spreadsheetId, spreadsheetUrl };
}

async function appendLogRows(sheets, spreadsheetId, rows) {
  if (!rows.length) {
    console.log("[Sheets] No rows to append.");
    return;
  }

  const values = rows.map((row) => [
    row.senderName,
    row.senderEmail,
    row.subject,
    row.date,
    row.emailCopyFileName,
    row.attachmentFileNames,
    row.folderPath,
    row.numberOfAttachments,
    row.dateProcessed,
    row.status,
  ]);

  console.log(`[Sheets] Appending ${values.length} row(s) to spreadsheet...`);
  await sheets.spreadsheets.values.append({
    spreadsheetId,
    range: "Log!A:J",
    valueInputOption: "RAW",
    insertDataOption: "INSERT_ROWS",
    requestBody: { values },
  });
  console.log("[Sheets] Rows appended.");
}

async function getLogRows(sheets, spreadsheetId, limit = 100) {
  console.log(`[Sheets] Fetching up to ${limit} log rows from spreadsheet...`);
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId,
    range: "Log!A2:J",
  });
  const rows = res.data.values || [];
  const headers = [
    "senderName",
    "senderEmail",
    "subject",
    "date",
    "emailCopyFileName",
    "attachmentFileNames",
    "folderPath",
    "numberOfAttachments",
    "dateProcessed",
    "status",
  ];
  const result = rows.slice(-limit).map((row) => {
    const obj = {};
    headers.forEach((h, i) => { obj[h] = row[i] || ""; });
    return obj;
  });
  console.log(`[Sheets] Fetched ${result.length} log row(s).`);
  return result;
}

async function clearLogRows(sheets, spreadsheetId) {
  console.log("[Sheets] Clearing all log rows (keeping header)...");
  await sheets.spreadsheets.values.clear({
    spreadsheetId,
    range: "Log!A2:J",
  });
  console.log("[Sheets] Log rows cleared.");
}

module.exports = {
  createSheetsClient,
  ensureSpreadsheet,
  appendLogRows,
  getLogRows,
  clearLogRows,
};
