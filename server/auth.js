const fs = require("fs");
const { google } = require("googleapis");
const {
  CREDENTIALS_PATH,
  TOKEN_PATH,
  REDIRECT_URI,
  SCOPES,
} = require("./config");

function loadCredentials() {
  try {
    return JSON.parse(fs.readFileSync(CREDENTIALS_PATH, "utf8"));
  } catch (err) {
    throw new Error("Failed to load credentials.json. Please create it by following the setup instructions.");
  }
}

function createOAuthClient() {
  const credentials = loadCredentials();
  const keys = credentials.installed || credentials.web || credentials;
  const { client_id, client_secret } = keys;
  return new google.auth.OAuth2(client_id, client_secret, REDIRECT_URI);
}

function isAuthenticated() {
  return fs.existsSync(TOKEN_PATH);
}

function getAuthUrl() {
  const client = createOAuthClient();
  return client.generateAuthUrl({
    access_type: "offline",
    scope: SCOPES,
    prompt: "consent",
  });
}

async function saveTokenFromCode(code) {
  const client = createOAuthClient();
  const { tokens } = await client.getToken(code);
  fs.writeFileSync(TOKEN_PATH, JSON.stringify(tokens, null, 2));
  return tokens;
}

function getAuthorizedClient() {
  if (!isAuthenticated()) return null;

  const client = createOAuthClient();
  const tokens = JSON.parse(fs.readFileSync(TOKEN_PATH, "utf8"));
  client.setCredentials(tokens);

  client.on("tokens", (newTokens) => {
    const existing = JSON.parse(fs.readFileSync(TOKEN_PATH, "utf8"));
    fs.writeFileSync(
      TOKEN_PATH,
      JSON.stringify({ ...existing, ...newTokens }, null, 2)
    );
  });

  return client;
}

function clearAuth() {
  if (fs.existsSync(TOKEN_PATH)) fs.unlinkSync(TOKEN_PATH);
}

async function getProfileEmail(auth) {
  const gmail = google.gmail({ version: "v1", auth });
  const profile = await gmail.users.getProfile({ userId: "me" });
  return profile.data.emailAddress;
}

module.exports = {
  getAuthUrl,
  saveTokenFromCode,
  getAuthorizedClient,
  isAuthenticated,
  clearAuth,
  getProfileEmail,
};
