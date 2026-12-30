(() => {
  const $ = (id) => document.getElementById(id);
  // All page content goes through el(), which only ever sets text, never HTML.
  function el(tag, props = {}, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (k in n && !k.startsWith('aria')) n[k] = v;
      else n.setAttribute(k, v);
    }
    n.append(...kids.filter((x) => x != null));
    return n;
  }
  let toastTimer;
  function toast(msg) {
    $('toast').textContent = msg; $('toast').classList.add('on');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => $('toast').classList.remove('on'), 2200);
  }
  async function copy(text) {
    let ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; } catch {
      const back = document.activeElement;
      const t = el('textarea', { value: text }); document.body.append(t); t.select();
      try { ok = document.execCommand('copy'); } catch {}
      t.remove(); back?.focus();
    }
    toast(ok ? 'Copied. Save it in your password app first.' : 'Could not copy. Click the label and press Command-C.');
  }

  /* ---------- tabs ---------- */
  const tabs = ['strengthen', 'checkup'];
  function show(name) {
    for (const t of tabs) {
      const on = t === name;
      $('tab-' + t).setAttribute('aria-selected', on); $('tab-' + t).tabIndex = on ? 0 : -1; $(t).hidden = !on;
    }
  }
  for (const t of tabs) {
    $('tab-' + t).addEventListener('click', () => show(t));
    $('tab-' + t).addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      const other = tabs.find((x) => x !== t); show(other); $('tab-' + other).focus();
    });
  }

  /* ---------- strengthen ---------- */
  const STYLES = {
    keep: ['Keep it, add to it', 'Your password with four random words on the end. Easiest to remember.'],
    phrase: ['Fresh phrase', 'Six random words. Good for the one password you type to unlock your password app.'],
    random: ['Fully random', 'For anything your password app fills in for you. Works on fussy sites too.'],
  };
  const meter = (m) => {
    const lit = Math.max(1, Math.min(10, Math.round(m.log10 / 1.6)));
    return el('div', { class: 'meter', 'aria-hidden': 'true' }, ...Array.from({ length: 10 }, (_, i) => el('i', { class: i < lit ? 'on' : '' })));
  };
  const reasons = (m) => {
    const list = m.listed ? ['This exact password is on the lists attackers start with.', ...m.patterns.filter((p) => p !== 'common').map((p) => Engine.PATTERNS[p])]
      : m.patterns.map((p) => Engine.PATTERNS[p]);
    if (!list.length && m.log10 < 10) list.push('It is too short.');
    return list;
  };
  function verdict(m) {
    const say = el('p', { class: 'say' }, 'This is ', el('b', {}, m.grade), `. It would take ${Engine.crackTime(m.log10)} to guess.`);
    const why = reasons(m);
    const box = el('div', { class: m.grade.replace(' ', '-') }, meter(m), say);
    if (why.length) box.append(el('ul', { class: 'why' }, ...why.slice(0, 3).map((w) => el('li', {}, w))));
    else if (m.log10 >= 14) box.append(el('p', { class: 'why' }, 'Keep it, as long as you use it in only one place.'));
    return box;
  }
  function recipe(style) {
    const [name, about] = STYLES[style];
    let cur;
    const tape = el('code', { class: 'tape' }), info = el('span');
    const roll = () => {
      cur = Engine.strengthen(style, $('pw').value, WORDS);
      tape.textContent = cur.password;
      info.textContent = `${cur.password.length} characters, ${Engine.crackTime(cur.log10)} to guess`;
    };
    roll();
    return el('article', { class: 'recipe' }, el('h3', {}, name), el('p', {}, about), tape,
      el('div', { class: 'acts' },
        el('button', { type: 'button', class: style === 'keep' ? 'primary' : 'btn', 'aria-label': `Copy: ${name}`, onclick: () => copy(cur.password) }, 'Copy'),
        el('button', { type: 'button', class: 'btn', 'aria-label': `Try another: ${name}`, onclick: roll }, 'Try another'), info));
  }
  function renderStrengthen() {
    const pw = $('pw').value;
    $('recipes').hidden = !pw;
    if (!pw) { $('verdict').replaceChildren(); $('recipes').replaceChildren(); return; }
    $('verdict').replaceChildren(verdict(Engine.measure(pw)));
    $('recipes').replaceChildren(...Object.keys(STYLES).map(recipe),
      el('p', { class: 'note' }, 'Times assume a thief has stolen a site’s password file and is making 10,000 guesses a second. For the new passwords, only the random part is counted, so they hold up even if your old password has leaked. Make a new one for each account.'));
  }
  $('pw').addEventListener('input', renderStrengthen);
  $('pw-show').addEventListener('click', () => {
    const on = $('pw').type === 'password';
    $('pw').type = on ? 'text' : 'password';
    $('pw-show').textContent = on ? 'Hide' : 'Show'; $('pw-show').setAttribute('aria-pressed', on);
  });

  /* ---------- check-up: loading ---------- */
  const SAMPLE = `Title,URL,Username,Password
Gmail,https://mail.google.com,sam@example.com,Biscuit2019
Netflix,https://www.netflix.com,sam@example.com,Biscuit2019
Corner Bakery,https://cornerbakery.example,sam@example.com,Biscuit2019
Spotify,https://spotify.com,sam@example.com,biscuit!23
First Harbor Bank,https://firstharborbank.example,sam_r,Harbor77
Old forum,https://oldforum.example,samr,qwerty123
Library,https://library.example,samr,sunshine
GitHub,https://github.com,samr,tR4vqe-Wm8xKp-3hNzcD
Airline,https://airline.example,sam@example.com,Copper-violin-mosaic-tundra-lentil-58
Power company,https://power.example,sam@example.com,M0nday!2021`;
  let entries = null, filter = 'fix', query = '', openId = null, isSample = false, loadRun = 0;

  function message(text, bad) { $('load-msg').textContent = text; $('load-msg').classList.toggle('bad', !!bad); }

  async function load(text, sample = false) {
    const run = ++loadRun;
    $('mapper').hidden = true; $('mapper').replaceChildren();
    const rows = Engine.parseCSV(text);
    if (!rows.length) return message('That file is empty. Export it again and choose the new file.', true);
    if (rows[0].length < 2) return message('That does not look like a password export. Choose a CSV file.', true);
    const cols = Engine.detectColumns(rows[0]);
    if (!cols) return askColumns(rows, run);
    await run_(rows.slice(1), cols, sample, run);
  }
  async function run_(rows, cols, sample, run) {
    const list = Engine.toEntries(rows, cols);
    if (!list.length) return message('No passwords found in that file. Check that you exported logins, not just notes or passkeys.', true);
    message(`Checking ${list.length} passwords…`);
    await new Promise((r) => setTimeout(r, 20));
    const done = await Engine.audit(list, (i, n) => { if (run === loadRun) message(`Checking ${i} of ${n}…`); });
    if (run !== loadRun) return; // a newer file replaced this one
    entries = done; isSample = sample; filter = 'fix'; query = ''; openId = null;
    if (!entries.some((e) => e.level !== 'fine')) filter = 'all';
    message(''); $('loader').hidden = true; $('report').hidden = false; renderReport();
    $('report').querySelector('h2').focus();
  }
  // Fallback for any app whose column names we do not recognise. Cell contents stay masked: they may be passwords.
  function askColumns(rows, run) {
    message('');
    const width = Math.max(...rows.map((r) => r.length));
    const label = (i) => { const h = (rows[0][i] || '').trim(); return `Column ${i + 1}${h ? ` (${h.slice(0, 2)}…)` : ''}`; };
    const pick = (name, optional) => {
      const s = el('select', { name }, ...(optional ? [el('option', { value: '-1' }, 'Not in this file')] : [el('option', { value: '' }, 'Choose')]),
        ...Array.from({ length: width }, (_, i) => el('option', { value: String(i) }, label(i))));
      return [s, el('label', { class: 'pick' }, el('span', {}, name), s)];
    };
    const [site, siteL] = pick('Site'), [user, userL] = pick('Username', true), [pass, passL] = pick('Password');
    site.required = pass.required = true;
    const head = el('input', { type: 'checkbox' });
    const f = $('mapper');
    f.replaceChildren(el('h3', {}, 'Which column is which?'), el('p', {}, 'Deadbolt does not recognize the headings in this export.'),
      siteL, userL, passL, el('label', {}, head, 'The first row is headings, not a login'),
      el('button', { class: 'primary' }, 'Check passwords'));
    f.onsubmit = (e) => {
      e.preventDefault();
      if (site.value === pass.value || user.value === pass.value) return message('Site, username and password need to be different columns.', true);
      f.hidden = true;
      const c = +site.value;
      run_(head.checked ? rows.slice(1) : rows, { title: c, url: rows.some((r) => /[^\s.]\.[a-z]{2,}/i.test(r[c] || '')) ? c : -1, username: +user.value, password: +pass.value, email: -1 }, false, run);
    };
    f.hidden = false; site.focus();
  }
  async function openFile(file) {
    if (!file) return;
    if (file.size > 20e6) return message('That file is too large to be a password export.', true);
    try { await load(await file.text()); } catch { message('That file could not be read. Export it again as CSV.', true); }
  }
  $('choose').addEventListener('click', () => $('file').click());
  $('file').addEventListener('change', () => { openFile($('file').files[0]); $('file').value = ''; });
  $('sample').addEventListener('click', () => load(SAMPLE, true));
  // Swallow drops everywhere, so a near miss never opens the export in the browser.
  addEventListener('dragover', (e) => { e.preventDefault(); $('drop').classList.toggle('over', $('drop').contains(e.target)); });
  addEventListener('dragleave', (e) => { if (!e.relatedTarget) $('drop').classList.remove('over'); });
  addEventListener('drop', (e) => {
    e.preventDefault(); $('drop').classList.remove('over');
    if (!$('checkup').hidden && !$('loader').hidden) openFile(e.dataTransfer.files[0]);
  });
  function close() {
    entries = null; loadRun++; $('report').replaceChildren(); $('report').hidden = true; $('loader').hidden = false; message('');
    $('choose').focus();
  }
  addEventListener('beforeunload', (e) => { if (entries && !isSample && entries.some((x) => x.fresh && !x.done)) e.preventDefault(); });

  /* ---------- check-up: report ---------- */
  const TAGS = { common: 'Common', reused: 'Reused', weak: 'Weak', lookalike: 'Lookalike' };
  const FILTERS = {
    fix: ['To fix', (e) => e.level !== 'fine' && !e.done], reused: ['Reused', (e) => e.tags.includes('reused') && !e.done],
    weak: ['Weak', (e) => (e.tags.includes('weak') || e.tags.includes('common')) && !e.done],
    lookalike: ['Lookalikes', (e) => e.tags.includes('lookalike') && !e.done],
    good: ['Fine', (e) => e.level === 'fine' || e.done], all: ['All', () => true],
  };
  const names = (list) => {
    const n = [...new Set(list.map((x) => x.title))];
    return n.length > 4 ? `${n.slice(0, 3).join(', ')} and ${n.length - 3} more` : n.length > 1 ? `${n.slice(0, -1).join(', ')} and ${n.at(-1)}` : n[0];
  };
  function advice(e) {
    const out = [];
    if (e.reusedWith.length) {
      const others = e.reusedWith.filter((x) => x.title !== e.title);
      out.push(others.length ? `The same password also opens ${names(others)}. If one of them is breached, they all are.` : 'Another account on this site has the same password.');
    }
    if (e.similarTo.length) out.push(`It is a small variation on your password for ${names(e.similarTo)}. Attackers try those automatically.`);
    if (e.m.log10 < 10) out.push(`It would take ${Engine.crackTime(e.m.log10)} to guess.`);
    if (e.level !== 'fine') out.push(...reasons(e.m));
    if (e.key && e.level !== 'fine') out.unshift('This account matters more than most, because it holds money or can reset your other passwords.');
    return out;
  }

  function renderReport() {
    const total = entries.length, left = entries.filter(FILTERS.fix[1]).length;
    const search = el('input', { type: 'search', class: 'search', placeholder: 'Find an account', 'aria-label': 'Find an account', value: query, oninput: (e) => { query = e.target.value; renderList(); } });
    $('report').replaceChildren(
      el('h2', { class: 'big', tabIndex: -1 }, left ? `${left} of ${total} passwords need changing` : `All ${total} passwords look good`),
      el('p', { class: 'sub' }, left ? 'Worst first. Start at the top and stop whenever you like.' : 'Nothing reused, nothing easy to guess.'),
      isSample ? el('p', { class: 'warn' }, 'These are made-up accounts, so you can see how it works.')
        : el('p', { class: 'warn' }, el('b', {}, 'Delete the exported file when you are finished. '), 'It holds every password in plain text. Empty the Trash too.'),
      el('div', { class: 'bar' }, ...Object.entries(FILTERS).map(([k, [name, fn]]) =>
        el('button', { type: 'button', 'data-f': k, 'aria-pressed': String(filter === k), onclick: () => { filter = k; openId = null; renderReport(); $('report').querySelector(`[data-f=${k}]`).focus(); } }, `${name} ${entries.filter(fn).length}`)), search),
      el('ul', { class: 'list' }),
      el('div', { class: 'bar' }, el('button', { type: 'button', class: 'btn', onclick: close }, 'Close and forget this file')));
    renderList();
  }
  function renderList() {
    const q = query.trim().toLowerCase();
    const list = entries.filter((e) => (FILTERS[filter][1](e) || e.id === openId) && (!q || `${e.title} ${e.username}`.toLowerCase().includes(q)));
    $('report').querySelector('.list').replaceChildren(...(list.length ? list.map(item) : [el('li', { class: 'empty' }, q ? 'No account matches that.' : 'Nothing here.')]));
  }
  function item(e) {
    const open = e.id === openId;
    const status = e.done ? 'Changed' : e.tags.map((t) => TAGS[t]).join(', ') || 'Fine';
    const row = el('button', { type: 'button', class: 'row', 'data-id': e.id, 'aria-expanded': String(open), onclick: () => {
      openId = open ? null : e.id; renderList(); $('report').querySelector(`[data-id="${e.id}"]`)?.focus();
    } }, el('span', { class: 'dot', 'aria-hidden': 'true' }), el('span', { class: 'who' }, el('b', {}, e.title), el('small', {}, e.username || 'No username')),
      el('span', { class: 'tags' }, status), el('span', { class: 'chev', 'aria-hidden': 'true' }));
    return el('li', { class: e.done ? 'done' : e.level }, row, open ? details(e) : null);
  }
  function details(e) {
    const box = el('div', { class: 'more' });
    const why = advice(e);
    box.append(why.length ? el('div', {}, el('h4', {}, 'Why change it'), el('ul', {}, ...why.map((w) => el('li', {}, w)))) : el('p', {}, 'Unique and hard to guess. Leave it alone.'));

    const old = el('code', { class: 'tape old' }, '••••••••••');
    let shown = false;
    const reveal = el('button', { type: 'button', class: 'btn', onclick: () => {
      shown = !shown; old.textContent = shown ? e.password : '••••••••••'; reveal.textContent = shown ? 'Hide' : 'Show';
    } }, 'Show');
    box.append(el('div', {}, el('h4', {}, 'Password now'), el('div', { class: 'acts' }, old, reveal)));
    if (e.level === 'fine') return box;

    e.fresh ||= {}; e.style ||= 'random';
    const tape = el('code', { class: 'tape' });
    const draw = (again) => {
      if (again || !e.fresh[e.style]) e.fresh[e.style] = Engine.strengthen(e.style, e.password, WORDS).password;
      tape.textContent = e.fresh[e.style];
    };
    draw();
    const swap = el('div', { class: 'swap', role: 'radiogroup', 'aria-label': 'Kind of password' }, ...[['random', 'Fully random'], ['phrase', 'Fresh phrase'], ['keep', 'Keep it, add to it']].map(([k, label]) =>
      el('label', {}, el('input', { type: 'radio', name: 'style', checked: e.style === k, onchange: () => { e.style = k; draw(); } }), label)));
    box.append(el('div', {}, el('h4', {}, 'Change it to'), swap, tape,
      el('div', { class: 'acts' },
        el('button', { type: 'button', class: 'primary', onclick: () => copy(e.fresh[e.style]) }, 'Copy'),
        el('button', { type: 'button', class: 'btn', onclick: () => draw(true) }, 'Try another'),
        e.host ? el('a', { class: 'btn', href: `https://${e.host}/`, target: '_blank', rel: 'noopener noreferrer' }, 'Open site') : null,
        el('button', { type: 'button', class: 'btn', onclick: () => {
          e.done = !e.done; openId = null; renderReport();
          ($('report').querySelector('.row') || $('report').querySelector('h2')).focus({ preventScroll: true });
        } }, e.done ? 'Not changed yet' : 'Mark as changed'))));
    return box;
  }
  $('pw').focus();
})();
