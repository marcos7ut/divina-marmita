import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dayKey, isOpenNow, ago } from '../assets/js/lib/dates.js';
import { resolveMenu, applyState, stateOf, weekPlan } from '../assets/js/lib/menuState.js';
import { add, change, totals, lines, MIN_ORDER, FEE } from '../assets/js/lib/cart.js';
import { estimate, isLate, queueSize } from '../assets/js/lib/eta.js';
import { buildOrder, buildLead } from '../assets/js/lib/validate.js';
import { summarize, leadsCsv } from '../assets/js/lib/stats.js';
import { transition, next, prev, flowOf, customerText } from '../assets/js/lib/status.js';
import { numbering, queue, waitingBefore, money, motoSummary, parseMoney, byArrival } from '../assets/js/lib/orders.js';
import { orderMessage } from '../assets/js/lib/wa.js';

const catalog = JSON.parse(readFileSync(new URL('../data/menu.json', import.meta.url)));

test('catálogo: ids únicos, preços válidos e imagens existentes', async () => {
  const { existsSync } = await import('node:fs');
  const ids = catalog.pratos.map((p) => p.id);
  assert.equal(new Set(ids).size, ids.length);
  const cats = new Set(catalog.categorias.map((c) => c.id));
  for (const p of catalog.pratos) {
    assert.ok(cats.has(p.cat), p.id + ' categoria');
    assert.ok(p.tamanhos.length && p.tamanhos.every((t) => t.preco > 0 && t.id && t.nome), p.id + ' tamanhos');
    if (p.img) assert.ok(existsSync(new URL('../assets/img/' + p.img, import.meta.url)), p.id + ' imagem');
  }
  for (const d of Object.values(catalog.semana)) for (const id of d) assert.ok(ids.includes(id), 'plano referencia ' + id);
});

test('dayKey usa zeros (comparação de dias não quebra em 1-9)', () => {
  assert.equal(dayKey(new Date(2026, 0, 5)), '2026-01-05');
  assert.notEqual(dayKey(new Date(2026, 0, 5)), dayKey(new Date(2026, 9, 5)));
});

test('horário de funcionamento', () => {
  assert.equal(isOpenNow(new Date(2026, 10, 26, 12, 0)), true);   // quinta 12h
  assert.equal(isOpenNow(new Date(2026, 10, 26, 15, 0)), false);
  assert.equal(isOpenNow(new Date(2026, 10, 26, 18, 30)), true);
  assert.equal(isOpenNow(new Date(2026, 10, 29, 12, 0)), false);  // domingo
});

test('cardápio: sem edição do dia vale o plano da semana', () => {
  const quinta = new Date(2026, 10, 26, 12);
  const st = resolveMenu(catalog, null, null, quinta);
  assert.ok(st.on.has('bife') && st.on.has('lasanha') && !st.on.has('parm'));
  assert.equal(st.custom, false);
});

test('cardápio: edição de ontem é ignorada, a de hoje vale', () => {
  const hoje = new Date(2026, 10, 26, 12);
  const ontem = { day: '2026-11-25', on: ['parm'], out: [] };
  assert.ok(!resolveMenu(catalog, ontem, null, hoje).on.has('parm'));
  const doc = { day: '2026-11-26', on: ['parm', 'bife'], out: ['bife'] };
  const st = resolveMenu(catalog, doc, null, hoje);
  assert.deepEqual([...st.on].sort(), ['bife', 'parm']);
  assert.equal(stateOf(st, 'bife'), 'esgotado');
  assert.equal(stateOf(st, 'parm'), 'ativo');
  assert.equal(stateOf(st, 'lagarto'), 'oculto');
});

test('cardápio: ids desconhecidos são descartados', () => {
  const st = resolveMenu(catalog, { day: '2026-11-26', on: ['xxx', 'parm'], out: [] }, null, new Date(2026, 10, 26));
  assert.deepEqual([...st.on], ['parm']);
});

