// Acabamento da página do cliente: feijoada compacta, itens sem foto em linha, ícones no lugar de emoji.
// Rodar com: npm run test:e2e
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chromium, devices } from 'playwright';

const PORT = 8195, BASE = `http://localhost:${PORT}`;
let server, browser, ctx, p;
const errs = [];
before(async () => {
  server = spawn('node', ['tools/serve.mjs'], { env: { ...process.env, PORT }, stdio: 'ignore' });
  await new Promise((r) => setTimeout(r, 600));
  browser = await chromium.launch();
  ctx = await browser.newContext({ ...devices['Pixel 7'] });
  await ctx.route('https://fonts.*/**', (r) => r.abort());
  p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push(e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await p.goto(BASE + '/?demo=1'); await p.waitForSelector('.it2');
});
after(async () => { await browser.close(); server.kill(); assert.deepEqual(errs, [], 'erros no console'); });

test('feijoada: cartão compacto, formulário abre e fecha no botão', async () => {
  assert.equal(await p.locator('#res-form').isHidden(), true);
  const h = await p.locator('#reserva').evaluate((e) => e.getBoundingClientRect().height);
  assert.ok(h < 420, `cartão da feijoada com ${Math.round(h)} px`);
  await p.click('#res-open');
  assert.equal(await p.locator('#res-form').isVisible(), true);
  assert.equal(await p.getAttribute('#res-open', 'aria-expanded'), 'true');
  await p.click('#res-open');
  assert.equal(await p.locator('#res-form').isHidden(), true);
});

test('itens sem foto viram linha compacta, sem caixa de imagem', async () => {
  const semFoto = p.locator('.it2.sm');
  assert.ok(await semFoto.count() > 5);
  assert.equal(await semFoto.locator('.im').count(), 0);
  assert.ok(await p.locator('.it2:not(.sm) .im img').count() > 5, 'pratos com foto continuam com a foto');
});

test('página sem emoji; ícones do site carregam', async () => {
  const txt = await p.evaluate(() => document.body.innerText);
  const emo = txt.match(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B50}]/gu);
  assert.equal(emo, null, 'emoji encontrados: ' + (emo || []).join(' '));
  const ok = await p.evaluate(() => fetch('assets/img/icons.svg').then((r) => r.ok && r.text()).then((t) => !!t && t.includes('id="pin"')));
  assert.ok(ok);
  assert.ok(await p.locator('svg.ic').count() > 10);
});

test('topo tem um botão principal e o WhatsApp como secundário', async () => {
  assert.equal(await p.locator('.hero .btn').count(), 2);
  assert.equal(await p.locator('.hero .btn.glow').textContent(), 'Ver cardápio de hoje');
  assert.equal(await p.locator('.hero .btn.ghost').count(), 1);
});
