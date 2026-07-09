const fs = require("fs");
const { STATE_PATH } = require("./config");

function loadState() {
  if (!fs.existsSync(STATE_PATH)) return {};
  return JSON.parse(fs.readFileSync(STATE_PATH, "utf8"));
}

function saveState(state) {
  fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 2));
}

function updateState(partial) {
  const state = { ...loadState(), ...partial };
  saveState(state);
  return state;
}
function clearState() {
  if (fs.existsSync(STATE_PATH)) fs.unlinkSync(STATE_PATH);
}

module.exports = { loadState, saveState, updateState, clearState };