test('applyState: ativo, esgotado e oculto', () => {
  const now = new Date(2026, 10, 26);
  let st = resolveMenu(catalog, null, null, now);
  let doc = applyState(catalog, st, 'parm', 'ativo', now);
  assert.ok(doc.on.includes('parm') && !doc.out.includes('parm'));
  st = resolveMenu(catalog, doc, null, now);
  doc = applyState(catalog, st, 'parm', 'esgotado', now);
  assert.ok(doc.on.includes('parm') && doc.out.includes('parm'));
  st = resolveMenu(catalog, doc, null, now);
  doc = applyState(catalog, st, 'parm', 'oculto', now);
  assert.ok(!doc.on.includes('parm') && !doc.out.includes('parm'));
});

test('plano salvo pelo dono substitui o padrão só nos dias informados', () => {
  const p = weekPlan(catalog, { dias: { 2: ['parm'] } });
  assert.deepEqual(p[2], ['parm']);
  assert.deepEqual(p[1], catalog.semana[1]);
});

test('carrinho: preço vem do catálogo, itens inválidos são ignorados', () => {
  let c = add({}, 'parm', 'M', 2);
  c = add(c, 'parm', 'G');
  c['fantasma|M'] = 5; c['parm|XXG'] = 3; c['bife|P'] = -1;
  const t = totals(c, catalog, 'e');
  assert.equal(t.lines.length, 2);
  assert.equal(t.subtotal, 82);
  assert.equal(t.fee, FEE);
  assert.equal(t.total, 84.99);
  assert.equal(totals(c, catalog, 'r').fee, 0);
});

test('carrinho: mínimo, remoção e limite', () => {
  let c = add({}, 'cola', 'Única');
  assert.equal(totals(c, catalog, 'r').missing, MIN_ORDER - 4);
  c = change(c, 'cola|Única', -1);
  assert.deepEqual(c, {});
  for (let i = 0; i < 50; i++) c = add(c, 'cola', 'Única');
  assert.equal(c['cola|Única'], 30);
});

test('previsão cresce com a fila e a entrega soma o deslocamento', () => {
  const vazio = estimate(0, undefined, 'r'), cheio = estimate(10, undefined, 'r');
  assert.ok(cheio.max > vazio.max && vazio.min <= vazio.max);
  assert.ok(estimate(3, undefined, 'e').max > estimate(3, undefined, 'r').max);
  assert.ok(estimate(0, { cozinheiros: 0 }, 'r').max > 0); // não divide por zero
});

test('atraso e fila', () => {
  const o = { t: 0, status: 'producao', eta: { min: 20, max: 30 } };
  assert.equal(isLate(o, 29 * 60000), false);
  assert.equal(isLate(o, 31 * 60000), true);
  assert.equal(isLate({ ...o, status: 'concluido' }, 999 * 60000), false);
  assert.equal(queueSize([{ status: 'novo' }, { status: 'producao' }, { status: 'pronto' }]), 2);
});

const base = { cart: { 'parm|M': 1 }, catalog, mode: 'e', nome: '  Maria   Silva ', tel: '(15) 99999-1234', end: 'Rua A, 10', pag: 'Pix', obs: 'sem cebola\n\n', eta: { min: 30, max: 45 } };

test('pedido válido é normalizado', () => {
  const r = buildOrder(base);
  assert.ok(r.ok, r.error);
  assert.equal(r.order.nome, 'Maria Silva');
  assert.equal(r.order.tel, '15999991234');
  assert.equal(r.order.obs, 'sem cebola');
  assert.equal(r.order.total, 28.99);
  assert.equal(r.order.status, 'novo');
  assert.match(r.order.id, /^[0-9a-f]{32}$/);
});

test('pedido inválido é recusado com motivo', () => {
  assert.equal(buildOrder({ ...base, cart: {} }).ok, false);
  assert.match(buildOrder({ ...base, cart: { 'cola|Única': 1 } }).error, /mínimo/);
  assert.equal(buildOrder({ ...base, nome: 'A' }).ok, false);
  assert.equal(buildOrder({ ...base, end: '' }).ok, false);
  assert.equal(buildOrder({ ...base, mode: 'r', end: '' }).ok, true);
  assert.equal(buildOrder({ ...base, tel: '123' }).ok, false);
  assert.equal(buildOrder({ ...base, pag: 'Bitcoin' }).ok, false);
});

test('textos longos e caracteres de controle são cortados', () => {
  const r = buildOrder({ ...base, nome: 'x'.repeat(500), obs: 'y'.repeat(900) + '\u0000' });
  assert.equal(r.order.nome.length, 60);
  assert.equal(r.order.obs.length, 200);
});

