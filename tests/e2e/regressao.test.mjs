// Regressão: percorre, no navegador, cada funcionalidade do site e do painel criada até hoje,
// para garantir que nenhuma mudança apague o que já existia. Modo demonstração (sem Firebase).
// Rodar com: npm run test:e2e
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';

const PORT = 8194, BASE = `http://localhost:${PORT}`;
let server, browser, ctx, site, pn;
const errors = [];

before(async () => {
  server = spawn('node', ['tools/serve.mjs'], { env: { ...process.env, PORT }, stdio: 'ignore' });
  await new Promise((r) => setTimeout(r, 600));
  browser = await chromium.launch();
  ctx = await browser.newContext({ viewport: { width: 1300, height: 900 }, acceptDownloads: true, permissions: ['clipboard-read', 'clipboard-write'] });
  await ctx.route('https://fonts.*/**', (r) => r.abort());
  await ctx.route('https://wa.me/**', (r) => r.fulfill({ body: 'ok' }));
  const hook = (p, n) => { p.on('pageerror', (e) => errors.push(`${n}: ${e.message}`)); p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`${n}: ${m.text()}`); }); };
  site = await ctx.newPage(); pn = await ctx.newPage(); hook(site, 'site'); hook(pn, 'painel');
  await site.goto(BASE + '/?demo=1'); await site.evaluate(() => localStorage.clear()); await site.reload(); await site.waitForSelector('.it2');
  await pn.goto(BASE + '/painel/?demo=1');
  await pn.fill('#lg-e', 'demo@divina.local'); await pn.fill('#lg-p', 'demo1234'); await pn.click('button[type=submit]');
  await pn.waitForSelector('.top h1');
});
after(async () => { await browser.close(); server.kill(); assert.deepEqual(errors, [], 'erros no console'); });

const tab = (n) => pn.click(`[role=tab]:has-text("${n}")`);
const lsGet = (k) => pn.evaluate((k) => JSON.parse(localStorage.getItem(k)), k);
/** Grava um pedido como se viesse do site (outra aba avisa o painel). */
const addOrder = (o) => site.evaluate((o) => {
  const id = Array.from({ length: 32 }, () => '0123456789abcdef'[Math.floor(Math.random() * 16)]).join(''), t = Date.now();
  const all = JSON.parse(localStorage.getItem('dm:orders') || '{}');
  all[id] = { id, t, rec: t, status: 'novo', nome: 'Teste', tipo: 'r', pag: 'Pix', taxa: 0, total: 26, itens: [{ id: 'parm', n: 'Parmegiana de Frango', s: 'M', q: 1, p: 26 }], eta: { min: 20, max: 30 }, ...o, id };
  localStorage.setItem('dm:orders', JSON.stringify(all));
  return id;
}, o);
const statusOf = (id) => pn.evaluate((id) => JSON.parse(localStorage.getItem('dm:orders'))[id].status, id);

/* ---------------- site do cliente ---------------- */
test('site: sem cadeado no topo; link discreto no rodapé', async () => {
  assert.equal(await site.locator('.top a[href="painel/"]').count(), 0);
  const foot = site.locator('footer a[href="painel/"]');
  assert.equal(await foot.textContent(), 'Área do restaurante');
  assert.equal(await foot.locator('svg').count(), 0);
});

test('site: cardápio, busca, categorias e links de WhatsApp', async () => {
  assert.ok(await site.locator('#cats button').count() >= 2);
  const first = (await site.textContent('.it2 b')).toLowerCase();
  await site.fill('#q', first); await site.waitForTimeout(150);
  const names = await site.$$eval('.it2 b', (e) => e.map((x) => x.textContent.toLowerCase()));
  assert.ok(names.length && names.every((n) => n.includes(first)), names.join(', '));
  await site.fill('#q', ''); await site.dispatchEvent('#q', 'input');
  const wa = await site.$$eval('a[href^="https://wa.me/"]', (a) => a.map((x) => x.href));
  assert.ok(wa.some((h) => h.startsWith('https://wa.me/5515997857492')), wa.join(' '));
});

