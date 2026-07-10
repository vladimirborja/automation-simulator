const fs = require("fs");
const path = require("path");
const { OUTPUT_ROOT } = require("./config");
const { loadState } = require("./state");
const {
  createGmailClient,
  getOrCreateProcessedLabel,
  listInboxMessages,
  getMessage,
  getAttachmentData,
  markMessageProcessed,
  isMessageProcessed,
  parseMessage,
  removeProcessedLabelFromAllMessages,
} = require("./gmail");
const {
  createDriveClient,
  ensureDriveRoot,
  getOrCreateSenderFolder,
  uploadTextFile,
  uploadBinaryFile,
} = require("./drive");
const {
  createSheetsClient,
  ensureSpreadsheet,
  appendLogRows,
  getLogRows,
  clearLogRows,
} = require("./sheets");

function parseSender(fromField) {
  const trimmed = (fromField || "").trim();
  const match = trimmed.match(/^(.*?)\s*<(.+?)>\s*$/);

  if (match) {
    let name = match[1].trim().replace(/^"|"$/g, "");
    const email = match[2].trim();
    if (!name) name = email.split("@")[0];
    return { name, email };
  }

  if (trimmed.includes("@")) {
    return { name: trimmed.split("@")[0], email: trimmed };
  }

  return { name: trimmed || "Unknown Sender", email: "unknown@unknown.com" };
}

function safeFolderName(name) {
  let cleaned = name.trim().replace(/[^A-Za-z0-9_\-]/g, "_");
  cleaned = cleaned.replace(/_+/g, "_").replace(/^_|_$/g, "");
  return cleaned || "unknown_sender";
}

function buildEmailCopyContent(email, senderName, senderEmail) {
  return [
    "=".repeat(60),
    "EMAIL COPY",
    "=".repeat(60),
    `From:    ${senderName} <${senderEmail}>`,
    `Subject: ${email.subject || "(no subject)"}`,
    `Date:    ${email.date || email.internalDate || "unknown"}`,
    "-".repeat(60),
    "",
    email.body || "",
    "",
    "-".repeat(60),
    `Attachments: ${email.attachments.map((a) => a.filename).join(", ") || "None"}`,
    "=".repeat(60),
  ].join("\n");
}

function writeSummaryReport(summary, links) {
  fs.mkdirSync(OUTPUT_ROOT, { recursive: true });
  const summaryPath = path.join(OUTPUT_ROOT, "summary_report.txt");
  const lines = [
    "Gmail-to-Drive Automation - Summary Report",
    "=".repeat(45),
    `Run time (UTC):        ${new Date().toISOString()}`,
    `Total emails scanned:  ${summary.total}`,
    `Emails processed:      ${summary.processed}`,
    `Emails skipped:        ${summary.skipped} (already labeled Processed)`,
    `Attachments saved:     ${summary.attachments}`,
    `Drive folder:          ${links.driveRootFolderUrl || "n/a"}`,
    `Google Sheet log:      ${links.spreadsheetUrl || "n/a"}`,
  ];
  fs.writeFileSync(summaryPath, lines.join("\n"), "utf-8");
  return summaryPath;
}

let shouldStop = false;

function requestStop() {
  shouldStop = true;
  console.log("[Processor] Stop sync requested.");
}