test('lead exige aceite, nome e telefone', () => {
  assert.equal(buildLead({ nome: 'Ana', tel: '15999990000', aceite: false }).ok, false);
  assert.equal(buildLead({ nome: 'Ana', tel: '1', aceite: true }).ok, false);
  assert.equal(buildLead({ nome: 'Ana', tel: '15999990000', email: 'ruim', aceite: true }).ok, false);
  assert.equal(buildLead({ nome: 'Ana', tel: '15999990000', aceite: true }).ok, true);
});

test('estatísticas do dia', () => {
  const t0 = new Date(2026, 10, 26, 12, 0).getTime();
  const mk = (o) => ({ eta: { min: 20, max: 30 }, itens: [{ n: 'Parmegiana', q: 1 }], tipo: 'e', pag: 'Pix', status: 'concluido', total: 30, t: t0, ...o });
  const orders = [
    mk({ ts: { novo: t0, producao: t0 + 60000, pronto: t0 + 11 * 60000 } }),
    mk({ total: 50, itens: [{ n: 'Parmegiana', q: 2 }, { n: 'Bife', q: 1 }], tipo: 'r', pag: 'Dinheiro' }),
    mk({ status: 'cancelado', total: 999 }),
    mk({ status: 'novo', t: t0 - 40 * 60000 }),
  ];
  const s = summarize(orders, t0 + 5 * 60000);
  assert.equal(s.count, 3);
  assert.equal(s.revenue, 110);
  assert.equal(s.ticket, 36.67);
  assert.equal(s.queue, 1);
  assert.equal(s.late, 1);
  assert.equal(s.avgPrep, 10);
  assert.equal(s.top[0].n, 'Parmegiana');
  assert.equal(s.top[0].q, 4);
  assert.equal(s.cancelled, 1);
  assert.equal(s.byHour[12], 2);
});

test('transições carimbam a etapa', () => {
  const o = { t: 100, status: 'novo' };
  const p = transition(o, 'producao', 200);
  assert.deepEqual(p, { status: 'producao', ts: { novo: 100, producao: 200 } });
  const e = { tipo: 'e', status: 'pronto' }, r = { tipo: 'r', status: 'pronto' };
  assert.equal(next(e), 'saiu');                       // entrega passa pela rua
  assert.equal(next(r), 'concluido');                  // retirada não
  assert.equal(next({ ...e, status: 'saiu' }), 'concluido');
  assert.equal(next({ ...e, status: 'concluido' }), null);
  assert.equal(prev({ ...e, status: 'novo' }), null);
  assert.equal(prev({ ...e, status: 'saiu' }), 'pronto');
  assert.deepEqual(flowOf(r), ['novo', 'producao', 'pronto', 'concluido']);
  assert.match(customerText({ ...e, status: 'saiu', moto: 'João' }), /com João/);
});

test('mensagem de WhatsApp contém itens, total e previsão', () => {
  const { order } = buildOrder(base);
  const m = orderMessage(order);
  assert.match(m, /1x Parmegiana de Frango \(M\)/);
  assert.match(m, /R\$ 28,99/);
  assert.match(m, /30–45 min/);
});

test('CSV da lista VIP escapa aspas e começa com BOM', () => {
  const csv = leadsCsv([{ t: 0, nome: 'A "B"', tel: '1', email: '', interesses: 'x' }]);
  assert.ok(csv.startsWith('﻿'));
  assert.ok(csv.includes('"A ""B"""'));
});

test('ago', () => {
  assert.equal(ago(0, 30000), 'agora');
  assert.equal(ago(0, 5 * 60000), 'há 5 min');
  assert.equal(ago(0, 65 * 60000), 'há 1 h 05');
});

const O = (id, t, over = {}) => ({ id, t, status: 'novo', nome: id, tipo: 'e', pag: 'Pix', total: 30, taxa: 2.99, itens: [], eta: { min: 20, max: 30 }, ...over });

test('numeração e fila seguem a ordem de chegada do servidor, não a do aparelho', () => {
  // "b" tem relógio do celular adiantado (t maior), mas chegou ao servidor ANTES de "c"
  const list = [O('c', 100, { rec: 300 }), O('a', 500, { rec: 100 }), O('b', 900, { rec: 200 })];
  const n = numbering(list);
  assert.equal(n.get('a'), 1); assert.equal(n.get('b'), 2); assert.equal(n.get('c'), 3);
  assert.deepEqual(queue(list, 'novo').map((o) => o.id), ['a', 'b', 'c']);
});

