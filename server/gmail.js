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

/**
 * Convert HTML to readable plain text by stripping tags,
 * decoding entities, and normalizing whitespace.
 */
function htmlToPlainText(html) {
  if (!html) return "";

  let text = html;

  // Remove <style> and <script> blocks entirely
  text = text.replace(/<style[\s\S]*?<\/style>/gi, "");
  text = text.replace(/<script[\s\S]*?<\/script>/gi, "");

  // Remove HTML comments
  text = text.replace(/<!--[\s\S]*?-->/g, "");

  // Insert newlines for block-level elements
  text = text.replace(/<\s*br\s*\/?>/gi, "\n");
  text = text.replace(/<\s*\/?\s*(p|div|tr|li|h[1-6]|blockquote|hr|table|thead|tbody|tfoot)[\s>]/gi, "\n");

  // Strip all remaining HTML tags
  text = text.replace(/<[^>]+>/g, "");

  // Decode common HTML entities
  const entities = {
    "&amp;": "&",
    "&lt;": "<",
    "&gt;": ">",
    "&quot;": '"',
    "&#39;": "'",
    "&apos;": "'",
    "&nbsp;": " ",
    "&ndash;": "–",
    "&mdash;": "—",
    "&lsquo;": "'",
    "&rsquo;": "'",
    "&ldquo;": "\u201C",
    "&rdquo;": "\u201D",
    "&bull;": "•",
    "&hellip;": "…",
    "&copy;": "©",
    "&reg;": "®",
    "&trade;": "™",
    "&peso;": "₱",
  };
  for (const [entity, char] of Object.entries(entities)) {
    text = text.split(entity).join(char);
  }
  // Decode numeric entities (&#123; and &#x1A;)
  text = text.replace(/&#x([0-9a-fA-F]+);/g, (_, hex) =>
    String.fromCharCode(parseInt(hex, 16))
  );
  text = text.replace(/&#(\d+);/g, (_, dec) =>
    String.fromCharCode(Number(dec))
  );

  // Collapse runs of whitespace on each line, then collapse excess blank lines
  text = text
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .join("\n");
  text = text.replace(/\n{3,}/g, "\n\n");

  return text.trim();
}

function extractBody(payload) {
  if (!payload) return "";

  // If the top-level payload itself has inline data, check its mime type
  if (payload.body?.data) {
    const decoded = decodeBase64Url(payload.body.data);
    if (payload.mimeType === "text/html") {
      return htmlToPlainText(decoded);
    }
    return decoded;
  }

  if (payload.parts) {
    // 1. Prefer text/plain parts
    for (const part of payload.parts) {
      if (part.mimeType === "text/plain" && part.body?.data) {
        return decodeBase64Url(part.body.data);
      }
    }
    // 2. Recurse into nested multipart structures looking for text/plain
    for (const part of payload.parts) {
      if (part.mimeType && part.mimeType.startsWith("multipart/")) {
        const nested = extractBody(part);
        if (nested) return nested;
      }
    }
    // 3. Fall back to text/html, converting to plain text
    for (const part of payload.parts) {
      if (part.mimeType === "text/html" && part.body?.data) {
        return htmlToPlainText(decodeBase64Url(part.body.data));
      }
    }
    // 4. Recurse into any remaining parts
    for (const part of payload.parts) {
      const nested = extractBody(part);
      if (nested) return nested;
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

async function removeProcessedLabelFromAllMessages(gmail, processedLabelId) {
  console.log(`[Gmail] Finding all messages with label ID: ${processedLabelId}...`);
  let messages = [];
  let pageToken;
  do {
    const res = await gmail.users.messages.list({
      userId: "me",
      labelIds: [processedLabelId],
      maxResults: 100,
      pageToken,
    });
    if (res.data.messages) {
      messages = messages.concat(res.data.messages);
    }
    pageToken = res.data.nextPageToken;
  } while (pageToken);

  if (messages.length === 0) {
    console.log("[Gmail] No messages found with the processed label.");
    return;
  }

  const ids = messages.map((m) => m.id);
  console.log(`[Gmail] Removing processed label from ${ids.length} message(s)...`);
  
  // Gmail batchModify has a limit of 1000 messages per request
  const batchSize = 1000;
  for (let i = 0; i < ids.length; i += batchSize) {
    const batchIds = ids.slice(i, i + batchSize);
    await gmail.users.messages.batchModify({
      userId: "me",
      requestBody: {
        ids: batchIds,
        removeLabelIds: [processedLabelId],
      },
    });
  }
  console.log("[Gmail] Processed label removed successfully from all messages.");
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
  removeProcessedLabelFromAllMessages,
};