async function processGmail(auth) {
  shouldStop = false; // Reset stop flag on new run
  console.log("[Processor] Starting Gmail sync run...");
  const gmail = createGmailClient(auth);
  const drive = createDriveClient(auth);
  const sheets = createSheetsClient(auth);

  console.log("[Processor] Initializing Gmail label, Drive root, and Spreadsheet...");
  const processedLabelId = await getOrCreateProcessedLabel(gmail);
  const driveRoot = await ensureDriveRoot(drive);
  const spreadsheet = await ensureSpreadsheet(sheets, drive);
  console.log(`[Processor] Drive root: ${driveRoot.id} | Sheet: ${spreadsheet.spreadsheetId}`);

  const messageRefs = await listInboxMessages(gmail);
  const logRows = [];
  let processedCount = 0;
  let skippedCount = 0;
  let attachmentsTotal = 0;
  const errors = [];

  let existingRows = [];
  try {
    existingRows = await getLogRows(sheets, spreadsheet.spreadsheetId, 1000);
  } catch (err) {
    console.warn("[Processor] Failed to fetch existing log rows:", err.message);
  }

  console.log(`[Processor] Processing ${messageRefs.length} message(s)...`);
  for (const ref of messageRefs) {
    if (shouldStop) {
      console.log("[Processor] Stop requested: breaking execution loop.");
      break;
    }
    let message;
    try {
      message = await getMessage(gmail, ref.id);
    } catch (err) {
      console.error(`[Processor] Failed to fetch message ${ref.id}:`, err.message);
      errors.push({ messageId: ref.id, error: err.message });
      continue;
    }

    const email = parseMessage(message);
    const { name: senderName, email: senderEmail } = parseSender(email.from);
    const nowIso = new Date().toISOString().replace(/\.\d+Z$/, "Z");
    const emailCopyName = `${email.id}_email_copy.txt`;

    const isProcessed = isMessageProcessed(message, processedLabelId);
    // Match by emailCopyFileName which embeds the unique Gmail message ID
    const isLogged = existingRows.some((row) => row.emailCopyFileName === emailCopyName);

    if (isProcessed) {
      console.log(`[Processor] Skipping already-processed message: ${ref.id}`);
      skippedCount++;
      if (!isLogged) {
        logRows.push({
          senderName,
          senderEmail,
          subject: email.subject || "",
          date: email.date || email.internalDate || "",
          emailCopyFileName: emailCopyName,
          attachmentFileNames: "",
          folderPath: "",
          numberOfAttachments: 0,
          dateProcessed: nowIso,
          status: "Skipped",
        });
      }
      continue;
    }

    const folderName = safeFolderName(senderName);
    console.log(`[Processor] Processing email from "${senderName}" <${senderEmail}> | Subject: "${email.subject || "(no subject)"}"`);

    try {
      const senderFolder = await getOrCreateSenderFolder(
        drive,
        driveRoot.id,
        folderName
      );

      await uploadTextFile(
        drive,
        senderFolder.id,
        emailCopyName,
        buildEmailCopyContent(email, senderName, senderEmail)
      );

      const savedAttachmentNames = [];
      for (const attachment of email.attachments) {
        console.log(`[Processor]   Downloading attachment: "${attachment.filename}"`);
        const data = await getAttachmentData(
          gmail,
          email.id,
          attachment.attachmentId
        );
        await uploadBinaryFile(
          drive,
          senderFolder.id,
          attachment.filename,
          attachment.mimeType,
          data
        );
        savedAttachmentNames.push(attachment.filename);
      }

      attachmentsTotal += savedAttachmentNames.length;
      const folderPath = senderFolder.webViewLink || `${driveRoot.name}/${folderName}`;

      logRows.push({
        senderName,
        senderEmail,
        subject: email.subject || "",
        date: email.date || email.internalDate || "",
        emailCopyFileName: emailCopyName,
        attachmentFileNames: savedAttachmentNames.join("; "),
        folderPath,
        numberOfAttachments: savedAttachmentNames.length,
        dateProcessed: nowIso,
        status: "Success",
      });

      await markMessageProcessed(gmail, email.id, processedLabelId);
      processedCount++;
      console.log(`[Processor] ✔ Done: "${email.subject || "(no subject)"}" — ${savedAttachmentNames.length} attachment(s)`);
    } catch (err) {
      console.error(`[Processor] ✘ Error on message ${email.id}:`, err.message);
      errors.push({
        messageId: email.id,
        subject: email.subject,
        error: err.message,
      });
      // Log the failure row to the Sheet so it's visible in the audit trail
      logRows.push({
        senderName,
        senderEmail,
        subject: email.subject || "",
        date: email.date || email.internalDate || "",
        emailCopyFileName: "",
        attachmentFileNames: "",
        folderPath: "",
        numberOfAttachments: 0,
        dateProcessed: nowIso,
        status: `Error: ${err.message}`,
      });
    }
  }

  await appendLogRows(sheets, spreadsheet.spreadsheetId, logRows);

  const state = loadState();
  const summary = {
    total: messageRefs.length,
    processed: processedCount,
    skipped: skippedCount,
    attachments: attachmentsTotal,
    errors: errors.length,
  };

  const links = {
    driveRootFolderUrl: state.driveRootFolderUrl || driveRoot.webViewLink,
    spreadsheetUrl: state.spreadsheetUrl || spreadsheet.spreadsheetUrl,
  };

  const summaryPath = writeSummaryReport(summary, links);
  console.log(`[Processor] Run complete. Processed: ${processedCount}, Skipped: ${skippedCount}, Errors: ${errors.length}, Attachments: ${attachmentsTotal}`);

  return {
    summary,
    logRows,
    links,
    errors,
    paths: { summaryPath },
  };
}

async function clearAllLogsAndLabels(auth) {
  console.log("[Processor] Resetting sync: clearing Sheet logs and removing Gmail labels...");
  const gmail = createGmailClient(auth);
  const sheets = createSheetsClient(auth);
  const state = loadState();

  // 1. Clear Sheet log rows
  if (state.spreadsheetId) {
    await clearLogRows(sheets, state.spreadsheetId);
  }

  // 2. Remove Gmail label from all labeled messages
  const processedLabelId = await getOrCreateProcessedLabel(gmail);
  await removeProcessedLabelFromAllMessages(gmail, processedLabelId);
}

module.exports = {
  parseSender,
  safeFolderName,
  processGmail,
  requestStop,
  clearAllLogsAndLabels,
};