test('sem rec (modo demonstração) usa a hora do pedido; empate desempata por id', () => {
  const list = [O('z', 10), O('y', 10), O('x', 5)];
  assert.deepEqual(list.sort(byArrival).map((o) => o.id), ['x', 'y', 'z']);
});

test('waitingBefore avisa quem chegou antes e ainda não começou', () => {
  const list = [O('a', 1), O('b', 2), O('c', 3, { status: 'producao' })];
  assert.deepEqual(waitingBefore(list, list[1]).map((o) => o.id), ['a']);
  assert.deepEqual(waitingBefore(list, list[0]), []);
});

test('dinheiro: cobrar, troco e quanto levar', () => {
  assert.equal(parseMoney('R$ 50'), 50); assert.equal(parseMoney('50,00'), 50); assert.equal(parseMoney('1.000,50'), 1000.5); assert.equal(parseMoney(''), null);
  const m = money(O('a', 1, { pag: 'Dinheiro', total: 32.99, troco: 'R$ 50' }));
  assert.deepEqual([m.kind, m.cobrar, m.troco, m.levar], ['dinheiro', 32.99, 50, 17.01]);
  assert.equal(money(O('a', 1, { pag: 'Dinheiro', total: 32.99, troco: '' })).levar, null);
  assert.equal(money(O('a', 1, { pag: 'Dinheiro', total: 32.99, troco: 'R$ 30' })).levar, null); // troco menor que o total
  assert.equal(money(O('a', 1, { pag: 'Débito/Crédito na entrega' })).kind, 'maquininha');
  assert.equal(money(O('a', 1, { pag: 'Pix' })).kind, 'confirmar');
  assert.equal(money(O('a', 1, { pag: 'Pix', pago: true })).cobrar, 0);
});

test('acerto por entregador: rua, taxas e dinheiro a prestar contas', () => {
  const list = [
    O('1', 1, { status: 'saiu', moto: 'João', pag: 'Dinheiro', total: 40 }),
    O('2', 2, { status: 'saiu', moto: 'João', pag: 'Pix', pago: true, total: 30 }),
    O('3', 3, { status: 'concluido', moto: 'João', pag: 'Dinheiro', total: 28.99 }),
    O('4', 4, { status: 'concluido', moto: 'João', pag: 'Débito/Crédito na entrega', total: 26 }),
    O('5', 5, { status: 'concluido', moto: 'Pedro', pag: 'Pix', pago: true, total: 50 }),
    O('6', 6, { status: 'cancelado', moto: 'Pedro', total: 99 }),
  ];
  const [joao, pedro, ana] = motoSummary(list, ['João', 'Pedro', 'Ana']);
  assert.equal(joao.rua.length, 2); assert.equal(joao.cobrarNaRua, 40);
  assert.equal(joao.entregues, 2); assert.equal(joao.taxas, 5.98);
  assert.equal(joao.acertoDinheiro, 28.99); assert.equal(joao.acertoMaquininha, 26);
  assert.equal(pedro.entregues, 1); assert.equal(pedro.acertoDinheiro, 0);
  assert.equal(ana.entregues, 0);
});

test('estatísticas: valor por forma de pagamento e Pix a conferir', () => {
  const t = 1000;
  const list = [O('1', t, { status: 'producao', pag: 'Pix', total: 30 }), O('2', t, { status: 'concluido', pag: 'Dinheiro', total: 20.5 }), O('3', t, { status: 'pronto', pag: 'Pix', pago: true, total: 10 })];
  const s = summarize(list, t);
  assert.equal(s.payValue.Pix, 40); assert.equal(s.payValue.Dinheiro, 20.5);
  assert.equal(s.toConfirm, 1); assert.equal(s.toConfirmValue, 30);
  assert.equal(s.fees, 8.97);
});

import { cmv, cleanCosts, parseCost, level, monthRange, costKey } from '../assets/js/lib/cmv.js';

