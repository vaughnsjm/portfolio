// Turns the steps you applied into a Python (pandas) or R script.
const Code = (() => {
  const q = (s) => JSON.stringify(String(s)); // also a valid Python and R string
  const unique = (cols) => { const seen = {}; return cols.map((c) => { seen[c] = (seen[c] || 0) + 1; return seen[c] > 1 ? `${c}_${seen[c]}` : c; }); };
  // A step keeps only what the code needs, so it stays correct after the workbook changes.
  function step(sheets, at, p) {
    const info = (s) => ({ name: s.name, cols: unique(s.cols), r0: s.r0 || 0, c0: s.c0 || 0, n: s.rows.length });
    const st = { action: p.action, sheet: info(sheets[at]), col: p.col, value: p.value };
    if (p.action === "match") Object.assign(st, { other: info(sheets[p.other]), otherKey: p.otherKey, bring: p.bring });
    if (p.action === "totals") st.out = p.out;
    if (p.action === "chart") st.type = p.type;
    if (p.action === "clean") st.numeric = Core.isNumber(sheets[at], p.col);
    if (p.action === "flag") st.numeric = Core.isNumber(sheets[at], p.col);
    if (p.newName) st.newName = p.newName;
    return st;
  }

  const py = {
    head: `import re
import pandas as pd
import matplotlib.pyplot as plt

FILE = "your_file.xlsx"  # your workbook as it was before these steps

def norm(v):
    if pd.isna(v): return ""
    if isinstance(v, float) and v.is_integer(): v = int(v)
    return " ".join(str(v).split()).lower()

def to_num(v):
    if pd.isna(v) or str(v).strip() == "": return float("nan")
    if isinstance(v, (int, float)): return float(v)
    s = str(v).strip()
    neg = s.startswith("(") and s.endswith(")")
    s = re.sub(r"[$,\\s()]", "", s)
    if not re.fullmatch(r"-?(\\d+(\\.\\d+)?|\\.\\d+)%?", s) or re.match(r"-?0\\d", s): return float("nan")
    n = float(s.rstrip("%")) / (100 if s.endswith("%") else 1)
    return -n if neg else n
`,
    load: (v, s) => `${v} = pd.read_excel(FILE, sheet_name=${q(s.name)}, skiprows=${s.r0}, nrows=${s.n}).iloc[:, ${s.c0}:${s.c0 + s.cols.length}]\n${v}.columns = [${s.cols.map(q).join(", ")}]`,
    match: (st, v, o) => `lookup = ${o}.assign(_k=${o}[${q(st.other.cols[st.otherKey])}].map(norm))\nlookup = lookup[lookup._k != ""].drop_duplicates("_k").set_index("_k")[${q(st.other.cols[st.bring])}]\nkeys = ${v}[${q(st.sheet.cols[st.col])}].map(norm)\n${v}[${q(st.newName)}] = keys.map(lookup).where(keys.isin(lookup.index), "Not found")`,
    totals: (st, v, t) => { const g = q(st.sheet.cols[st.col]), n = q(st.sheet.cols[st.value]); return `${t} = (${v}.assign(_k=${v}[${g}].map(norm), _n=${v}[${n}].map(to_num))\n    .groupby("_k", sort=False)\n    .agg(label=(${g}, "first"), total=("_n", "sum"), rows=("_n", "size"))\n    .sort_values("total", ascending=False, kind="stable"))\n${t}["label"] = ${t}["label"].fillna("(blank)")\n${t}.columns = [${g}, ${q("Total " + st.sheet.cols[st.value])}, "Rows"]`; },
    clean: (st, v) => { const c = q(st.sheet.cols[st.col]); return `${v}[${c}] = ${v}[${c}].map(lambda x: " ".join(x.split()) if isinstance(x, str) else x)` + (st.numeric ? `\n${v}[${c}] = ${v}[${c}].map(lambda x: x if pd.isna(to_num(x)) else to_num(x))` : ""); },
    flag: (st, v) => { const c = q(st.sheet.cols[st.col]), f = q(st.newName); return `col = ${v}[${c}]\nblank = col.map(norm) == ""\n` + (st.numeric
      ? `nums = col.map(to_num)\nlow, high = nums.quantile(0.25), nums.quantile(0.75)\nodd = (nums.count() >= 8) & (high > low) & ((nums < low - 1.5 * (high - low)) | (nums > high + 1.5 * (high - low)))\n${v}[${f}] = ""\n${v}.loc[odd, ${f}] = "Unusually high or low"\n${v}.loc[nums.isna(), ${f}] = "Not a number"\n`
      : `dup = col.map(norm).duplicated(keep=False)\n${v}[${f}] = ""\n${v}.loc[dup, ${f}] = "Duplicate"\n`) + `${v}.loc[blank, ${f}] = "Blank"`; },
    chart: (label, values, type, title) => (type === "waterfall"
      ? `vals = ${values}.fillna(0)\nbottom = vals.cumsum() - vals\nplt.figure()\nplt.bar(${label}.astype(str), vals, bottom=bottom, color=["green" if x >= 0 else "red" for x in vals])\nplt.bar("Total", vals.sum(), color="gray")`
      : `plt.figure()\nplt.${type === "line" ? "plot" : "bar"}(${label}.astype(str), ${values})`) + `\nplt.title(${q(title)})\nplt.tight_layout()\nplt.show()`,
    save: (list) => `with pd.ExcelWriter("plainsheet_output.xlsx") as out:\n` + list.map(([v, n]) => `    ${v}.to_excel(out, sheet_name=${q(n)}, index=False)`).join("\n"),
  };

  const r = {
    head: `library(readxl)
library(writexl)

file <- "your_file.xlsx"  # your workbook as it was before these steps

norm <- function(v) { s <- tolower(gsub("\\\\s+", " ", trimws(as.character(v)))); s[is.na(s)] <- ""; s }

to_num <- function(v) {
  s <- trimws(as.character(v))
  neg <- grepl("^\\\\(.*\\\\)$", s)
  s <- gsub("[$,[:space:]()]", "", s)
  ok <- grepl("^-?([0-9]+(\\\\.[0-9]+)?|\\\\.[0-9]+)%?$", s) & !grepl("^-?0[0-9]", s)
  n <- rep(NA_real_, length(s))
  n[ok] <- as.numeric(sub("%$", "", s[ok])) / ifelse(grepl("%$", s[ok]), 100, 1)
  ifelse(neg, -n, n)
}
`,
    load: (v, s) => `${v} <- as.data.frame(read_excel(file, sheet = ${q(s.name)}, trim_ws = FALSE, guess_max = 100000,\n  range = cell_limits(c(${s.r0 + 1}, ${s.c0 + 1}), c(${s.r0 + s.n + 1}, ${s.c0 + s.cols.length}))))\nnames(${v}) <- c(${s.cols.map(q).join(", ")})`,
    match: (st, v, o) => `keys <- norm(${v}[[${q(st.sheet.cols[st.col])}]])\nhit <- match(keys, norm(${o}[[${q(st.other.cols[st.otherKey])}]]))\nhit[keys == ""] <- NA\n${v}[[${q(st.newName)}]] <- ifelse(is.na(hit), "Not found", as.character(${o}[[${q(st.other.cols[st.bring])}]])[hit])`,
    totals: (st, v, t) => { const g = q(st.sheet.cols[st.col]), n = q(st.sheet.cols[st.value]); return `k <- norm(${v}[[${g}]])\nk <- factor(k, levels = unique(k))\nnums <- to_num(${v}[[${n}]])\nlabel <- as.character(${v}[[${g}]])[!duplicated(k)]\nlabel[is.na(label)] <- "(blank)"\n${t} <- data.frame(label, total = as.vector(tapply(nums, k, sum, na.rm = TRUE)), rows = as.vector(table(k)))\n${t} <- ${t}[order(-${t}$total), ]\nnames(${t}) <- c(${g}, ${q("Total " + st.sheet.cols[st.value])}, "Rows")`; },
    clean: (st, v) => { const c = q(st.sheet.cols[st.col]); return `if (is.character(${v}[[${c}]])) {\n  ${v}[[${c}]] <- trimws(gsub("[[:space:]]+", " ", ${v}[[${c}]]))\n}` + (st.numeric ? `\nnums <- to_num(${v}[[${c}]])\nif (all(!is.na(nums) | norm(${v}[[${c}]]) == "")) ${v}[[${c}]] <- nums` : ""); },
    flag: (st, v) => { const c = q(st.sheet.cols[st.col]), f = q(st.newName); return `col <- ${v}[[${c}]]\nblank <- norm(col) == ""\n` + (st.numeric
      ? `nums <- to_num(col)\nlim <- quantile(nums, c(0.25, 0.75), na.rm = TRUE)\nspread <- diff(lim)\nodd <- sum(!is.na(nums)) >= 8 & spread > 0 & !is.na(nums) & (nums < lim[1] - 1.5 * spread | nums > lim[2] + 1.5 * spread)\n${v}[[${f}]] <- ifelse(blank, "Blank", ifelse(is.na(nums), "Not a number", ifelse(odd, "Unusually high or low", "")))`
      : `k <- norm(col)\ndup <- duplicated(k) | duplicated(k, fromLast = TRUE)\n${v}[[${f}]] <- ifelse(blank, "Blank", ifelse(dup, "Duplicate", ""))`); },
    chart: (label, values, type, title) => type === "waterfall"
      ? `vals <- ${values}; vals[is.na(vals)] <- 0\nends <- cumsum(vals); starts <- ends - vals\nnames_x <- c(as.character(${label}), "Total")\nlo <- c(starts, 0); hi <- c(ends, sum(vals))\nplot(NULL, xlim = c(0.5, length(hi) + 0.5), ylim = range(0, lo, hi), xaxt = "n", xlab = "", ylab = "", main = ${q(title)})\nrect(seq_along(hi) - 0.4, lo, seq_along(hi) + 0.4, hi, col = c(ifelse(vals >= 0, "darkgreen", "red"), "gray"))\naxis(1, at = seq_along(hi), labels = names_x, las = 2)`
      : type === "line"
        ? `plot(${values}, type = "b", xaxt = "n", xlab = "", ylab = "", main = ${q(title)})\naxis(1, at = seq_along(${label}), labels = as.character(${label}), las = 2)`
        : `barplot(${values}, names.arg = as.character(${label}), las = 2, main = ${q(title)})`,
    save: (list) => `write_xlsx(list(${list.map(([v, n]) => `\n  ${q(n).replace(/^"(.*)"$/, "`$1`")} = ${v}`).join(",")}\n), "plainsheet_output.xlsx")`,
  };

  function script(lang, steps) {
    const L = lang === "r" ? r : py;
    if (!steps.length) return "";
    const out = [L.head], vars = new Map(), saved = new Map();
    // Each sheet is read once; later steps build on the same table.
    const use = (s) => {
      if (!vars.has(s.name)) { const v = "df" + (vars.size + 1); vars.set(s.name, v); out.push(L.load(v, s)); }
      return vars.get(s.name);
    };
    steps.forEach((st, i) => {
      out.push(`# Step ${i + 1}: ${st.action} on ${st.sheet.name.replace(/[\r\n]+/g, " ")}`);
      const v = use(st.sheet);
      if (st.action === "match") { out.push(L.match(st, v, use(st.other))); saved.set(st.sheet.name, v); }
      else if (st.action === "totals") {
        const t = "totals" + (i + 1); vars.set(st.out, t); saved.set(st.out, t);
        out.push(L.totals(st, v, t));
        const title = `Total ${st.sheet.cols[st.value]} by ${st.sheet.cols[st.col]}`;
        out.push(lang === "r" ? L.chart(`${t}[[1]]`, `${t}[[2]]`, "column", title) : L.chart(`${t}.iloc[:, 0]`, `${t}.iloc[:, 1]`, "column", title));
      } else if (st.action === "chart") {
        const a = q(st.sheet.cols[st.col]), b = q(st.sheet.cols[st.value]), title = `${st.sheet.cols[st.value]} by ${st.sheet.cols[st.col]}`;
        out.push(lang === "r" ? L.chart(`${v}[[${a}]]`, `to_num(${v}[[${b}]])`, st.type, title) : L.chart(`${v}[${a}]`, `${v}[${b}].map(to_num)`, st.type, title));
      } else { out.push(L[st.action](st, v)); saved.set(st.sheet.name, v); }
    });
    if (saved.size) out.push(L.save([...saved].map(([n, v]) => [v, n])));
    return out.join("\n\n") + "\n";
  }
  return { step, script };
})();
if (typeof module !== "undefined") module.exports = Code;
