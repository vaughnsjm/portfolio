import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const read = (p) => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const words = JSON.parse(read('vendor/eff-wordlist.json'));
const ctx = vm.createContext({ crypto, URL, setTimeout, console });
vm.runInContext(read('vendor/zxcvbn.js').replace(/^/, 'var window=globalThis;') + '\n' + read('src/engine.js') + ';globalThis.E=Engine', ctx);
const E = ctx.E;
const load = (csv) => { const r = E.parseCSV(csv); const c = E.detectColumns(r[0]); assert.ok(c, 'columns found'); return E.toEntries(r.slice(1), c); };
const J = (x) => JSON.parse(JSON.stringify(x));

test('word list is the full EFF list', () => { assert.equal(words.length, 7776); assert.equal(new Set(words).size, 7776); });

test('strengthened passwords keep the original and meet common site rules', () => {
  for (let i = 0; i < 300; i++) for (const s of ['keep', 'phrase', 'random']) {
    const r = E.strengthen(s, 'fluffy', words);
    assert.match(r.password, /[a-z]/); assert.match(r.password, /[A-Z]/); assert.match(r.password, /\d/); assert.match(r.password, /-/);
    assert.equal(E.grade(r.log10), 'strong');
    if (s === 'keep') assert.ok(r.password.startsWith('fluffy-'));
    if (s === 'random') assert.equal(r.password.length, 20);
  }
});

const formats = {
  apple: 'Title,URL,Username,Password,Notes,OTPAuth\nx,https://www.example.com/,joe,"p,""w\n1",,\n',
  chrome: 'name,url,username,password,note\nx,https://www.example.com/login,joe,"p,""w\n1",\n',
  firefox: '"url","username","password","httpRealm","formActionOrigin"\r\n"https://example.com","joe","p,""w\n1",,\r\n',
  bitwarden: 'folder,favorite,type,name,notes,fields,reprompt,login_uri,login_username,login_password,login_totp\n,,login,x,,,0,https://example.com,joe,"p,""w\n1",\n,,note,secret,hi,,0,,,,\n',
  onepassword: '\uFEFFTitle,Url,Username,Password,OTPAuth,Favorite,Archived,Tags,Notes\nx,https://example.com,joe,"p,""w\n1",,,,,\n',
  lastpass: 'url,username,password,totp,extra,name,grouping,fav\nhttps://example.com,joe,"p,""w\n1",,,x,,0\n',
  dashlane: 'username,username2,username3,title,password,note,url,category,otpSecret\njoe,,,x,"p,""w\n1",,https://example.com,,\n',
  keepass: '"Account","Login Name","Password","Web Site","Comments"\n"x","joe","p,""w\n1","https://example.com",""\n',
  proton: 'type,name,url,email,username,password,note,totp,createTime\nlogin,x,https://example.com,joe,,"p,""w\n1",,,1\n',
  semicolons: 'Title;URL;Username;Password\nx;https://example.com;joe;"p,""w\n1"\n',
};
for (const [n, csv] of Object.entries(formats)) test('reads ' + n, () => {
  const e = load(csv); assert.equal(e.length, 1);
  assert.deepEqual([e[0].site, e[0].username, e[0].password], ['example.com', 'joe', 'p,"w\n1']);
});

test('unknown layout is reported, not guessed', () => assert.equal(E.detectColumns(['Email', 'Gmail', 'joe', 'hunter2']), null));

test('unsafe or odd addresses never become links', () => {
  for (const u of ['javascript:alert(1)', 'data:text/html,x', 'file:///etc', 'android://abc@com.app/', '']) assert.equal(E.hostOf(u), '');
  assert.equal(E.hostOf('example.com:8080/x'), 'example.com');
  assert.equal(E.siteOf('login.shop.co.uk'), 'shop.co.uk');
});

test('audit finds each kind of problem, and leaves good passwords alone', async () => {
  const csv = 'Title,URL,Username,Password\n' + [
    'a,https://mail.google.com,joe,Fluffy2019', 'b,https://shop.com,joe,Fluffy2019', 'c,https://forum.com,joe,fluffy!23',
    'd,https://old.com,joe,password1', 'e,https://good.com,joe,vR7mKq-tW2xBn-Pz9dHs', 'f,https://words.com,joe,Maple-orbit-tundra-creek-lantern-42',
    'g,https://spotify.com,joe,spotify99', 'e2,https://www.good.com/login,joe,vR7mKq-tW2xBn-Pz9dHs',
  ].join('\n');
  const list = await E.audit(load(csv));
  const by = Object.fromEntries(list.map((x) => [x.site, x]));
  assert.equal(list.length, 7, 'same login listed twice is one account');
  assert.equal(list[0].site, 'google.com', 'reused email account comes first');
  assert.ok(by['shop.com'].tags.includes('reused'));
  assert.deepEqual(J(by['forum.com'].tags), ['weak', 'lookalike']);
  assert.ok(by['old.com'].tags.includes('common'));
  assert.ok(by['spotify.com'].m.patterns.includes('personal'));
  assert.equal(by['good.com'].level, 'fine'); assert.equal(by['words.com'].level, 'fine');
});

test('two strengthened versions of one password are not lookalikes', async () => {
  const p = () => E.strengthen('keep', 'Fluffy2019', words).password;
  const list = await E.audit(load(`Title,URL,Username,Password\na,https://a.com,j,${p()}\nb,https://b.com,j,${p()}`));
  assert.ok(list.every((x) => x.level === 'fine'), J(list.map((x) => x.tags)));
});

test('1,000 accounts audit quickly', async () => {
  const rows = Array.from({ length: 1000 }, (_, i) => `t,https://s${i}.com,joe,${E.strengthen(i % 2 ? 'phrase' : 'random', '', words).password}`);
  const t = Date.now(); await E.audit(load('Title,URL,Username,Password\n' + rows.join('\n')));
  console.log('ms', Date.now() - t); assert.ok(Date.now() - t < 20000);
});