test('site: reserva de feijoada abre, valida e envia pelo WhatsApp', async () => {
  await site.click('#res-open');
  await site.click('#res-form button[type=submit]');
  assert.match(await site.textContent('#re'), /Preencha seu nome/);
  await site.fill('#rn', 'Cliente Feijoada');
  await site.evaluate(() => { window.open = (u) => { window.__wa = u; return {}; }; });
  await site.click('#res-form button[type=submit]');
  await site.waitForSelector('#sheet-in .thx');
  assert.match(await site.evaluate(() => decodeURIComponent(window.__wa)), /RESERVA DE FEIJOADA[\s\S]*Cliente Feijoada/);
  await site.click('#sheet-in .thx button.btn');
});

test('site: lista VIP grava o cadastro', async () => {
  await site.fill('#ln', 'Ana VIP'); await site.fill('#lw', '15999990000'); await site.check('#lc');
  await site.evaluate(() => { window.open = () => ({}); });
  await site.click('#vip-form button[type=submit]');
  await site.waitForFunction(() => Object.keys(JSON.parse(localStorage.getItem('dm:leads') || '{}')).length === 1);
});

/* ---------------- painel: pedidos ---------------- */
test('painel: Pix a conferir, "Recebi" marca como pago', async () => {
  const id = await addOrder({ nome: 'Pix Pendente', pag: 'Pix' });
  await tab('Pedidos');
  const tk = pn.locator('.tk', { hasText: 'Pix Pendente' });
  await tk.locator('button:has-text("Recebi")').click();
  await pn.waitForFunction((id) => JSON.parse(localStorage.getItem('dm:orders'))[id].pago === true, id);
});

test('painel: menu Mais tem "Voltar etapa" e "Cancelar pedido" (com confirmação)', async () => {
  const id = await addOrder({ nome: 'Volta e Cancela' });
  const tk = () => pn.locator('.tk', { hasText: 'Volta e Cancela' });
  pn.once('dialog', (d) => d.accept()); // fila justa pode perguntar
  await tk().locator('.btn.main').click();
  await pn.waitForFunction((id) => JSON.parse(localStorage.getItem('dm:orders'))[id].status === 'producao', id);
  assert.equal(await tk().locator('.tk__a > button:has-text("Cancelar")').count(), 0, 'Cancelar não fica mais ao lado do botão principal');
  await tk().locator('.more summary').click();
  await tk().locator('.mi:has-text("Voltar etapa")').click();
  await pn.waitForFunction((id) => JSON.parse(localStorage.getItem('dm:orders'))[id].status === 'novo', id);
  let asked = '';
  pn.once('dialog', (d) => { asked = d.message(); d.accept(); });
  if (!(await tk().locator('.more[open]').count())) await tk().locator('.more summary').click();
  await tk().locator('.mi.danger').click();
  await pn.waitForFunction((id) => JSON.parse(localStorage.getItem('dm:orders'))[id].status === 'cancelado', id);
  assert.match(asked, /Cancelar o pedido/);
  if (!(await pn.locator('.resumo[open]').count())) await pn.click('.resumo summary');
  await pn.check('label:has-text("mostrar cancelados") input');
  await pn.locator('.tk', { hasText: 'Volta e Cancela' }).locator('button:has-text("Reabrir")').click();
  await pn.uncheck('label:has-text("mostrar cancelados") input');
  await pn.waitForFunction((id) => JSON.parse(localStorage.getItem('dm:orders'))[id].status !== 'cancelado', id);
});

test('painel: imprimir a comanda', async () => {
  await addOrder({ nome: 'Para Imprimir', pag: 'Dinheiro', troco: 'R$ 50' });
  await pn.evaluate(() => { window.print = () => { window.__printed = true; }; });
  await pn.locator('.tk', { hasText: 'Para Imprimir' }).locator('button:has-text("Imprimir")').click();
  assert.ok(await pn.evaluate(() => window.__printed));
  assert.match(await pn.textContent('#receipt'), /PEDIDO Nº[\s\S]*Para Imprimir[\s\S]*COBRAR EM DINHEIRO/);
});

test('painel: resumo do dia sem repetir os números do topo; outro dia', async () => {
  await pn.click('.resumo summary');
  const labels = await pn.$$eval('.resumo .kpi small', (e) => e.map((x) => x.textContent));
  assert.deepEqual(labels.slice(0, 4), ['Ticket médio', 'Taxas de entrega', 'Atrasados', 'Preparo médio']);
  assert.match(await pn.textContent('.kpis'), /Pedidos[\s\S]*Vendido[\s\S]*Na fila/);
  assert.ok(await pn.locator('.resumo input[type=date]').count());
  assert.match(await pn.textContent('.resumo'), /Caixa por forma de pagamento/);
});

