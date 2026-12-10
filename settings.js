// Copy Kit settings: one switch per tool in scripts.json. The ids of the tools that are off are kept
// in chrome.storage.sync "disabled"; background.js registers the rest.

(async function () {
  const list = document.getElementById('list');
  const status = document.getElementById('status');
  const DEFAULT_NOTE = status.textContent;
  document.getElementById('version').textContent = 'Version ' + chrome.runtime.getManifest().version + '.';

  const scripts = await (await fetch(chrome.runtime.getURL('scripts.json'))).json();
  const { disabled = [] } = await chrome.storage.sync.get('disabled');

  let timer = null;
  let saving = Promise.resolve();
  function say(text, kind) {
    status.textContent = text;
    status.className = 'note' + (kind ? ' ' + kind : '');
    clearTimeout(timer);
    if (kind === 'saved') timer = setTimeout(() => say(DEFAULT_NOTE), 4000);
  }

  for (const s of scripts) {
    const id = 'sw-' + s.id;
    const li = document.createElement('li');

    const text = document.createElement('div');
    const name = document.createElement('label');
    name.className = 'name';
    name.htmlFor = id;
    name.textContent = s.name;
    const desc = document.createElement('div');
    desc.className = 'desc';
    desc.id = id + '-desc';
    desc.textContent = s.description;
    const where = document.createElement('div');
    where.className = 'where';
    where.textContent = 'Runs on: ' + s.where;
    text.append(name, desc, where);

    const sw = document.createElement('span');
    sw.className = 'switch';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.id = id;
    box.setAttribute('role', 'switch');
    box.setAttribute('aria-describedby', desc.id);
    box.checked = !disabled.includes(s.id);
    const track = document.createElement('span');
    track.className = 'track';
    track.setAttribute('aria-hidden', 'true');
    sw.append(box, track);

    box.addEventListener('change', () => {
      const on = box.checked;
      // One save at a time, so two quick changes cannot overwrite each other.
      saving = saving.then(async () => {
        try {
          const cur = (await chrome.storage.sync.get('disabled')).disabled || [];
          const next = on ? cur.filter(x => x !== s.id) : Array.from(new Set([...cur, s.id]));
          await chrome.storage.sync.set({ disabled: next });
          say(s.name + (on ? ' is on' : ' is off') + '. Reload any open Cornerstone page for the change to apply.', 'saved');
        } catch (e) {
          box.checked = !on;
          say('Could not save the setting: ' + (e.message || e), 'error');
        }
      });
    });

    li.append(text, sw);
    list.append(li);
  }
})();
