const express = require("express");
const path = require("path");
const fs = require("fs");
const { getAuthUrl, saveTokenFromCode, getAuthorizedClient, isAuthenticated, clearAuth, getProfileEmail } = require("./auth");
const { processGmail, requestStop, clearAllLogsAndLabels } = require("./processor");
const { loadState, clearState } = require("./state");
const { OUTPUT_ROOT } = require("./config");
const { createSheetsClient, getLogRows, clearLogRows } = require("./sheets");

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json({ limit: "2mb" }));
app.use(express.static(path.join(__dirname, "..", "public")));

app.get("/api/auth/status", async (req, res) => {
  try {
    if (!isAuthenticated()) {
      return res.json({ authenticated: false });
    }

    const auth = getAuthorizedClient();
    const email = await getProfileEmail(auth);
    const state = loadState();

    res.json({
      authenticated: true,
      email,
      driveRootFolderUrl: state.driveRootFolderUrl || null,
      spreadsheetUrl: state.spreadsheetUrl || null,
    });
  } catch (err) {
    clearAuth();
    res.json({ authenticated: false, error: err.message });
  }
});

app.get("/api/auth/login", (req, res) => {
  try {
    res.redirect(getAuthUrl());
  } catch (err) {
    res.status(500).send(err.message);
  }
});

app.get("/oauth2callback", async (req, res) => {
  const code = req.query.code;
  if (!code) {
    return res.status(400).send("Missing authorization code.");
  }

  try {
    await saveTokenFromCode(code);
    res.redirect("/?connected=1");
  } catch (err) {
    console.error(err);
    res.status(500).send("OAuth failed: " + err.message);
  }
});

app.post("/api/auth/logout", (req, res) => {
  clearAuth();
  clearState();
  res.json({ ok: true });
});

// Canonical endpoint: /api/run-sync
app.post("/api/run-sync", async (req, res) => {
  if (!isAuthenticated()) {
    return res.status(401).json({ error: "Connect your Google account first." });
  }
  try {
    console.log("[Server] /api/run-sync triggered");
    const auth = getAuthorizedClient();
    const result = await processGmail(auth);
    res.json(result);
  } catch (err) {
    console.error("[Server] /api/run-sync error:", err.message);
    res.status(500).json({ error: err.message });
  }
});
app.post("/api/stop-sync", (req, res) => {
  if (!isAuthenticated()) {
    return res.status(401).json({ error: "Connect your Google account first." });
  }
  console.log("[Server] /api/stop-sync triggered");
  requestStop();
  res.json({ ok: true });
});

// Backward-compat alias
app.post("/api/process", async (req, res) => {
  if (!isAuthenticated()) {
    return res.status(401).json({ error: "Connect your Google account first." });
  }
  try {
    const auth = getAuthorizedClient();
    const result = await processGmail(auth);
    res.json(result);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/logs", async (req, res) => {
  if (!isAuthenticated()) {
    return res.status(401).json({ error: "Not authenticated." });
  }
  const state = loadState();
  if (!state.spreadsheetId) {
    return res.json({ rows: [] });
  }
  try {
    console.log("[Server] /api/logs fetching from Sheet...");
    const auth = getAuthorizedClient();
    const sheets = createSheetsClient(auth);
    const limit = parseInt(req.query.limit, 10) || 100;
    const rows = await getLogRows(sheets, state.spreadsheetId, limit);
    res.json({ rows });
  } catch (err) {
    console.error("[Server] /api/logs error:", err.message);
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/clear-logs", async (req, res) => {
  if (!isAuthenticated()) {
    return res.status(401).json({ error: "Not authenticated." });
  }
  try {
    console.log("[Server] /api/clear-logs triggered (resetting logs and Gmail labels)");
    const auth = getAuthorizedClient();
    await clearAllLogsAndLabels(auth);
    res.json({ ok: true });
  } catch (err) {
    console.error("[Server] /api/clear-logs error:", err.message);
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/download/summary", (req, res) => {
  const summaryPath = path.join(OUTPUT_ROOT, "summary_report.txt");
  if (!fs.existsSync(summaryPath)) {
    return res.status(404).send("No summary yet. Run processing first.");
  }
  res.download(summaryPath, "summary_report.txt");
});

const server = app.listen(PORT, () => {
  console.log(`Gmail-to-Drive automation running at http://localhost:${PORT}`);
  console.log(`OAuth redirect URI: http://localhost:${PORT}/oauth2callback`);
});
server.setTimeout(300000); // 5 minutes