/* ---------------- painel: custos (ficha técnica) e CMV ---------------- */
test('custos: exemplo, visão geral colorida, calculadora e simulador', async () => {
  await tab('Custos');
  await pn.click('button:has-text("Carregar exemplo")');
  await pn.waitForSelector('.frow');
  assert.ok(await pn.locator('.frow.fx-red').count() >= 1 && await pn.locator('.frow.fx-green').count() >= 1);
  await pn.locator('.frow', { hasText: 'Parmegiana de Frango M' }).click();
  await pn.waitForSelector('.fres.fx-green');
  const sim = pn.locator('label', { hasText: 'Simular preço' }).locator('input');
  await sim.fill('10');
  await pn.waitForSelector('.fres.fx-red');
  assert.match(await pn.textContent('.fres'), /PERDE/);
});

test('custos: ingredientes e custos fixos salvam', async () => {
  await pn.click('.ftabs button:has-text("Ingredientes")');
  assert.ok(await pn.locator('.iline').count() >= 10);
  pn.once('dialog', (d) => d.accept());
  await pn.click('button:has-text("Salvar ingredientes")');
  await pn.click('.ftabs button:has-text("Custos fixos")');
  await pn.fill('#fx-mes', '7000');
  await pn.click('button:has-text("Salvar custos fixos")');
  await pn.waitForFunction(() => JSON.parse(localStorage.getItem('dm:cfg:ficha')).fixos.mes === 7000);
});

test('CMV: resumo do dia e do mês usam a ficha', async () => {
  await tab('Pedidos');
  if (!(await pn.locator('.resumo[open]').count())) await pn.click('.resumo summary');
  await pn.waitForSelector('.cmv');
  assert.match(await pn.textContent('.cmv'), /CMV %/);
  await pn.click('.cmv button:has-text("Ver o mês")');
  await pn.waitForSelector('.cmv .mes');
  assert.match(await pn.textContent('.cmv .mes'), /Lucro por prato no mês/);
});

/* ---------------- painel: cardápio ---------------- */
test('cardápio: filtro hoje/todos, categoria abre e fecha, acabou hoje', async () => {
  await tab('Cardápio');
  const hoje = await pn.locator('.prow').count();
  await pn.click('.mfil button:has-text("Todos")');
  const todos = await pn.locator('.prow').count();
  assert.ok(todos > hoje, `todos ${todos} > hoje ${hoje}`);
  const cat = pn.locator('details.mcat').first();
  await cat.locator('summary').click();
  assert.equal(await cat.getAttribute('open'), null);
  await cat.locator('summary').click();
  const row = pn.locator('.prow', { hasText: 'Parmegiana de Frango' }).first();
  if ((await row.locator('.sw').getAttribute('aria-checked')) === 'false') await row.locator('.sw').click();
  await row.locator('.acabou').click();
  await site.reload(); await site.waitForSelector('.it2');
  await site.waitForFunction(() => [...document.querySelectorAll('.it2[aria-disabled=true] b')].some((b) => b.textContent === 'Parmegiana de Frango'));
  await row.locator('.acabou').click();
  await pn.click('.mfil button:has-text("Aparecendo hoje")');
});

test('cardápio: copiar para WhatsApp e plano da semana', async () => {
  await pn.click('button:has-text("Copiar para WhatsApp")');
  assert.match(await pn.evaluate(() => navigator.clipboard.readText()), /CARDÁPIO DE HOJE/);
  await pn.click('summary:has-text("Plano da semana")');
  await pn.click('.days button:has-text("Terça")');
  await pn.click('button:has-text("Salvar plano de Terça")');
  await pn.waitForFunction(() => { const p = JSON.parse(localStorage.getItem('dm:cfg:plan')); return p && p.dias && p.dias[2]; });
});

