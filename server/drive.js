const { google } = require("googleapis");
const { Readable } = require("stream");
const { DRIVE_ROOT_NAME } = require("./config");
const { loadState, updateState } = require("./state");

function escapeQueryString(value) {
  return value.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}

function createDriveClient(auth) {
  return google.drive({ version: "v3", auth });
}

async function findFolderByName(drive, name, parentId) {
  const parentClause = parentId ? `'${parentId}' in parents and ` : "";
  const q =
    `${parentClause}name='${escapeQueryString(name)}' ` +
    "and mimeType='application/vnd.google-apps.folder' and trashed=false";

  console.log(`[Drive] Searching for folder: "${name}"`);
  const res = await drive.files.list({
    q,
    fields: "files(id, name, webViewLink)",
    spaces: "drive",
  });

  return res.data.files?.[0] || null;
}

async function createFolder(drive, name, parentId) {
  const requestBody = {
    name,
    mimeType: "application/vnd.google-apps.folder",
  };
  if (parentId) requestBody.parents = [parentId];

  console.log(`[Drive] Creating folder: "${name}"`);
  const res = await drive.files.create({
    requestBody,
    fields: "id, name, webViewLink",
  });
  console.log(`[Drive] Folder created: ${res.data.id}`);
  return res.data;
}

async function findOrCreateFolder(drive, name, parentId) {
  const existing = await findFolderByName(drive, name, parentId);
  if (existing) return existing;
  return createFolder(drive, name, parentId);
}

async function ensureDriveRoot(drive) {
  const state = loadState();
  if (state.driveRootFolderId) {
    try {
      console.log(`[Drive] Verifying root folder: ${state.driveRootFolderId}`);
      const res = await drive.files.get({
        fileId: state.driveRootFolderId,
        fields: "id, name, webViewLink",
      });
      console.log(`[Drive] Root folder OK: "${res.data.name}"`);
      return res.data;
    } catch {
      console.warn("[Drive] Root folder missing — recreating.");
    }
  }

  const folder = await createFolder(drive, DRIVE_ROOT_NAME);
  updateState({
    driveRootFolderId: folder.id,
    driveRootFolderUrl: folder.webViewLink,
  });
  return folder;
}

async function getOrCreateSenderFolder(drive, rootFolderId, folderName) {
  return findOrCreateFolder(drive, folderName, rootFolderId);
}

async function uploadTextFile(drive, parentId, filename, content) {
  console.log(`[Drive] Uploading text file: "${filename}"`);
  const res = await drive.files.create({
    requestBody: {
      name: filename,
      parents: [parentId],
    },
    media: {
      mimeType: "text/plain",
      body: Readable.from([content]),
    },
    fields: "id, name, webViewLink",
  });
  console.log(`[Drive] Uploaded: ${res.data.id}`);
  return res.data;
}

async function uploadBinaryFile(drive, parentId, filename, mimeType, data) {
  console.log(`[Drive] Uploading binary file: "${filename}" (${mimeType}, ${data.length} bytes)`);
  const res = await drive.files.create({
    requestBody: {
      name: filename,
      parents: [parentId],
    },
    media: {
      mimeType,
      body: Readable.from([data]),
    },
    fields: "id, name, webViewLink",
  });
  console.log(`[Drive] Uploaded: ${res.data.id}`);
  return res.data;
}

module.exports = {
  createDriveClient,
  ensureDriveRoot,
  getOrCreateSenderFolder,
  uploadTextFile,
  uploadBinaryFile,
};
