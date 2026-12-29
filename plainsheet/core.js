// Pure logic: no page access, so it can be tested on its own.
const Core = (() => {
  const letter = (i) => { let s = ""; for (i++; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s; return s; };
  const blank = (v) => v === null || v === undefined || String(v).trim() === "";
  const num = (v) => {
    if (typeof v === "number") return v;
    if (blank(v) || v instanceof Date) return null;
    let s = String(v).trim();
    const negative = /^\(.*\)$/.test(s);
    s = s.replace(/^\(|\)$/g, "").replace(/[$,\s]/g, "");
    if (!/^-?(\d+(\.\d+)?|\.\d+)%?$/.test(s) || /^-?0\d/.test(s)) return null; // keep IDs like 007 as text
    let n = parseFloat(s);
    if (s.endsWith("%")) n /= 100;
    return negative ? -n : n;
  };
  const key = (v) => (v instanceof Date ? v.toISOString() : String(v ?? "").trim().toLowerCase().replace(/\s+/g, " "));
  const column = (sheet, c) => sheet.rows.map((r) => r[c]);
  const isNumber = (sheet, c) => { const f = column(sheet, c).filter((v) => !blank(v)); return f.length > 0 && f.filter((v) => num(v) !== null).length / f.length >= 0.8; };

  function parseCSV(text) {
    const rows = []; let row = [], cell = "", quoted = false;
    text = text.replace(/^\uFEFF/, "");
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (quoted) {
        if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
        else if (ch === '"') quoted = false;
        else cell += ch;
      } else if (ch === '"' && cell === "") quoted = true;
      else if (ch === ",") { row.push(cell); cell = ""; }
      else if (ch === "\n" || ch === "\r") { if (ch === "\r" && text[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; }
      else cell += ch;
    }
    if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
    return rows;
  }

  function toSheet(name, grid) {
    grid = grid.filter((r) => r.some((v) => !blank(v)));
    const width = Math.max(0, ...grid.map((r) => r.length));
    const head = grid[0] || [];
    const cols = Array.from({ length: width }, (_, i) => (blank(head[i]) ? "Column " + letter(i) : String(head[i])));
    const rows = grid.slice(1).map((r) => Array.from({ length: width }, (_, i) => r[i] ?? ""));
    return { name, cols, rows, formulas: {} };
  }

  const clone = (sheets) => sheets.map((s) => ({ ...s, name: s.name, cols: [...s.cols], rows: s.rows.map((r) => [...r]), formulas: { ...s.formulas } }));
  const ref = (sheet) => `'${sheet.name.replace(/'/g, "''")}'`;
  const at_ = (sheet, c) => letter(c + (sheet.c0 || 0));
  const range = (sheet, c, same) => `${same ? "" : ref(sheet) + "!"}$${at_(sheet, c)}$${(sheet.r0 || 0) + 2}:$${at_(sheet, c)}$${(sheet.r0 || 0) + sheet.rows.length + 1}`;
  const freeName = (sheets, base) => {
    base = base.replace(/[\\/?*\[\]:]/g, " ").slice(0, 28).trim();
    let name = base, n = 2;
    while (sheets.some((s) => s.name.toLowerCase() === name.toLowerCase())) name = base + " " + n++;
    return name;
  };

  // Look up each value of one column in another list and bring back a column.
  function match(sheets, at, col, other, otherKey, bring) {
    const out = clone(sheets), s = out[at], o = out[other];
    const found = new Map();
    for (const r of o.rows) if (!blank(r[otherKey]) && !found.has(key(r[otherKey]))) found.set(key(r[otherKey]), r[bring]);
    let hits = 0;
    const c = s.cols.length;
    s.cols.push(o.cols[bring] + " (matched)");
    s.rows.forEach((r) => { const has = found.has(key(r[col])); if (has) hits++; r.push(has ? found.get(key(r[col])) : "Not found"); });
    const same = at === other;
    s.formulas[c] = (row) => `IFERROR(INDEX(${range(o, bring, same)},MATCH(${at_(s, col)}${row},${range(o, otherKey, same)},0)),"Not found")`;
    return { sheets: out, show: at, note: `${hits} of ${s.rows.length} rows found a match. ${s.rows.length - hits} did not.`, excel: "=" + s.formulas[c]((s.r0 || 0) + 2) };
  }

  function totals(sheets, at, group, value) {
    const out = clone(sheets), s = out[at];
    const sums = new Map();
    let ignored = 0;
    for (const r of s.rows) {
      const k = key(r[group]), n = num(r[value]);
      if (n === null) { if (!blank(r[value])) ignored++; }
      if (!sums.has(k)) sums.set(k, { label: blank(r[group]) ? "(blank)" : r[group], total: 0, count: 0, first: r[group] });
      const g = sums.get(k); g.total += n ?? 0; g.count++;
    }
    const list = [...sums.values()].sort((a, b) => b.total - a.total);
    const sheet = { name: freeName(out, "Total by " + s.cols[group]), cols: [s.cols[group], "Total " + s.cols[value], "Rows"], rows: list.map((g) => [g.label, Math.round(g.total * 1e6) / 1e6, g.count]), formulas: {} };
    // Live formulas only when Excel would get the same answer.
    const clean = s.rows.every((r) => (blank(r[value]) || typeof r[value] === "number") && !blank(r[group]) && !/[*?~<>=]/.test(String(r[group])) && String(r[group]) === String(r[group]).trim().replace(/\s+/g, " "));
    if (clean) {
      sheet.formulas[1] = (row) => `SUMIF(${range(s, group)},A${row},${range(s, value)})`;
      sheet.formulas[2] = (row) => `COUNTIF(${range(s, group)},A${row})`;
    }
    out.push(sheet);
    return { sheets: out, show: out.length - 1, note: `${list.length} groups.` + (ignored ? ` ${ignored} values were not numbers and were left out.` : "") + (clean ? "" : " Totals are saved as plain values. Clean the columns first to get live formulas."), excel: `=SUMIF(${range(s, group)},A2,${range(s, value)})  (or a PivotTable)`, chart: { type: "column", labels: sheet.rows.map((r) => String(r[0])), values: sheet.rows.map((r) => r[1]), title: sheet.cols[1] + " by " + sheet.cols[0] } };
  }

  function clean(sheets, at, col) {
    const out = clone(sheets), s = out[at];
    delete s.formulas[col];
    let changed = 0;
    const numeric = isNumber(s, col);
    for (const r of s.rows) {
      let v = r[col];
      if (typeof v !== "string") continue;
      let next = v.replace(/[\u00a0\t\r\n]+/g, " ").replace(/ {2,}/g, " ").trim();
      if (numeric && num(next) !== null) next = num(next);
      if (next !== v) { r[col] = next; changed++; }
    }
    return { sheets: out, show: at, note: `${changed} cells fixed: extra spaces removed${numeric ? " and text turned into real numbers" : ""}.`, excel: `=TRIM(${letter(col)}2)  plus Text to Columns for numbers stored as text` };
  }

  function findOff(sheet, col) {
    const values = column(sheet, col), seen = new Map(), flags = new Map();
    values.forEach((v) => { if (!blank(v)) seen.set(key(v), (seen.get(key(v)) || 0) + 1); });
    const numeric = isNumber(sheet, col);
    const nums = values.map(num).filter((n) => n !== null).sort((a, b) => a - b);
    const q = (p) => { const i = (nums.length - 1) * p, lo = Math.floor(i); return nums[lo] + (nums[Math.ceil(i)] - nums[lo]) * (i - lo); };
    const spread = nums.length >= 8 ? q(0.75) - q(0.25) : 0;
    values.forEach((v, i) => {
      if (blank(v)) flags.set(i, "Blank");
      else if (numeric && num(v) === null) flags.set(i, "Not a number");
      else if (numeric && spread > 0 && (num(v) < q(0.25) - 1.5 * spread || num(v) > q(0.75) + 1.5 * spread)) flags.set(i, "Unusually high or low");
      else if (!numeric && seen.get(key(v)) > 1) flags.set(i, "Duplicate");
    });
    return flags;
  }

  function flag(sheets, at, col) {
    const out = clone(sheets), s = out[at];
    const flags = findOff(s, col);
    s.cols.push("Check " + s.cols[col]);
    s.rows.forEach((r, i) => r.push(flags.get(i) || ""));
    const counts = {};
    for (const f of flags.values()) counts[f] = (counts[f] || 0) + 1;
    return { sheets: out, show: at, note: Object.entries(counts).map(([k, n]) => `${n} ${k.toLowerCase()}${k === "Duplicate" && n > 1 ? "s" : ""}`).join(", ") || "Nothing looks off.", excel: "Conditional Formatting rules, one for each kind of problem" };
  }

  function chart(sheets, at, label, value, type) {
    const s = sheets[at];
    const rows = s.rows.filter((r) => num(r[value]) !== null);
    const limit = 40;
    const data = rows.slice(0, limit);
    return { sheets: clone(sheets), show: at, chartOnly: true, note: `${type} chart of ${s.cols[value]} by ${s.cols[label]}.` + (rows.length > limit ? ` Showing the first ${limit} of ${rows.length} rows. Total by category first to shrink it.` : ""), excel: "Insert > Charts, then set the series and axis by hand", chart: { type, labels: data.map((r) => String(r[label] instanceof Date ? r[label].toISOString().slice(0, 10) : r[label])), values: data.map((r) => num(r[value])), title: s.cols[value] + " by " + s.cols[label] } };
  }

  // Ideas based on what is actually in the sheet. Each one is ready to run.
  function suggest(sheets, at) {
    const s = sheets[at], ideas = [];
    if (!s || !s.rows.length) return ideas;
    const all = s.cols.map((_, i) => i);
    const distinct = (c) => new Set(column(s, c).filter((v) => !blank(v)).map(key)).size;
    const numbers = all.filter((c) => isNumber(s, c) && !/\b(id|zip|year|phone)\b/i.test(s.cols[c].replace(/_/g, " ")));
    for (const c of all) {
      const numeric = isNumber(s, c); // once per column, not once per cell
      const messy = column(s, c).filter((v) => typeof v === "string" && (v !== v.trim() || / {2,}/.test(v) || (numeric && num(v) !== null))).length;
      if (messy) ideas.push({ rank: 1, text: `Clean up "${s.cols[c]}" (${messy} messy cell${messy > 1 ? "s" : ""})`, action: "clean", cols: [c] });
    }
    const groups = all.filter((c) => !isNumber(s, c) && distinct(c) > 1 && distinct(c) <= Math.max(12, s.rows.length / 2) && distinct(c) < s.rows.length);
    if (groups.length && numbers.length) ideas.push({ rank: 2, text: `Total "${s.cols[numbers[0]]}" by "${s.cols[groups[0]]}"`, action: "totals", cols: [groups[0], numbers[0]] });
    sheets.forEach((o, oi) => {
      if (oi === at) return;
      for (const c of all) for (let k = 0; k < o.cols.length; k++) {
        const theirs = new Set(column(o, k).filter((v) => !blank(v)).map(key));
        if (theirs.size < 2 || theirs.size < o.rows.length * 0.9 || isNumber(o, k) !== isNumber(s, c)) continue;
        const share = column(s, c).filter((v) => theirs.has(key(v))).length / s.rows.length;
        const bring = o.cols.findIndex((n, i) => i !== k && !s.cols.includes(n));
        if (share >= 0.5 && bring >= 0 && !ideas.some((x) => x.action === "match" && x.other === oi)) ideas.push({ rank: 0, text: `Match "${s.cols[c]}" with "${o.name}" and bring over "${o.cols[bring]}"`, action: "match", cols: [c], other: oi, otherKey: k, bring });
      }
    });
    for (const c of all) {
      const n = findOff(s, c).size;
      if (n && n <= s.rows.length * 0.2) ideas.push({ rank: 3, text: `Check "${s.cols[c]}" (${n} look${n > 1 ? "" : "s"} off)`, action: "flag", cols: [c] });
    }
    return ideas.sort((a, b) => a.rank - b.rank).slice(0, 5);
  }

  // Plain words to an action. Keyword matching, not AI.
  function understand(sheets, at, text) {
    const t = " " + text.toLowerCase() + " ";
    const action = /\b(match|look ?up|vlookup|xlookup|bring|pull in|join)\b/.test(t) ? "match"
      : /\b(chart|graph|plot|waterfall)\b/.test(t) ? "chart"
      : /\b(total|totals|sum|add up|subtotal|pivot|how much|group)\b/.test(t) ? "totals"
      : /\b(clean|tidy|trim|fix|spaces)\b/.test(t) ? "clean"
      : /\b(flag|check|duplicate|duplicates|blank|blanks|outlier|outliers|wrong|off|missing)\b/.test(t) ? "flag" : null;
    if (!action) return null;
    const hits = (sheet) => sheet.cols.map((name, i) => ({ i, pos: t.indexOf(name.toLowerCase()), len: name.length })).filter((h) => h.pos >= 0).sort((a, b) => a.pos - b.pos || b.len - a.len);
    let cols = hits(sheets[at]).map((h) => h.i);
    const req = { action, cols };
    if (action === "chart") req.type = /waterfall/.test(t) ? "waterfall" : /\bline\b|trend|over time/.test(t) ? "line" : "column";
    if (action === "totals" || action === "chart") {
      const numbers = cols.filter((c) => isNumber(sheets[at], c)), labels = cols.filter((c) => !isNumber(sheets[at], c));
      // Fill the gaps: "amount" should find "Total amount", and the value must be a number column.
      const all = sheets[at].cols.map((_, i) => i), said = (i) => sheets[at].cols[i].toLowerCase().split(/\s+/).some((w) => w !== "total" && t.includes(" " + w + " "));
      const value = numbers[0] ?? all.find((i) => isNumber(sheets[at], i) && said(i)) ?? all.find((i) => isNumber(sheets[at], i));
      const label = labels[0] ?? all.find((i) => !isNumber(sheets[at], i));
      req.cols = [label ?? 0, value ?? 0];
    }
    if (action === "match") {
      const other = sheets.findIndex((s, i) => i !== at && t.includes(s.name.toLowerCase()));
      if (other >= 0) { req.other = other; const theirs = hits(sheets[other]).map((h) => h.i); req.otherCols = theirs; }
    }
    return req;
  }

  return { letter, num, key, blank, isNumber, parseCSV, toSheet, clone, match, totals, clean, flag, findOff, chart, suggest, understand, freeName };
})();
if (typeof module !== "undefined") module.exports = Core;
