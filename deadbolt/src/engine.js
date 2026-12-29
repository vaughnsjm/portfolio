/* Deadbolt engine: no DOM, no network, no storage. */
const Engine = (() => {
  const GUESSES_PER_SEC = 1e4; // stolen database, properly slow-hashed

  /* ---------- randomness ---------- */
  function randInt(n) {
    const buf = new Uint32Array(1), limit = Math.floor(2 ** 32 / n) * n;
    do crypto.getRandomValues(buf); while (buf[0] >= limit);
    return buf[0] % n;
  }
  const pick = (list) => list[randInt(list.length)];
  const cap = (w) => w[0].toUpperCase() + w.slice(1);

  /* ---------- recipes ---------- */
  const ALPHABET = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no l I O 0 1

  // Strength counts only the random part, so it holds even if the old password has leaked.
  function strengthen(style, base, words) {
    let password, log10;
    if (style === 'keep') {
      const w = Array.from({ length: 4 }, () => pick(words));
      password = `${base}-${cap(w[0])}-${w.slice(1).join('-')}-${10 + randInt(90)}`;
      log10 = 4 * Math.log10(words.length) + Math.log10(90);
    } else if (style === 'phrase') {
      const w = Array.from({ length: 6 }, () => pick(words));
      password = `${cap(w[0])}-${w.slice(1).join('-')}-${10 + randInt(90)}`;
      log10 = 6 * Math.log10(words.length) + Math.log10(90);
    } else {
      let s;
      do s = Array.from({ length: 18 }, () => pick(ALPHABET)).join('');
      while (!(/[a-z]/.test(s) && /[A-Z]/.test(s) && /\d/.test(s)));
      password = s.match(/.{6}/g).join('-');
      log10 = 18 * Math.log10(ALPHABET.length);
    }
    return { style, password, log10 };
  }

  /* ---------- measuring ---------- */
  function crackTime(log10) {
    const s = 10 ** log10 / 2 / GUESSES_PER_SEC;
    const say = (n, unit) => { n = Math.max(1, Math.round(n)); return `about ${n} ${unit}${n === 1 ? '' : 's'}`; };
    if (s < 1) return 'less than a second';
    if (s < 60) return say(s, 'second');
    if (s < 3600) return say(s / 60, 'minute');
    if (s < 86400) return say(s / 3600, 'hour');
    if (s < 86400 * 60) return say(s / 86400, 'day');
    if (s < 86400 * 730) return say(s / 86400 / 30.4, 'month');
    const y = s / 31557600;
    if (y < 100) return say(y, 'year');
    if (y < 1e4) return 'centuries';
    if (y < 1e6) return 'thousands of years';
    if (y < 1e9) return 'millions of years';
    return 'billions of years';
  }

  const grade = (log10) =>
    log10 < 6 ? 'very weak' : log10 < 8 ? 'weak' : log10 < 10 ? 'so-so' : log10 < 14 ? 'good' : 'strong';

  const PATTERNS = {
    common: 'It contains one of the most common passwords, which are the first things tried.',
    word: 'It is built on an everyday word or name.',
    leet: 'Swapping letters for symbols (a to @, o to 0) does not slow anyone down.',
    keys: 'It follows a line of keys on the keyboard.',
    seq: 'It counts in order, like abc or 123.',
    repeat: 'It repeats the same characters.',
    date: 'It includes a year or date.',
    personal: 'It includes your username or the name of the site.',
  };

  function measure(password, hints = []) {
    const r = zxcvbn(password.slice(0, 100), hints);
    const found = new Set();
    for (const m of r.sequence) {
      if (m.pattern === 'dictionary') {
        if (m.dictionary_name === 'user_inputs') found.add('personal');
        else if (m.dictionary_name === 'passwords' && m.rank <= 3000) found.add('common');
        else if (m.token.length > 3) found.add('word');
        if (m.l33t && m.token.length > 3) found.add('leet');
      } else if (m.pattern === 'spatial') found.add('keys');
      else if (m.pattern === 'sequence') found.add('seq');
      else if (m.pattern === 'repeat') found.add('repeat');
      else if (m.pattern === 'date' || m.pattern === 'regex') found.add('date');
    }
    const whole = r.sequence.length === 1 && r.sequence[0].pattern === 'dictionary' &&
      r.sequence[0].dictionary_name === 'passwords';
    const log10 = r.guesses_log10;
    return { log10, grade: grade(log10), listed: whole, patterns: log10 < 14 ? [...found] : [] };
  }

  /* ---------- reading exports ---------- */
  function parseCSV(text) {
    text = text.replace(/^\uFEFF/, '');
    const first = text.split(/\r?\n/, 1)[0];
    const delim = [',', ';', '\t'].sort((a, b) => first.split(b).length - first.split(a).length)[0];
    const rows = [];
    let row = [], cell = '', quoted = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (quoted) {
        if (c !== '"') cell += c;
        else if (text[i + 1] === '"') { cell += '"'; i++; }
        else quoted = false;
      } else if (c === '"' && cell === '') quoted = true;
      else if (c === delim) { row.push(cell); cell = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(cell); rows.push(row); row = []; cell = '';
      } else cell += c;
    }
    if (cell || row.length) { row.push(cell); rows.push(row); }
    return rows.filter((r) => r.some((x) => x.trim()));
  }

  const ALIASES = {
    password: ['password', 'loginpassword', 'pass', 'pwd'],
    username: ['username', 'loginusername', 'loginname', 'login', 'user', 'email', 'emailaddress'],
    email: ['email'],
    url: ['url', 'loginuri', 'website', 'websiteurl', 'site', 'uri', 'address', 'weburl'],
    title: ['title', 'name', 'account', 'service', 'itemname'],
  };

  function detectColumns(header) {
    const names = header.map((h) => h.toLowerCase().replace(/[^a-z]/g, ''));
    const cols = {};
    for (const [field, options] of Object.entries(ALIASES)) {
      cols[field] = -1;
      for (const o of options) if (names.includes(o)) { cols[field] = names.indexOf(o); break; }
    }
    return cols.password >= 0 && (cols.url >= 0 || cols.title >= 0) ? cols : null;
  }

  function hostOf(raw) {
    raw = (raw || '').trim();
    if (!raw) return '';
    try {
      const u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(raw) && !/^[^/]+:\d/.test(raw) ? raw : `https://${raw}`);
      if (!/^https?:$/.test(u.protocol)) return '';
      return u.hostname.toLowerCase();
    } catch { return ''; }
  }

  function siteOf(host) {
    if (/^[\d.]+$/.test(host)) return host;
    const p = host.split('.');
    const n = p.length > 2 && p.at(-1).length === 2 && /^(co|com|org|net|gov|ac|edu)$/.test(p.at(-2)) ? 3 : 2;
    return p.slice(-n).join('.');
  }

  function toEntries(rows, cols) {
    const seen = new Set(), out = [];
    for (const r of rows) {
      const get = (f) => (cols[f] >= 0 ? r[cols[f]] || '' : '');
      const password = get('password');
      if (!password) continue; // passkey-only logins, secure notes
      const username = (get('username') || get('email')).trim();
      // Some managers put several addresses in one cell.
      const host = hostOf(get('url').split(/[\s,]+/).find(Boolean));
      const site = host ? siteOf(host) : '';
      let title = get('title').trim();
      if (!title || site) title = site || title || 'Untitled';
      const key = JSON.stringify([title.toLowerCase(), username.toLowerCase(), password]);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ id: out.length, title, site, host, username, password });
    }
    return out;
  }

  /* ---------- audit ---------- */
  const KEY_SITES = new Set(('google.com gmail.com apple.com icloud.com microsoft.com live.com outlook.com yahoo.com ' +
    'proton.me fastmail.com aol.com paypal.com venmo.com cash.app chase.com bankofamerica.com wellsfargo.com citi.com ' +
    'capitalone.com americanexpress.com discover.com schwab.com fidelity.com vanguard.com coinbase.com stripe.com ' +
    'amazon.com github.com dropbox.com irs.gov ssa.gov id.me login.gov').split(' '));
  const isKey = (e) => KEY_SITES.has(e.site) || /bank|credit ?union|(^|[^a-z])mail/i.test(`${e.title} ${e.host}`);

  const LEET = { '@': 'a', 4: 'a', 3: 'e', 0: 'o', 1: 'i', '!': 'i', $: 's', 5: 's', 7: 't' };
  const unleet = (s) => s.toLowerCase().replace(/[@4301!$57]/g, (c) => LEET[c]);
  const nameTokens = (e) => {
    const t = [e.site ? e.site.split('.')[0] : e.title.toLowerCase()];
    if (e.username) t.push(...e.username.toLowerCase().split(/[@.\s_+-]+/).filter((x) => !/^(com|net|org|gmail|icloud|yahoo|outlook|hotmail)$/.test(x)));
    return t.filter((x) => x.length >= 4);
  };

  // What is left once the usual tweaks (digits, symbols, capitals, site name) are undone.
  function rootOf(e) {
    let s = e.password.toLowerCase();
    if (e.site) s = s.split(e.site.split('.')[0]).join('');
    s = unleet(s.replace(/^[^a-z]+|[^a-z]+$/g, ''));
    return s.length >= 4 ? s : '';
  }

  function groupBy(list, fn) {
    const m = new Map();
    for (const x of list) { const k = fn(x); if (k) m.has(k) ? m.get(k).push(x) : m.set(k, [x]); }
    return m;
  }

  function measureEntry(e) {
    const hints = nameTokens(e);
    e.m = measure(e.password, hints);
    const plain = unleet(e.password);
    if (e.m.log10 < 14 && !e.m.patterns.includes('personal') && hints.some((h) => plain.includes(unleet(h))))
      e.m.patterns.push('personal');
  }

  function link(entries) {
    const same = groupBy(entries, (e) => e.password);
    const roots = groupBy(entries, rootOf);
    for (const e of entries) {
      e.key = isKey(e);
      e.reusedWith = same.get(e.password).filter((x) => x !== e);
      e.similarTo = (roots.get(rootOf(e)) || []).filter((x) => x.password !== e.password);
      const reused = e.reusedWith.length > 0, similar = e.similarTo.length > 0;
      const weak = e.m.log10 < 10;
      e.tags = [];
      if (e.m.listed) e.tags.push('common');
      if (reused) e.tags.push('reused');
      if (weak && !e.m.listed) e.tags.push('weak');
      if (similar) e.tags.push('lookalike');
      e.level = e.m.listed || reused || e.m.log10 < 6 ? 'now' : e.tags.length ? 'soon' : 'fine';
      e.rank = { now: 200, soon: 100, fine: 0 }[e.level] + (e.key ? 50 : 0) +
        Math.min(e.reusedWith.length, 10) * 2 + (20 - Math.min(20, e.m.log10));
    }
    return entries.sort((a, b) => b.rank - a.rank || a.title.localeCompare(b.title));
  }

  async function audit(entries, onProgress = () => {}) {
    const cache = new Map();
    let t = Date.now();
    for (let i = 0; i < entries.length; i++) {
      const k = entries[i].password + '\0' + nameTokens(entries[i]).join('\0');
      if (cache.has(k)) entries[i].m = cache.get(k);
      else { measureEntry(entries[i]); cache.set(k, entries[i].m); }
      if (Date.now() - t > 40) { onProgress(i + 1, entries.length); await new Promise((r) => setTimeout(r)); t = Date.now(); }
    }
    return link(entries);
  }

  return { strengthen, measure, crackTime, grade, PATTERNS, parseCSV, detectColumns, toEntries, audit, hostOf, siteOf };
})();