test('CMV: custo dos itens vendidos, sem taxa de entrega e sem cancelados', () => {
  const costs = { 'parm|M': 9, 'cola|Única': 2.5 };
  const orders = [
    { status: 'concluido', taxa: 5, total: 64, itens: [{ id: 'parm', n: 'Parmegiana', s: 'M', q: 2, p: 26 }, { id: 'cola', n: 'Coca', s: 'Única', q: 1, p: 7 }] },
    { status: 'cancelado', taxa: 0, total: 26, itens: [{ id: 'parm', n: 'Parmegiana', s: 'M', q: 1, p: 26 }] },
  ];
  const r = cmv(orders, costs);
  assert.equal(r.venda, 59);
  assert.equal(r.custo, 20.5);
  assert.equal(r.lucro, 38.5);
  assert.equal(r.pct, 34.7);
  assert.equal(r.semCusto.q, 0);
  assert.equal(r.pratos[0].n, 'Parmegiana M');
  assert.equal(r.pratos[0].lucro, 34);
  assert.equal(r.pratos[1].n, 'Coca');
});

test('CMV: item sem custo fica fora do % e é avisado', () => {
  const r = cmv([{ status: 'novo', itens: [{ id: 'parm', n: 'Parmegiana', s: 'M', q: 1, p: 26 }, { id: 'bife', n: 'Bife', s: 'P', q: 2, p: 20 }] }], { 'parm|M': 13 });
  assert.equal(r.pct, 50);
  assert.deepEqual(r.semCusto, { q: 2, venda: 40 });
  assert.equal(r.pratos.at(-1).lucro, null);
  assert.equal(cmv([], {}).pct, null);
});

test('CMV: custos digitados são lidos e limpos pelo catálogo', () => {
  assert.equal(parseCost('9,50'), 9.5);
  assert.equal(parseCost('R$ 12.3'), 12.3);
  assert.equal(parseCost(''), null);
  assert.equal(parseCost('abc'), null);
  const p = catalog.pratos[0], k = costKey(p.id, p.tamanhos[0].id);
  assert.deepEqual(cleanCosts(catalog, { [k]: '7,25', 'naoexiste|M': '3', [costKey(p.id, 'XX')]: '1' }), { [k]: 7.25 });
});

test('CMV: nível frente à meta e período do mês', () => {
  assert.equal(level(30, 35), 'ok');
  assert.equal(level(38, 35), 'warn');
  assert.equal(level(41, 35), 'bad');
  assert.equal(level(null, 35), '');
  const now = new Date(2026, 11, 10, 15);
  assert.deepEqual(monthRange(now, now), { from: new Date(2026, 11, 1).getTime(), to: new Date(2026, 11, 11).getTime() });
  assert.deepEqual(monthRange(new Date(2026, 10, 5), now), { from: new Date(2026, 10, 1).getTime(), to: new Date(2026, 11, 1).getTime() });
});

import { unitPrice, recipeCost, analyze, overview, fichaCosts, leftGreen, cleanFicha, parseNum } from '../assets/js/lib/ficha.js';

const ING = { arroz: { n: 'Arroz', u: 'kg', qtd: 5, preco: 28 }, frango: { n: 'Frango', u: 'kg', qtd: 1, preco: 20 }, emb: { n: 'Embalagem', u: 'un', qtd: 100, preco: 50 }, oleo: { n: 'Óleo', u: 'L', qtd: 0.9, preco: 9 } };

test('ficha: preço por grama/ml/unidade e custo da receita', () => {
  assert.equal(unitPrice(ING.arroz), 0.0056);
  assert.equal(unitPrice(ING.emb), 0.5);
  assert.equal(unitPrice({ n: 'x', u: 'kg', qtd: 0, preco: 5 }), null);
  const r = recipeCost([{ i: 'arroz', q: 150 }, { i: 'frango', q: 200 }, { i: 'emb', q: 1 }, { i: 'oleo', q: 10 }, { i: 'sumiu', q: 50 }, { i: 'arroz', q: 0 }], ING);
  assert.equal(r.custo, 5.44); // 0,84 + 4,00 + 0,50 + 0,10
  assert.equal(r.itens.length, 4);
  assert.equal(r.faltando.length, 2);
});

