const path = require("path");

const ROOT = path.join(__dirname, "..");

module.exports = {
  ROOT,
  CREDENTIALS_PATH: path.join(ROOT, "credentials.json"),
  TOKEN_PATH: path.join(ROOT, "token.json"),
  STATE_PATH: path.join(ROOT, "app-state.json"),
  OUTPUT_ROOT: path.join(ROOT, "output"),
  REDIRECT_URI: process.env.REDIRECT_URI || "http://localhost:3000/oauth2callback",
  DRIVE_ROOT_NAME: process.env.DRIVE_ROOT_NAME || "Gmail Automation",
  SHEET_TITLE: process.env.SHEET_TITLE || "Gmail Automation Log",
  PROCESSED_LABEL_NAME: process.env.PROCESSED_LABEL_NAME || "Processed-Automation",
  GMAIL_QUERY: process.env.GMAIL_QUERY || "in:inbox",
  MAX_EMAILS: Number(process.env.MAX_EMAILS) || 15,
  SCOPES: [
    "https://www.googleapis.com/auth/gmail.modify",
    "https://www.googleapis.com/auth/drive.file",
    "https://www.googleapis.com/auth/spreadsheets",
  ],
  LOG_HEADERS: [
    "Sender Name",
    "Sender Email",
    "Subject",
    "Date",
    "Email Copy File Name",
    "Attachment File Names",
    "Folder Path",
    "Number of Attachments",
    "Date Processed",
    "Status",
  ],
};
