// Builds dist/Deadbolt.html: one file, nothing to install, no network access.
import fs from 'node:fs';
import { createHash } from 'node:crypto';
const at = (p) => new URL(p, import.meta.url), read = (p) => fs.readFileSync(at(p), 'utf8');
const fonts = [['B612', 'b612-latin', 400], ['B612', 'b612-latin', 700], ['B612 Mono', 'b612-mono-latin', 400], ['B612 Mono', 'b612-mono-latin', 700]]
  .map(([f, file, w]) => `@font-face{font-family:"${f}";font-weight:${w};src:url(data:font/woff2;base64,${fs.readFileSync(at(`vendor/${file}-${w}-normal.woff2`)).toString('base64')}) format("woff2")}`).join('\n');
const safe = (js) => js.replace(/<\/script/gi, '<\\/script');
const parts = {
  STYLE: read('src/style.css').replace('%FONTS%', () => fonts),
  ZXCVBN: `/* zxcvbn 4.4.2, MIT\n${read('vendor/zxcvbn-LICENSE.txt')}*/\n` + safe(read('vendor/zxcvbn.js')),
  WORDS: JSON.stringify(JSON.parse(read('vendor/eff-wordlist.json'))),
  ENGINE: safe(read('src/engine.js')), UI: safe(read('src/ui.js')),
};
let html = read('src/index.html');
for (const [k, v] of Object.entries(parts)) html = html.replace(`%${k}%`, () => v);
const hash = (s) => `'sha256-${createHash('sha256').update(s).digest('base64')}'`;
const scripts = [parts.ZXCVBN, `const WORDS = ${parts.WORDS};`, parts.ENGINE, parts.UI].map(hash).join(' ');
html = html.replace('%CSP%', () => `default-src 'none'; script-src ${scripts}; style-src ${hash(parts.STYLE)}; font-src data:; base-uri 'none'; form-action 'none'`);
fs.mkdirSync(at('dist'), { recursive: true });
fs.writeFileSync(at('dist/Deadbolt.html'), html);
console.log(`dist/Deadbolt.html ${(html.length / 1e6).toFixed(2)} MB`);