test('ficha: cores — vermelho prejuízo, amarelo acima da meta, verde dentro da meta', () => {
  const fx = { mes: 3000, marmitas: 1000, taxa: 0 }; // R$ 3 de fixo por marmita
  const verde = analyze(30, 8.4, fx);
  assert.equal(verde.pct, 28);
  assert.equal(verde.cor, 'green');
  assert.equal(verde.lucro, 18.6);
  const amarelo = analyze(20, 8.4, fx);
  assert.equal(amarelo.cor, 'yellow');
  const vermelho = analyze(10, 8.4, fx);
  assert.equal(vermelho.cor, 'red');
  assert.equal(vermelho.lucro, -1.4);
  assert.match(vermelho.msg, /PERDE R\$ 1,40/);
  assert.equal(analyze(40, 8, {}).cor, 'green'); // 20%: com folga
  assert.match(analyze(40, 8, {}).msg, /folga/);
  assert.equal(analyze(30, 10, {}).cor, 'green'); // 33,3%: dentro da meta padrão de 35%
  assert.match(analyze(30, 10, {}).msg, /até 35%/);
  assert.equal(analyze(30, 10, {}, 30).cor, 'yellow'); // dono mais exigente: meta 30%
  assert.equal(analyze(30, 10, {}, 30).meta, 30);
});

test('ficha: zero a zero e preço sugerido consideram fixos e taxa', () => {
  const a = analyze(25, 6, { mes: 4000, marmitas: 1000, taxa: 5 });
  assert.equal(a.fixo, 4);
  assert.equal(a.taxa, 1.25);
  assert.equal(a.zero, 10.53); // (6 + 4) / 0,95
  assert.equal(a.sugMin, 17.14); // 6 / 0,35: mínimo para ficar no verde
  assert.equal(a.sugMax, 20); // 6 / 0,30: meta − 5 pontos de folga para perdas
  assert.equal(a.alvo, 30);
  const caro = analyze(10, 6, { mes: 20000, marmitas: 1000 }); // fixo R$ 20: sugestão nunca abaixo do zero a zero
  assert.equal(caro.sugMin, 26);
});

test('ficha: visão geral, custos para o CMV e alerta de quem saiu do verde', () => {
  const p = catalog.pratos.find((x) => x.tamanhos.length > 1), t = p.tamanhos[0], k = p.id + '|' + t.id;
  const ficha = { ing: { a: { n: 'A', u: 'un', qtd: 1, preco: t.preco * 0.28 } }, rec: { [k]: [{ i: 'a', q: 1 }] }, fixos: {} };
  const ov = overview(catalog, ficha);
  assert.equal(ov.find((r) => r.k === k).cor, 'green');
  assert.ok(ov.filter((r) => r.sem).length > 10);
  assert.deepEqual(Object.keys(fichaCosts(catalog, ficha)), [k]);
  const subiu = { ...ficha, ing: { a: { ...ficha.ing.a, preco: t.preco * 0.5 } } };
  assert.equal(leftGreen(catalog, ficha, subiu).length, 1);
  assert.equal(leftGreen(catalog, ficha, ficha).length, 0);
});

test('ficha: limpeza antes de salvar e leitura de números brasileiros', () => {
  assert.equal(parseNum('1.250,50'), 1250.5);
  assert.equal(parseNum('15000'), 15000);
  assert.equal(parseNum('3,5'), 3.5);
  assert.equal(parseNum(''), null);
  const p = catalog.pratos[0], k = p.id + '|' + p.tamanhos[0].id;
  const c = cleanFicha(catalog, {
    ing: { ok: { n: ' Arroz ', u: 'kg', qtd: '5', preco: '28,00' }, semnome: { n: '', u: 'kg', qtd: 1, preco: 1 }, 'ID RUIM': { n: 'x', u: 'kg', qtd: 1, preco: 1 }, unid: { n: 'Y', u: 'lata', qtd: 1, preco: 1 } },
    rec: { [k]: [{ i: 'ok', q: '150' }, { i: 'semnome', q: 10 }], 'naoexiste|M': [{ i: 'ok', q: 1 }] },
    fixos: { mes: '6.500,00', marmitas: '1500', taxa: '3,5', extra: 1 },
  });
  assert.deepEqual(c.ing, { ok: { n: 'Arroz', u: 'kg', qtd: 5, preco: 28 } });
  assert.deepEqual(c.rec, { [k]: [{ i: 'ok', q: 150 }] });
  assert.deepEqual(c.fixos, { mes: 6500, marmitas: 1500, taxa: 3.5 });
});

