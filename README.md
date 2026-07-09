# Gmail → Drive Automation

Real Gmail-to-Drive workflow using the **Gmail API**, **Google Drive API**, and **Google Sheets API**.  
A Vue 3 frontend triggers a Node/Express backend that reads your inbox, saves attachments and email copies to Drive, logs every run to a Google Sheet, and labels processed messages so they are skipped on future runs.

> Built with Vue 3 (CDN, no build step) + Node.js/Express + `googleapis` SDK. Not Google Apps Script.

---

## Quick start

```bash
git clone <your-repo-url>
cd automation-simulator
npm install
npm start
# → http://localhost:3000
```

---

## Setup

### 1. Google Cloud Console

1. Go to [console.cloud.google.com](https://console.cloud.google.com/) and create a project.
2. Enable these three APIs:
   - **Gmail API**
   - **Google Drive API**
   - **Google Sheets API**
3. Configure the **OAuth consent screen**:
   - User type: **External** (fine for local/testing)
   - Add your own Gmail address as a **test user**
4. Create an **OAuth 2.0 Client ID**:
   - Application type: **Web application** (or Desktop app)
   - If Web application, add this **Authorized redirect URI**:
     ```
     http://localhost:3000/oauth2callback
     ```
5. Download the JSON and save it as **`credentials.json`** in the project root.

> ⚠️ Never commit `credentials.json` or `token.json` to version control. Both are gitignored.

---

### 2. Environment variables

All variables are optional — the defaults work out of the box for local use.

| Variable | Default | Description |
|---|---|---|
| `PORT` | `3000` | Port the Express server listens on |
| `REDIRECT_URI` | `http://localhost:3000/oauth2callback` | OAuth2 callback URL (must match Google Cloud Console) |
| `DRIVE_ROOT_NAME` | `Gmail Automation` | Name of the root folder created in Google Drive |
| `SHEET_TITLE` | `Gmail Automation Log` | Title of the Google Sheet that stores log rows |
| `PROCESSED_LABEL_NAME` | `Processed` | Gmail label applied to emails after processing |
| `GMAIL_QUERY` | `in:inbox` | Gmail search query used to find emails to process |
| `MAX_EMAILS` | `50` | Maximum emails to scan per run |

To override, create a `.env` file or export variables before running:

```bash
export GMAIL_QUERY="in:inbox is:unread"
export MAX_EMAILS=20
npm start
```

---

### 3. credentials.json format

The file downloaded from Google Cloud Console looks like this (Web application type):

```json
{
  "web": {
    "client_id": "YOUR_CLIENT_ID.apps.googleusercontent.com",
    "client_secret": "YOUR_CLIENT_SECRET",
    "redirect_uris": ["http://localhost:3000/oauth2callback"],
    ...
  }
}
```

Or for Desktop app type, the top-level key is `"installed"` instead of `"web"`. Both are supported.

---

## How to use

1. Open `http://localhost:3000`
2. Click **Connect Google Account** → approve Gmail, Drive, and Sheets scopes
3. Send yourself a few test emails with attachments (or use existing inbox mail)
4. Click **Run Sync**
5. Check the **Recent Log Entries** table — it pulls live from the Google Sheet
6. Open the linked **Drive folder** and **Google Sheet** to verify results
7. Click **Run Sync** again — emails already labeled `Processed` are skipped

---

## What gets created

| Output | Location |
|---|---|
| Drive root folder | `Gmail Automation` in your Google Drive |
| Sender subfolders | One folder per unique sender (e.g. `Jane_Smith`) |
| Email copies | `{messageId}_email_copy.txt` per email |
| Attachments | Real files from Gmail, uploaded to the sender folder |
| Google Sheet log | `Gmail Automation Log` — 10 columns per processed email |
| Gmail label | `Processed` added to handled messages |
| Local summary | `output/summary_report.txt` |

---

## API endpoints

| Method | Path | Description |
|---|---|---|
| `GET` | `/api/auth/status` | Returns auth state and linked resource URLs |
| `GET` | `/api/auth/login` | Redirects to Google OAuth consent screen |
| `GET` | `/oauth2callback` | OAuth2 callback — saves token, redirects to `/` |
| `POST` | `/api/auth/logout` | Clears stored token |
| `POST` | `/api/run-sync` | **Main endpoint** — triggers one processing pass, returns JSON summary |
| `GET` | `/api/logs?limit=100` | Returns recent rows from the Google Sheet |
| `GET` | `/api/download/summary` | Downloads `output/summary_report.txt` |

---

## Google Sheet columns

| # | Column | Description |
|---|---|---|
| 1 | Sender Name | Parsed display name |
| 2 | Sender Email | Sender email address |
| 3 | Subject | Email subject line |
| 4 | Date | Email Date header |
| 5 | Email Copy File Name | Filename of the `.txt` copy uploaded to Drive |
| 6 | Attachment File Names | Semicolon-separated list of attachment filenames |
| 7 | Folder Path | Drive folder web link for the sender |
| 8 | Number of Attachments | Count of attachments saved |
| 9 | Date Processed | ISO timestamp of when the row was logged |
| 10 | Status | `Success` or `Error: <message>` |

---

## Project structure

```
automation-simulator/
├── server/
│   ├── server.js      Express routes: OAuth + /api/run-sync + /api/logs
│   ├── auth.js        OAuth2 flow, token read/write
│   ├── gmail.js       List messages, fetch attachments, apply label
│   ├── drive.js       Create sender folders, upload files (text + binary)
│   ├── sheets.js      Create/update Sheet, append rows, read log rows
│   ├── processor.js   Orchestrates the full workflow end-to-end
│   ├── config.js      Scopes, paths, env variable defaults
│   └── state.js       Persists Drive folder ID + Sheet ID to app-state.json
├── public/
│   ├── index.html     Vue 3 dashboard (CDN, no build step)
│   └── style.css      Dark theme, responsive layout
├── credentials.json   ← you create this (gitignored)
├── token.json         ← auto-created after first OAuth login (gitignored)
├── app-state.json     ← auto-created, stores Drive/Sheet IDs (gitignored)
└── output/            Local summary report
```

---

## Known limitations

- Single-user, local-only demo — one Google account per machine
- OAuth tokens stored in plain `token.json` on disk (fine for local, not production)
- No retry queue for partial failures; errors are reported in the API response and logged to the Sheet
- `drive.file` scope only accesses files/folders **created by this app**
- Processes up to `MAX_EMAILS` (default 50) inbox messages per run

---

## Loom video

`<add link here — show: OAuth connect, Run Sync, Drive folders, Sheet log, second run skipping processed emails>`

---

## Why not Apps Script?

Apps Script is well-suited for Gmail/Drive/Sheets workflows, but this project demonstrates the same automation using a **Vue 3 + Node.js/Express** stack with OAuth2 and the official `googleapis` SDK — closer to how production web applications integrate with Google services.
