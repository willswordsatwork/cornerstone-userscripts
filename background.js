// Copy Kit background worker: registers the userscripts that are switched on.
//
// The userscripts run inside Cornerstone's page ("world": "MAIN"), where they cannot read the
// extension's settings. So instead of listing them in manifest.json, this worker registers the
// ones that are on (scripts.json lists them all), and registers them again when the settings
// change. A script that is off is not loaded at all. Changes apply when a Cornerstone page loads.
//
// Settings in chrome.storage.sync:
//   "allOff"   = true when the master switch is off: no script is registered, whatever "disabled" says.
//   "disabled" = the ids (from scripts.json) switched off one by one. Everything else is on, so a
//                script added in a later version starts on.

let queue = Promise.resolve();

async function loadScripts() {
  const res = await fetch(chrome.runtime.getURL('scripts.json'));
  return res.json();
}

async function sync() {
  const scripts = await loadScripts();
  const { disabled = [], allOff = false } = await chrome.storage.sync.get(['disabled', 'allOff']);
  const registered = await chrome.scripting.getRegisteredContentScripts();
  if (registered.length) await chrome.scripting.unregisterContentScripts({ ids: registered.map(s => s.id) });
  const on = allOff ? [] : scripts.filter(s => !disabled.includes(s.id));
  if (on.length) {
    await chrome.scripting.registerContentScripts(on.map(s => ({
      id: s.id,
      js: s.files,
      matches: s.matches,
      runAt: 'document_idle',
      world: 'MAIN',
      allFrames: !!s.allFrames,
      persistAcrossSessions: true
    })));
  }
}

// One update at a time, in order.
function resync() {
  queue = queue.then(sync).catch(e => console.error('Copy Kit: could not register the scripts.', e));
  return queue;
}

chrome.runtime.onInstalled.addListener(resync);   // install and every update
chrome.runtime.onStartup.addListener(resync);
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'sync' && (changes.disabled || changes.allOff)) resync();
});
