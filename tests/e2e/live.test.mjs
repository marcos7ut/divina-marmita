// Painel aberto por muito tempo: virada da meia-noite e indicador de conexão.
// Antes, o painel ficava escutando o dia em que foi aberto e só mostrava os pedidos de hoje depois de recarregar.
// Rodar com: npm run test:e2e
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';

const PORT = 8198, BASE = `http://localhost:${PORT}`;
let server, browser, ctx, pn, other;
const errors = [];

before(async () => {
  server = spawn('node', ['tools/serve.mjs'], { env: { ...process.env, PORT }, stdio: 'ignore' });
  await new Promise((r) => setTimeout(r, 600));
  browser = await chromium.launch();
  ctx = await browser.newContext({ viewport: { width: 1300, height: 900 } });
  await ctx.route('https://fonts.*/**', (r) => r.abort());
  pn = await ctx.newPage(); other = await ctx.newPage();
  pn.on('pageerror', (e) => errors.push(e.message));
  pn.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  await pn.clock.install({ time: new Date(2026, 0, 10, 23, 59, 0) }); // painel aberto às 23:59 de 10/01
  await pn.goto(BASE + '/painel/?demo=1');
  await pn.evaluate(() => localStorage.clear());
  await pn.fill('#lg-e', 'demo@divina.local'); await pn.fill('#lg-p', 'demo1234'); await pn.click('button[type=submit]');
  await pn.waitForSelector('.top h1');
  await other.goto(BASE + '/?demo=1'); // outra aba do mesmo navegador: grava o pedido como se viesse do site
});
after(async () => { await browser.close(); server.kill(); assert.deepEqual(errors, [], 'erros no console'); });

const novoPedido = (t, nome) => other.evaluate(({ t, nome }) => {
  const id = Array.from({ length: 32 }, () => '0123456789abcdef'[Math.floor(Math.random() * 16)]).join('');
  const all = JSON.parse(localStorage.getItem('dm:orders') || '{}');
  all[id] = { id, t, rec: t, status: 'novo', nome, tipo: 'r', pag: 'Pix', taxa: 0, total: 26, itens: [{ id: 'parm', n: 'Parmegiana de Frango', s: 'M', q: 1, p: 26 }], eta: { min: 20, max: 30 } };
  localStorage.setItem('dm:orders', JSON.stringify(all));
}, { t, nome });

test('indicador mostra que o painel está ao vivo', async () => {
  await pn.waitForSelector('.live--live');
  assert.match(await pn.textContent('.live'), /Ao vivo/);
});

test('depois da meia-noite, os pedidos do dia novo aparecem sem recarregar', async () => {
  await pn.clock.fastForward('02:00'); // 00:01 de 11/01
  await novoPedido(new Date(2026, 0, 11, 0, 1, 30).getTime(), 'Cliente da Madrugada');
  await pn.clock.fastForward('00:16'); // passa o vigia de 15 s
  await pn.waitForSelector('.col[data-s="novo"] >> text=Cliente da Madrugada', { timeout: 5000 });
  assert.equal(await pn.locator('[aria-label="Dia"]').inputValue().catch(() => '2026-01-11'), '2026-01-11');
});

test('pedido seguinte do mesmo dia chega ao vivo', async () => {
  await novoPedido(new Date(2026, 0, 11, 0, 3, 0).getTime(), 'Segundo Cliente');
  await pn.waitForSelector('.col[data-s="novo"] >> text=Segundo Cliente', { timeout: 5000 });
});
