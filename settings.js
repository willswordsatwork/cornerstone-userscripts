// Copy Kit settings: a master switch, then one switch per tool in scripts.json.
// chrome.storage.sync "allOff" = true when the master switch is off; background.js then
// registers no tools at all. "disabled" = the ids of the tools switched off one by one; it is
// kept while the master switch is off, so turning it back on restores those choices.
(async function () {
  const list = document.getElementById('list');
  const status = document.getElementById('status');
  const master = document.getElementById('sw-all');
  const DEFAULT_NOTE = status.textContent;
  document.getElementById('version').textContent = 'Version ' + chrome.runtime.getManifest().version + '.';
  const scripts = await (await fetch(chrome.runtime.getURL('scripts.json'))).json();
  const { disabled = [], allOff = false } = await chrome.storage.sync.get(['disabled', 'allOff']);
  const boxes = [];
  let timer = null;
  let saving = Promise.resolve();
  function say(text, kind) {
    status.textContent = text;
    status.className = 'note' + (kind ? ' ' + kind : '');
    clearTimeout(timer);
    if (kind === 'saved') timer = setTimeout(() => say(DEFAULT_NOTE), 4000);
  }
  // Grey out the tool switches while the master switch is off. Their own on/off state stays as
  // it is, so the list still shows what will run once the master switch is turned back on.
  function showMaster(on) {
    master.checked = on;
    list.classList.toggle('paused', !on);
    boxes.forEach(b => { b.disabled = !on; });
  }
  // One save at a time, so two quick changes cannot overwrite each other.
  function save(task) { saving = saving.then(task); }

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
      save(async () => {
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
    boxes.push(box);
    li.append(text, sw);
    list.append(li);
  }

  showMaster(!allOff);
  if (allOff) say('All tools are off. Turn on All tools to use them again.');

  master.addEventListener('change', () => {
    const on = master.checked;
    showMaster(on);
    save(async () => {
      try {
        await chrome.storage.sync.set({ allOff: !on });
        say((on ? 'All tools are on again, as set below' : 'All tools are off') + '. Reload any open Cornerstone page for the change to apply.', 'saved');
      } catch (e) {
        showMaster(!on);
        say('Could not save the setting: ' + (e.message || e), 'error');
      }
    });
  });
})();
