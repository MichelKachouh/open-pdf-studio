// Smoke test: launches the real Electron app, opens a sample PDF, draws annotations, saves, and verifies output.
const { _electron: electron } = require('playwright-core');
const path = require('path'), fs = require('fs');
(async () => {
  const sample = path.join(__dirname, 'sample.pdf');
  const app = await electron.launch({ executablePath: require('electron'), args: [path.join(__dirname, '..'), sample] });
  const w = await app.firstWindow();
  const errs = []; w.on('pageerror', (e) => errs.push(e.message)); w.on('console', (m) => m.type() === 'error' && errs.push(m.text()));
  await w.waitForFunction(() => window.__S && window.__S.pages.length === 3, null, { timeout: 20000 });
  console.log('pages loaded:', await w.evaluate(() => window.__S.pages.length));
  await w.waitForTimeout(1500);
  const box = await w.locator('.page').first().boundingBox();
  const drag = async (tool, dx, dy) => { await w.click(`[data-tool=${tool}]`); await w.mouse.move(box.x + 100, box.y + 300); await w.mouse.down(); await w.mouse.move(box.x + 100 + dx, box.y + 300 + dy, { steps: 5 }); await w.mouse.up(); };
  await drag('rect', 120, 60); await drag('ell', 100, 50); await drag('arrow', 150, 20); await drag('ink', 80, 40); await drag('redact', 90, 20);
  await w.click('[data-tool=text]'); await w.mouse.click(box.x + 80, box.y + 450); await w.waitForTimeout(500); await w.keyboard.type('Typed text é'); await w.mouse.click(box.x + 400, box.y + 600);
  console.log('annotations on page 1:', await w.evaluate(() => window.__S.anns[0].map((a) => a.t).join(',')));
  // highlight via text selection
  await w.click('[data-tool=hl]');
  await w.evaluate(() => { const s = document.querySelector('.textLayer span'); const r = document.createRange(); r.selectNodeContents(s); const g = getSelection(); g.removeAllRanges(); g.addRange(r); });
  await w.dispatchEvent('body', 'mouseup');
  const anns = await w.evaluate(() => window.__S.anns[0].map((a) => a.t));
  console.log('after highlight:', anns.join(','));
  // page op
  await w.click('#pgRotR'); await w.waitForTimeout(800);
  console.log('page count after rotate:', await w.evaluate(() => window.__S.pages.length), 'rotation:', await w.evaluate(() => window.__S.pages[0].vp.rotation));
  await w.click('#pgBlank'); await w.waitForTimeout(800);
  console.log('page count after blank:', await w.evaluate(() => window.__S.pages.length));
  await w.screenshot({ path: path.join(__dirname, 'shot.png') });
  const out = await w.evaluate(async () => { const b = await window.__exportForTest(); return Array.from(b); });
  fs.writeFileSync(path.join(__dirname, 'out.pdf'), Buffer.from(out));
  console.log('errors:', errs);
  const pages = await w.evaluate(() => window.__S.pages.length);
  if (pages !== 4) throw new Error(`expected 4 pages after adding a blank page, got ${pages}`);
  for (const t of ['rect', 'ell', 'arrow', 'ink', 'redact', 'text', 'hl']) if (!anns.includes(t)) throw new Error(`missing annotation ${t}`);
  if (errs.length) throw new Error(`page errors: ${errs.join('; ')}`);
  // Security: the renderer must not write to a path the user never chose in this session.
  const ungranted = path.join(require('os').tmpdir(), 'open-pdf-studio-smoke-ungranted.pdf');
  const refused = await w.evaluate((p) => window.api.save(new Uint8Array([37, 80, 68, 70]), p, 'x').then(() => false, () => true), ungranted);
  if (!refused || fs.existsSync(ungranted)) throw new Error('save to an ungranted path was not refused');
  if (!fs.existsSync(path.join(__dirname, 'out.pdf'))) throw new Error('export did not write out.pdf');
  console.log('smoke test passed');
  await Promise.race([app.close(), new Promise((r) => setTimeout(r, 15000))]);
  process.exit(0);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