/* ---------------- painel: ajustes ---------------- */
test('ajustes: prazos, entregadores, aviso repetido, tela ligada, testar som', async () => {
  await tab('Ajustes');
  await pn.fill('#o-base', '30'); await pn.click('button:has-text("Salvar prazos")');
  await pn.waitForFunction(() => JSON.parse(localStorage.getItem('dm:cfg:ops')).base === 30);
  await pn.click('button:has-text("Adicionar")');
  await pn.waitForFunction(() => document.querySelectorAll('.motoin').length === 3);
  await pn.locator('.motoin').nth(2).fill('Moto Três'); await pn.click('button:has-text("Salvar nomes")');
  await pn.waitForFunction(() => JSON.parse(localStorage.getItem('dm:cfg:team')).motos.includes('Moto Três'));
  await pn.click('[aria-label="Repetir aviso"]');
  assert.equal(await pn.evaluate(() => localStorage.getItem('dm:alarm')), '0');
  await pn.click('[aria-label="Repetir aviso"]');
  await pn.click('[aria-label="Manter a tela ligada"]');
  assert.equal(await pn.evaluate(() => localStorage.getItem('dm:wake')), '0');
  await pn.click('[aria-label="Manter a tela ligada"]');
  assert.equal(await pn.locator('button:has-text("Testar")').count(), 1);
});

test('ajustes: custo manual e meta de CMV; baixar planilha da lista VIP', async () => {
  await pn.fill('#c-meta', '32');
  await pn.click('button:has-text("Salvar custos")');
  await pn.waitForFunction(() => JSON.parse(localStorage.getItem('dm:cfg:costs')).meta === 32);
  const [dl] = await Promise.all([pn.waitForEvent('download'), pn.click('button:has-text("Baixar planilha")')]);
  assert.match(dl.suggestedFilename(), /lista-vip/);
});

/* ---------------- painel: novidades ---------------- */
test('relatórios: semana, clientes que mais pedem e busca no histórico', async () => {
  await tab('Relatórios');
  await pn.waitForSelector('.dbars li');
  assert.equal(await pn.locator('.dbars li').count(), 7);
  assert.ok(await pn.evaluate(() => document.querySelector('.rel .kpis').getBoundingClientRect().height) < 400, 'números do relatório sem espaço vazio');
  assert.ok(await pn.locator('.clients li').count() >= 1);
  await pn.fill('#rep-q', 'pix pendente');
  await pn.waitForFunction(() => document.querySelectorAll('.hrow').length === 1 && document.querySelector('.hrow').textContent.includes('Pix Pendente'));
  await pn.click('.seg3 button:has-text("30 dias")');
  await pn.waitForFunction(() => document.querySelectorAll('.dbars li').length === 30);
});

test('modo cozinha: entra e sai', async () => {
  await tab('Pedidos');
  await pn.click('button:has-text("Modo cozinha")');
  await pn.waitForSelector('body.kitchen');
  assert.equal(await pn.textContent('.top h1'), 'Cozinha');
  assert.equal(await pn.locator('[role=tab]').count(), 0);
  await pn.click('button:has-text("Sair do modo cozinha")');
  await pn.waitForSelector('[role=tab]');
  assert.equal(await pn.evaluate(() => document.body.classList.contains('kitchen')), false);
});

test('dicas: abertas nas primeiras vezes, recolhidas depois', async () => {
  assert.equal(await pn.locator('details.hint').first().getAttribute('open'), '');
  await pn.evaluate(() => localStorage.setItem('dm:dica:pedidos', '9'));
  await pn.reload(); await pn.waitForSelector('.top h1');
  assert.equal(await pn.locator('details.hint').first().getAttribute('open'), null);
});

test('painel: sair volta para o login', async () => {
  await tab('Ajustes');
  await pn.click('button:has-text("Sair")');
  await pn.waitForSelector('#lg-e');
});

test('faixa de som: aparece quando o navegador bloqueia e some ao tocar', async () => {
  const b2 = await chromium.launch({ args: ['--autoplay-policy=document-user-activation-required'] });
  const c2 = await b2.newContext({ viewport: { width: 1000, height: 800 } });
  await c2.addInitScript(() => sessionStorage.setItem('dm:auth', '1')); // já logado: abriu sem tocar na tela
  const p2 = await c2.newPage();
  await p2.goto(BASE + '/painel/?demo=1');
  await p2.waitForSelector('.snd-bar');
  await p2.click('.snd-bar');
  await p2.waitForFunction(() => !document.querySelector('.snd-bar'), null, { timeout: 5000 });
  await b2.close();
});