import { EXEMPLO, loadExample } from '../assets/js/painel/exemplo.js';

test('exemplo de demonstração: 1 vermelho, 2 amarelos, resto verde, e pedidos válidos', async () => {
  const saved = {}, orders = [];
  const store = { setFicha: async (v) => Object.assign(saved, v), createOrder: async (o) => orders.push(o) };
  const n = await loadExample(store, catalog, new Date(2026, 11, 3, 15, 0));
  const ov = overview(catalog, saved).filter((r) => !r.sem);
  assert.equal(ov.length, Object.keys(EXEMPLO.rec).length);
  assert.deepEqual(ov.filter((r) => r.cor === 'red').map((r) => r.k), ['pdia|Única']);
  assert.equal(ov.filter((r) => r.cor === 'yellow').length, 2);
  assert.equal(ov.filter((r) => r.cor === 'green').length, ov.length - 3);
  assert.equal(Object.keys(saved.ing).length, Object.keys(EXEMPLO.ing).length);
  assert.equal(orders.length, n);
  assert.equal(n, 8 + 2 * 4);
  assert.ok(orders.every((o) => o.status === 'concluido' && o.itens.length && o.t < new Date(2026, 11, 4).getTime()));
});

import { byDay, topClients, clientKey, searchOrders } from '../assets/js/lib/report.js';

const R = (d, h, o) => ({ status: 'concluido', total: 30, tel: '', nome: 'Cliente', itens: [{ n: 'Parmegiana', q: 1 }], t: new Date(2026, 11, d, h).getTime(), ...o });

test('relatório: vendas por dia com dias vazios, total, ticket e dia mais forte', () => {
  const orders = [R(1, 12), R(1, 19, { total: 50 }), R(3, 12, { total: 40 }), R(3, 13, { status: 'cancelado', total: 999 })];
  const r = byDay(orders, new Date(2026, 11, 1).getTime(), new Date(2026, 11, 4).getTime());
  assert.deepEqual(r.days.map((d) => [d.day, d.pedidos, d.vendido]), [['2026-12-01', 2, 80], ['2026-12-02', 0, 0], ['2026-12-03', 1, 40]]);
  assert.equal(r.pedidos, 3);
  assert.equal(r.vendido, 120);
  assert.equal(r.ticket, 40);
  assert.equal(r.best.day, '2026-12-01');
  assert.equal(byDay([], 0, 1).best, null);
});

test('relatório: clientes que mais pedem, juntando pelo telefone', () => {
  assert.equal(clientKey({ tel: '(15) 99999-1234' }), clientKey({ tel: '5515999991234' }));
  assert.equal(clientKey({ nome: '  Ana  Paula ' }), 'nome:ana paula');
  const orders = [R(1, 12, { nome: 'Ana', tel: '15999991234' }), R(2, 12, { nome: 'Ana Paula', tel: '(15) 99999-1234', total: 40 }), R(2, 13, { nome: 'Zé' }), R(3, 12, { nome: 'Ana', tel: '15999991234', status: 'cancelado' })];
  const top = topClients(orders);
  assert.equal(top[0].pedidos, 2);
  assert.equal(top[0].gasto, 70);
  assert.equal(top[0].nome, 'Ana Paula', 'nome do pedido mais recente');
  assert.equal(top.length, 2);
});

test('relatório: busca por nome (sem acento), telefone, endereço ou prato', () => {
  const orders = [R(1, 12, { nome: 'João Silva', tel: '15999990001', end: 'Rua das Flores, 10' }), R(2, 12, { nome: 'Maria', itens: [{ n: 'Feijoada', q: 1 }] })];
  assert.equal(searchOrders(orders, 'joao')[0].nome, 'João Silva');
  assert.equal(searchOrders(orders, '0001')[0].nome, 'João Silva');
  assert.equal(searchOrders(orders, 'flores')[0].nome, 'João Silva');
  assert.equal(searchOrders(orders, 'feijoada')[0].nome, 'Maria');
  assert.equal(searchOrders(orders, '').length, 2);
  assert.equal(searchOrders(orders, '')[0].nome, 'Maria', 'mais recente primeiro');
  assert.equal(searchOrders(orders, 'xyz').length, 0);
});
