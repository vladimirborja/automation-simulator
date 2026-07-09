const { google } = require("googleapis");
const { SHEET_TITLE, LOG_HEADERS } = require("./config");
const { loadState, updateState } = require("./state");

function createSheetsClient(auth) {
  return google.sheets({ version: "v4", auth });
}

async function ensureSpreadsheet(sheets) {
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
      console.warn("[Sheets] Spreadsheet missing — recreating.");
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

module.exports = {
  createSheetsClient,
  ensureSpreadsheet,
  appendLogRows,
  getLogRows,
};
