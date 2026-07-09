const { google } = require("googleapis");
const { GMAIL_QUERY, MAX_EMAILS, PROCESSED_LABEL_NAME } = require("./config");

function getHeader(headers, name) {
  const match = (headers || []).find(
    (h) => h.name.toLowerCase() === name.toLowerCase()
  );
  return match ? match.value : "";
}

function decodeBase64Url(data) {
  if (!data) return "";
  const normalized = data.replace(/-/g, "+").replace(/_/g, "/");
  return Buffer.from(normalized, "base64").toString("utf8");
}

function extractBody(payload) {
  if (!payload) return "";

  if (payload.body?.data) {
    return decodeBase64Url(payload.body.data);
  }

  if (payload.parts) {
    for (const part of payload.parts) {
      if (part.mimeType === "text/plain" && part.body?.data) {
        return decodeBase64Url(part.body.data);
      }
    }
    for (const part of payload.parts) {
      const nested = extractBody(part);
      if (nested) return nested;
    }
    for (const part of payload.parts) {
      if (part.mimeType === "text/html" && part.body?.data) {
        return decodeBase64Url(part.body.data);
      }
    }
  }

  return "";
}

function collectAttachments(payload, list = []) {
  if (!payload) return list;

  if (payload.filename && payload.body?.attachmentId) {
    list.push({
      filename: payload.filename,
      attachmentId: payload.body.attachmentId,
      mimeType: payload.mimeType || "application/octet-stream",
    });
  }

  for (const part of payload.parts || []) {
    collectAttachments(part, list);
  }

  return list;
}

async function getOrCreateProcessedLabel(gmail) {
  console.log("[Gmail] Fetching label list...");
  const labelsRes = await gmail.users.labels.list({ userId: "me" });
  const existing = (labelsRes.data.labels || []).find(
    (label) => label.name === PROCESSED_LABEL_NAME
  );
  if (existing) {
    console.log(`[Gmail] Found existing label "${PROCESSED_LABEL_NAME}": ${existing.id}`);
    return existing.id;
  }

  console.log(`[Gmail] Creating label "${PROCESSED_LABEL_NAME}"...`);
  const created = await gmail.users.labels.create({
    userId: "me",
    requestBody: {
      name: PROCESSED_LABEL_NAME,
      labelListVisibility: "labelShow",
      messageListVisibility: "show",
    },
  });
  console.log(`[Gmail] Label created: ${created.data.id}`);
  return created.data.id;
}

async function listInboxMessages(gmail) {
  console.log(`[Gmail] Listing inbox messages (query: "${GMAIL_QUERY}", max: ${MAX_EMAILS})...`);
  const messages = [];
  let pageToken;

  do {
    const res = await gmail.users.messages.list({
      userId: "me",
      q: GMAIL_QUERY,
      maxResults: Math.min(MAX_EMAILS - messages.length, 100),
      pageToken,
    });

    for (const item of res.data.messages || []) {
      messages.push(item);
      if (messages.length >= MAX_EMAILS) break;
    }

    pageToken = messages.length >= MAX_EMAILS ? undefined : res.data.nextPageToken;
  } while (pageToken && messages.length < MAX_EMAILS);

  console.log(`[Gmail] Found ${messages.length} message(s).`);
  return messages;
}

async function getMessage(gmail, messageId) {
  console.log(`[Gmail] Fetching message: ${messageId}`);
  const res = await gmail.users.messages.get({
    userId: "me",
    id: messageId,
    format: "full",
  });
  return res.data;
}

async function getAttachmentData(gmail, messageId, attachmentId) {
  const res = await gmail.users.messages.attachments.get({
    userId: "me",
    messageId,
    id: attachmentId,
  });
  return Buffer.from(
    res.data.data.replace(/-/g, "+").replace(/_/g, "/"),
    "base64"
  );
}

async function markMessageProcessed(gmail, messageId, processedLabelId) {
  console.log(`[Gmail] Applying "Processed" label to message: ${messageId}`);
  await gmail.users.messages.modify({
    userId: "me",
    id: messageId,
    requestBody: {
      addLabelIds: [processedLabelId],
    },
  });
  console.log(`[Gmail] Label applied to: ${messageId}`);
}

function isMessageProcessed(message, processedLabelId) {
  return (message.labelIds || []).includes(processedLabelId);
}

function parseMessage(message) {
  const headers = message.payload?.headers || [];
  return {
    id: message.id,
    threadId: message.threadId,
    from: getHeader(headers, "From"),
    subject: getHeader(headers, "Subject"),
    date: getHeader(headers, "Date"),
    internalDate: message.internalDate
      ? new Date(Number(message.internalDate)).toISOString()
      : "",
    body: extractBody(message.payload),
    attachments: collectAttachments(message.payload),
  };
}

function createGmailClient(auth) {
  return google.gmail({ version: "v1", auth });
}

module.exports = {
  createGmailClient,
  getOrCreateProcessedLabel,
  listInboxMessages,
  getMessage,
  getAttachmentData,
  markMessageProcessed,
  isMessageProcessed,
  parseMessage,
};
