let sheets = [], raw = [], at = 0, pending = null, undoStack = [], steps = [], lang = "py";
const CODE_SHEET = "PlainSheet code";
const MAX_ROWS = 20000;
const $ = (id) => document.getElementById(id);
const el = (tag, text, cls) => { const e = document.createElement(tag); if (text !== undefined) e.textContent = text; if (cls) e.className = cls; return e; };
const say = (m) => { $("status").textContent = m; };
async function run(fn) { try { await fn(); } catch (e) { say("Could not do that: " + (e.message || e)); } }
// Stop text such as "=..." being run as a formula when it is written back.
const safe = (v) => (typeof v === "string" && /^[=+\-@']/.test(v) && Core.num(v) === null ? "'" + v : v);

// Read every visible sheet. The first used row is treated as the headers.
async function read() {
  await Excel.run(async (ctx) => {
    const all = ctx.workbook.worksheets; all.load("items/name,items/visibility");
    const active = ctx.workbook.worksheets.getActiveWorksheet(); active.load("name");
    await ctx.sync();
    const used = all.items.filter((w) => w.visibility === "Visible" && !w.name.startsWith(CODE_SHEET)).map((w) => {
      const r = w.getUsedRangeOrNullObject(true); r.load("rowIndex,columnIndex,rowCount,columnCount");
      return { w, r };
    });
    await ctx.sync();
    const full = used.filter((u) => !u.r.isNullObject && u.r.rowCount > 1 && u.r.rowCount <= MAX_ROWS + 1);
    for (const u of full) u.r.load("values,formulas,text,numberFormat");
    await ctx.sync();
    sheets = []; raw = [];
    for (const { w, r } of full) {
      // Show dates the way the cell shows them, not as Excel's serial numbers.
      const shown = r.values.map((row, i) => row.map((v, c) => (typeof v === "number" && /[dy]/i.test(String(r.numberFormat[i][c]).replace(/"[^"]*"|\[[^\]]*\]/g, "")) ? r.text[i][c] : v)));
      const cols = shown[0].map((h, i) => (Core.blank(h) ? "Column " + Core.letter(i + r.columnIndex) : String(h)));
      sheets.push({ name: w.name, cols, rows: shown.slice(1), formulas: {}, r0: r.rowIndex, c0: r.columnIndex });
      raw.push({ formulas: r.formulas, numberFormat: r.numberFormat });
    }
    at = Math.max(0, sheets.findIndex((s) => s.name === active.name));
    const big = used.filter((u) => !u.r.isNullObject && u.r.rowCount > MAX_ROWS + 1).map((u) => u.w.name);
    say(big.length ? `Skipped ${big.join(", ")}: over ${MAX_ROWS} rows.` : sheets.length ? `Working on "${sheets[at].name}".` : "Put a table with headers on a sheet, then press Refresh.");
  });
}

function ideas() {
  $("ideas").textContent = "";
  if (!sheets.length) return;
  const list = Core.suggest(sheets, at);
  if (list.length) $("ideas").appendChild(el("div", "Suggested for this sheet", "note head"));
  for (const idea of list) {
    const b = el("button", idea.text, "idea");
    b.onclick = () => run(() => start(idea));
    $("ideas").appendChild(b);
  }
}

async function refresh() { close(); await read(); ideas(); }
async function start(req) {
  await read(); ideas();
  if (!sheets.length) return;
  preview(req);
}

function preview(req) {
  const s = sheets[at], cols = req.cols || [];
  const options = (sheet) => sheet.cols.map((n, i) => [i, n]);
  const fields = [];
  if (req.action === "match") {
    const other = req.other ?? (sheets.length > 1 ? (at === 0 ? 1 : 0) : at);
    fields.push(["col", "Look up", options(s), cols[0] ?? 0]);
    fields.push(["other", "In sheet", sheets.map((x, i) => [i, x.name]), other]);
    fields.push(["otherKey", "Matching", options(sheets[other]), req.otherKey ?? req.otherCols?.[0] ?? 0]);
    fields.push(["bring", "Bring back", options(sheets[other]), req.bring ?? req.otherCols?.[1] ?? Math.min(1, sheets[other].cols.length - 1)]);
  } else if (req.action === "totals" || req.action === "chart") {
    const n = s.cols.findIndex((_, i) => Core.isNumber(s, i)), l = s.cols.findIndex((_, i) => !Core.isNumber(s, i));
    let label = cols.length > 1 ? cols[0] : cols.find((c) => !Core.isNumber(s, c)) ?? Math.max(l, 0);
    let value = cols.length > 1 ? cols[1] : cols.find((c) => Core.isNumber(s, c)) ?? Math.max(n, 0);
    if (cols.length > 1 && !Core.isNumber(s, value) && Core.isNumber(s, label)) [label, value] = [value, label];
    fields.push(["group", req.action === "chart" ? "Labels" : "Group by", options(s), label]);
    fields.push(["value", "Numbers", options(s), value]);
    if (req.action === "chart") fields.push(["type", "Chart", [["column", "Column"], ["line", "Line"], ["waterfall", "Waterfall"]], req.type || "column"]);
  } else fields.push(["col", "Column", options(s), cols[0] ?? 0]);

  const form = $("form"); form.textContent = "";
  const inputs = {};
  const get = (k) => (inputs[k] ? (k === "type" ? inputs[k].value : Number(inputs[k].value)) : undefined);
  for (const [name, label, opts, value] of fields) {
    const wrap = el("label", label), sel = el("select");
    sel.id = "f_" + name;
    for (const [v, text] of opts) { const o = el("option", text); o.value = v; sel.appendChild(o); }
    sel.value = value;
    sel.onchange = () => {
      const next = { ...req };
      if (req.action === "match") Object.assign(next, { cols: [get("col")], other: get("other"), otherKey: name === "other" ? 0 : get("otherKey"), bring: name === "other" ? undefined : get("bring"), otherCols: undefined });
      else if (req.action === "totals" || req.action === "chart") Object.assign(next, { cols: [get("group"), get("value")], type: get("type") });
      else next.cols = [get("col")];
      run(() => preview(next));
    };
    inputs[name] = sel; wrap.appendChild(sel); form.appendChild(wrap);
  }
  const result = req.action === "match" ? Core.match(sheets, at, get("col"), get("other"), get("otherKey"), get("bring"))
    : req.action === "totals" ? Core.totals(sheets, at, get("group"), get("value"))
    : req.action === "chart" ? Core.chart(sheets, at, get("group"), get("value"), get("type"))
    : req.action === "clean" ? Core.clean(sheets, at, get("col")) : Core.flag(sheets, at, get("col"));
  const spec = { action: req.action, col: get("col") ?? get("group"), value: get("value"), other: get("other"), otherKey: get("otherKey"), bring: get("bring"), type: get("type") };
  if (req.action === "match" || req.action === "flag") spec.newName = result.sheets[at].cols[result.sheets[at].cols.length - 1];
  if (req.action === "totals") spec.out = result.sheets[result.show].name;
  pending = { req, result, at, col: spec.col, value: spec.value, before: JSON.stringify(sheets), step: Code.step(sheets, at, spec) };
  $("panel").hidden = false;
  showCode();
  $("note").textContent = result.note.replace(/ Showing the first.*$/, "");
  $("excel").textContent = result.excel;
  const after = $("after"); after.textContent = "";
  // A quick picture of totals and charts before anything is written.
  const bars = $("bars"); bars.textContent = "";
  if (result.chart) {
    const { labels, values } = result.chart;
    const top = Math.max(1e-9, ...values.map(Math.abs));
    values.slice(0, 8).forEach((v, i) => {
      const row = el("div", undefined, "bar"), bar = el("div", undefined, v < 0 ? "neg" : "");
      bar.style.width = (Math.abs(v) / top) * 100 + "%";
      const track = el("span"); track.appendChild(bar);
      row.append(el("span", String(labels[i])), track, el("span", v.toLocaleString("en-US", { maximumFractionDigits: 2 })));
      bars.appendChild(row);
    });
  }
  if (!result.chartOnly) {
    const sheet = result.sheets[result.show], t = el("table");
    for (const [i, row] of [sheet.cols, ...sheet.rows.slice(0, 6)].entries()) {
      const tr = el("tr");
      for (const v of row) tr.appendChild(el(i ? "td" : "th", String(v ?? "")));
      t.appendChild(tr);
    }
    after.appendChild(t);
  }
}

function close() { pending = null; $("panel").hidden = true; }

async function addChart(ctx, ws, values, labels, type, title) {
  const kinds = { column: "ColumnClustered", line: "Line", waterfall: "Waterfall" };
  let chart, note = "";
  try {
    chart = ws.charts.add(kinds[type], values, "Columns");
    chart.load("name"); await ctx.sync();
  } catch (e) {
    if (type !== "waterfall") throw e;
    chart = ws.charts.add("ColumnClustered", values, "Columns");
    chart.load("name"); await ctx.sync();
    note = " Your Excel would not make a waterfall this way, so this is a column chart.";
  }
  chart.title.text = title;
  chart.series.getItemAt(0).setXAxisValues(labels);
  chart.legend.visible = false;
  await ctx.sync();
  return { name: chart.name, note };
}

async function apply() {
  if (!pending) return;
  const p = pending;
  await read(); ideas();
  if (JSON.stringify(sheets) !== p.before || at !== p.at) { close(); return say("The workbook changed since the preview. Pick the action again."); }
  const s = sheets[p.at], n = s.rows.length;
  let note = p.result.note.replace(/ Showing the first.*$/, "").replace(" Totals are saved as plain values. Clean the columns first to get live formulas.", " Totals are plain values. Clean the columns first for live formulas.");
  await Excel.run(async (ctx) => {
    const ws = ctx.workbook.worksheets.getItem(s.name);
    const cell = (r, c, rows = 1, cols = 1) => ws.getRangeByIndexes(s.r0 + r, s.c0 + c, rows, cols);
    const { action } = p.req;
    if (action === "match" || action === "flag") {
      const out = p.result.sheets[p.at], c = out.cols.length - 1;
      const target = cell(0, c, n + 1, 1);
      target.load("values"); await ctx.sync();
      if (target.values.some((r) => r[0] !== "")) throw new Error("the column to the right of your table is not empty.");
      const make = out.formulas[c];
      target.formulas = [[safe(out.cols[c])], ...out.rows.map((r, i) => [make ? "=" + make(s.r0 + i + 2) : safe(r[c])])];
      target.format.autofitColumns();
      const lit = [];
      if (action === "flag") out.rows.forEach((r, i) => {
        if (!r[c]) return;
        const bad = cell(i + 1, p.col); bad.load("format/fill/color"); lit.push({ bad, i });
      });
      await ctx.sync();
      const colors = lit.map(({ bad, i }) => ({ i, color: bad.format.fill.color }));
      for (const { bad } of lit) bad.format.fill.color = "#FDE68A";
      undoStack.push(async (u) => {
        const w = u.workbook.worksheets.getItem(s.name);
        w.getRangeByIndexes(s.r0, s.c0 + c, n + 1, 1).clear();
        for (const { i, color } of colors) {
          const f = w.getRangeByIndexes(s.r0 + i + 1, s.c0 + p.col, 1, 1).format.fill;
          if (!color || color === "#FFFFFF") f.clear(); else f.color = color;
        }
      });
    } else if (action === "clean") {
      const out = p.result.sheets[p.at], old = raw[p.at], changed = [];
      out.rows.forEach((r, i) => {
        const was = old.formulas[i + 1][p.col];
        if (typeof was !== "string" || was.startsWith("=") || r[p.col] === s.rows[i][p.col]) return; // never overwrite formulas
        const target = cell(i + 1, p.col);
        if (typeof r[p.col] === "number") target.numberFormat = [["General"]];
        target.values = [[safe(r[p.col])]];
        changed.push({ i, was, format: old.numberFormat[i + 1][p.col] });
      });
      note = `${changed.length} cell${changed.length === 1 ? "" : "s"} cleaned.`;
      if (!changed.length) undoStack.push(async () => {});
      else undoStack.push(async (u) => {
        const w = u.workbook.worksheets.getItem(s.name);
        for (const { i, was, format } of changed) {
          const r = w.getRangeByIndexes(s.r0 + i + 1, s.c0 + p.col, 1, 1);
          r.numberFormat = [[format]]; r.formulas = [[safe(was)]];
        }
      });
    } else if (action === "totals") {
      const out = p.result.sheets[p.result.show], rows = out.rows.length;
      const added = ctx.workbook.worksheets.add(out.name);
      added.getRangeByIndexes(0, 0, rows + 1, 3).formulas = [out.cols.map(safe), ...out.rows.map((r, i) => r.map((v, c) => (out.formulas[c] ? "=" + out.formulas[c](i + 2) : safe(v))))];
      added.getRange("A1:C1").format.font.bold = true;
      added.getRange("A:C").format.autofitColumns();
      added.activate();
      await ctx.sync();
      undoStack.push(async (u) => u.workbook.worksheets.getItem(out.name).delete());
      const made = await addChart(ctx, added, added.getRangeByIndexes(0, 1, rows + 1, 1), added.getRangeByIndexes(1, 0, rows, 1), "column", p.result.chart.title);
      note += made.note;
    } else {
      const made = await addChart(ctx, ws, cell(0, p.value, n + 1, 1), cell(1, p.col, n, 1), p.req.type || $("f_type")?.value || "column", p.result.chart.title);
      note = "Chart added." + made.note;
      undoStack.push(async (u) => u.workbook.worksheets.getItem(s.name).charts.getItem(made.name).delete());
    }
    await ctx.sync();
  });
  steps.push(p.step);
  close(); await read(); ideas(); showCode(); say(note);
  $("undo").disabled = !undoStack.length;
}

async function undo() {
  const last = undoStack[undoStack.length - 1];
  if (!last) return;
  await Excel.run(async (ctx) => { await last(ctx); await ctx.sync(); });
  undoStack.pop(); steps.pop();
  close(); await read(); ideas(); showCode(); say("Undone.");
  $("undo").disabled = !undoStack.length;
}

async function ask() {
  await read(); ideas();
  if (!sheets.length) return;
  const req = Core.understand(sheets, at, $("ask").value);
  if (!req) return say('Start with match, total, clean, check or chart, then column names. Example: "total amount by category".');
  say("Check the choices, then apply.");
  preview(req);
}

function showCode() {
  document.querySelectorAll("[data-lang]").forEach((b) => b.classList.toggle("on", b.dataset.lang === lang));
  $("preview").textContent = pending ? Code.script(lang, [...steps, pending.step]).split("\n\n# Step ").slice(-1)[0].replace(/^\d+:/, "# Step:").split("\n\n").filter((b) => !/^(with pd\.ExcelWriter|write_xlsx)/.test(b)).join("\n\n") : "";
  $("script").textContent = Code.script(lang, steps) || "Apply an action and its code shows up here.";
}
function setAdvanced(on) {
  document.body.classList.toggle("advanced", on);
  $("adv").setAttribute("aria-pressed", String(on));
  try { localStorage.setItem("plainsheet:advanced", on ? "1" : ""); } catch (e) { /* ignore */ }
}
async function copy() {
  const text = Code.script(lang, steps);
  if (!text) return say("Apply an action first.");
  try { await navigator.clipboard.writeText(text); }
  catch (e) {
    const box = el("textarea"); box.value = text; document.body.appendChild(box); box.select();
    const ok = document.execCommand("copy"); box.remove();
    if (!ok) return say("Copy is blocked here. Use Put in a sheet.");
  }
  say("Script copied.");
}
// The dependable export in every version of Excel: one line of code per cell.
async function toSheet() {
  const text = Code.script(lang, steps);
  if (!text) return say("Apply an action first.");
  const lines = text.split("\n");
  let name;
  await Excel.run(async (ctx) => {
    const all = ctx.workbook.worksheets; all.load("items/name"); await ctx.sync();
    name = Core.freeName(all.items, `${CODE_SHEET} ${lang === "r" ? "R" : "Python"}`);
    const target = all.add(name).getRangeByIndexes(0, 0, lines.length, 1);
    target.numberFormat = lines.map(() => ["@"]);
    target.values = lines.map((l) => [safe(l)]);
    await ctx.sync();
  });
  say(`Script is in the "${name}" sheet.`);
}
function download() {
  const text = Code.script(lang, steps);
  if (!text) return say("Apply an action first.");
  const a = el("a"); a.href = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
  a.download = lang === "r" ? "plainsheet.R" : "plainsheet.py"; document.body.appendChild(a); a.click(); a.remove();
  say("If no file appeared, your Excel blocks downloads. Use Put in a sheet.");
}

Office.onReady(() => {
  $("adv").onclick = () => setAdvanced(!document.body.classList.contains("advanced"));
  document.querySelectorAll("[data-lang]").forEach((b) => (b.onclick = () => { lang = b.dataset.lang; showCode(); }));
  $("copy").onclick = () => run(copy);
  $("tosheet").onclick = () => run(toSheet);
  $("dl").onclick = () => run(download);
  try { setAdvanced(!!localStorage.getItem("plainsheet:advanced")); } catch (e) { /* ignore */ }
  showCode();
  $("go").onclick = () => run(ask);
  $("ask").onkeydown = (e) => { if (e.key === "Enter") run(ask); };
  document.querySelectorAll("[data-action]").forEach((b) => (b.onclick = () => run(() => start({ action: b.dataset.action, cols: [] }))));
  $("apply").onclick = () => run(apply);
  $("cancel").onclick = close;
  $("undo").onclick = () => run(undo);
  $("refresh").onclick = () => run(refresh);
  run(refresh);
});
