// Topo do site: no celular em pé o prato aparece inteiro, com a mesma foto desfocada ao fundo; no computador nada muda.
// Rodar com: npm run test:e2e
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chromium, devices } from 'playwright';

const PORT = 8196, BASE = `http://localhost:${PORT}`;
let server, browser;
before(async () => {
  server = spawn('node', ['tools/serve.mjs'], { env: { ...process.env, PORT }, stdio: 'ignore' });
  await new Promise((r) => setTimeout(r, 600));
  browser = await chromium.launch();
});
after(async () => { await browser.close(); server.kill(); });

const state = (p) => p.evaluate(() => {
  const fg = document.querySelector('#sl img.on:not(.bk)'), bks = [...document.querySelectorAll('#sl .bk')], bk = document.querySelector('#sl .bk.on');
  return { fit: getComputedStyle(fg).objectFit, fg: fg.currentSrc || fg.src, n: bks.length, bk: bk && bk.src, bkShown: bk ? getComputedStyle(bk).display !== 'none' : false };
});

test('celular em pé: prato inteiro, só 2 camadas de fundo e o fundo acompanha a troca', async () => {
  const ctx = await browser.newContext({ ...devices['Pixel 7'] }); const p = await ctx.newPage(); const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(BASE + '/?demo=1'); await p.waitForSelector('#sl .bk.on');
  const a = await state(p);
  assert.equal(a.fit, 'contain');
  assert.equal(a.n, 2);
  assert.ok(a.bkShown);
  assert.equal(a.bk, a.fg, 'fundo é a mesma foto do prato');
  await p.waitForFunction((src) => (document.querySelector('#sl img.on:not(.bk)') || {}).src !== src, a.fg, { timeout: 8000 });
  const b = await state(p);
  assert.equal(b.bk, b.fg, 'fundo trocou junto com o prato');
  assert.deepEqual(errs, []);
  await ctx.close();
});

test('computador: continua preenchendo a tela, sem fundo desfocado', async () => {
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 } }); const p = await ctx.newPage();
  await p.goto(BASE + '/?demo=1'); await p.waitForSelector('#sl .bk.on', { state: 'attached' });
  const a = await state(p);
  assert.equal(a.fit, 'cover');
  assert.equal(a.bkShown, false);
  await ctx.close();
});
