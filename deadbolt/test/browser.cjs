// Drives the built file from disk, as a double-click would. Run: node test/browser.cjs [screenshot folder]
const { chromium } = require('playwright'), assert = require('assert'), path = require('path'), fs = require('fs'), os = require('os');
const shots = process.argv[2];
(async () => {
  const b = await chromium.launch(), ctx = await b.newContext({ viewport: { width: 1100, height: 900 } }), p = await ctx.newPage();
  const errors = [], net = [];
  p.on('pageerror', (e) => errors.push(e.message)); p.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  p.on('request', (r) => { if (!/^(file|data):/.test(r.url())) net.push(r.url()); });
  const snap = async (n) => shots && p.screenshot({ path: path.join(shots, n + '.png'), fullPage: true });
  await p.goto('file://' + path.resolve(__dirname, '../dist/Deadbolt.html'));
  await p.keyboard.type('Biscuit2019'); // field is focused on open
  assert.equal(await p.locator('.recipe').count(), 3);
  assert.match(await p.locator('.recipe .tape').first().textContent(), /^Biscuit2019-/);
  const before = await p.locator('.tape').first().textContent();
  await p.getByRole('button', { name: 'Try another: Keep' }).click();
  assert.notEqual(await p.locator('.tape').first().textContent(), before);
  await p.getByRole('button', { name: 'Copy: Keep' }).click();
  await p.locator('#toast', { hasText: /^Copied/ }).waitFor({ timeout: 3000 });
  await p.waitForTimeout(2500); await snap('1-strengthen');

  await p.getByRole('tab', { name: 'Check-up' }).click(); await snap('2-checkup');
  await p.locator('#sample').click(); await p.locator('.row').first().waitFor();
  assert.match(await p.locator('#report h2').textContent(), /^8 of 10/);
  await p.locator('.row').first().click(); await snap('3-report');
  const suggested = await p.locator('.more .tape:not(.old)').textContent();
  await p.locator('.row').first().click(); await p.locator('.row').first().click();
  assert.equal(await p.locator('.more .tape:not(.old)').textContent(), suggested, 'suggestion survives closing the row');
  await p.getByText('Mark as changed').click();
  assert.match(await p.locator('#report h2').textContent(), /^7 of 10/);
  await p.getByText('Close and forget').click();

  const file = async (name, body) => { const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'db-')), name); fs.writeFileSync(f, body); await p.setInputFiles('#file', f); };
  await file('x.csv', 'Title,URL,Username,Password\n<img src=x onerror=alert(1)>,,<b>x</b>,secret\n');
  await p.locator('.row').first().waitFor();
  assert.equal(await p.locator('#report img, #report .who b b').count(), 0, 'imported text is never treated as HTML');
  await p.getByText('Close and forget').click();
  await file('k.csv', 'Email,Gmail,joe,hunter2,https://gmail.com\nEmail,Shop,joe,hunter2,https://shop.com\n');
  await p.locator('#mapper').waitFor(); await snap('4-columns');
  assert.ok(!(await p.locator('#mapper').textContent()).includes('hunter2'));
  await p.locator('select[name=Site]').selectOption('4'); await p.locator('select[name=Password]').selectOption('3');
  await p.getByRole('button', { name: 'Check passwords' }).click(); await p.locator('.row').first().waitFor();
  assert.match(await p.locator('#report h2').textContent(), /^2 of 2/);
  await p.getByText('Close and forget').click();
  await file('e.csv', ''); await p.getByText('That file is empty').waitFor();

  // The page's own policy must stop any attempt to send data out.
  const blocked = await p.evaluate(() => fetch('https://example.com').then(() => false, () => true)); assert.ok(blocked);
  assert.deepEqual(net, []); errors.splice(0, errors.length, ...errors.filter((e) => !/example\.com|Failed to fetch/.test(e))); assert.deepEqual(errors, []);
  assert.equal(await p.evaluate(() => localStorage.length + document.cookie.length), 0);

  await p.setViewportSize({ width: 390, height: 844 }); await p.locator('#sample').click(); await p.locator('.row').first().click(); await snap('5-narrow');
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll');
  await b.close(); console.log('browser checks passed');
})().catch((e) => { console.error(e); process.exit(1); });
