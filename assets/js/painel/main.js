import { CONFIG } from '../config.js';
import { createStore } from '../data/store.js';
import { $, h, debounce, fill, icon } from '../lib/dom.js';
import { byDay, topClients, searchOrders } from '../lib/report.js';

const I = (n) => icon(n, '../');
import { brl } from '../lib/money.js';
import { dayKey, startOfDay, endOfDay, fromKey, WEEKDAYS } from '../lib/dates.js';
import { resolveMenu } from '../lib/menuState.js';
import { DEFAULT_OPS, queueSize, estimate } from '../lib/eta.js';
import { summarize, leadsCsv } from '../lib/stats.js';
import { cmv, cleanCosts, parseCost, costKey, level, monthRange, DEFAULT_META } from '../lib/cmv.js';
import { transition, next, prev, COL_LABEL } from '../lib/status.js';
import { numbering, queue, waitingBefore, motoSummary, byArrival } from '../lib/orders.js';
import { ticket, receipt, COLS } from './kds.js';
import { renderMenuAdmin } from './menuAdmin.js';
import { renderFicha } from './ficha.js';
import { fichaCosts } from '../lib/ficha.js';

const app = $('#app');
const S = {
  store: null, catalog: null, user: null, tab: 'pedidos', col: 'novo', showCancelled: false,
  day: new Date(), orders: [], menuDoc: null, planDoc: null, ops: null, planDay: Math.max(1, new Date().getDay()), planDraft: null,
  fresh: new Set(), knownNew: null, hintOpen: {}, mcat: {}, mf: 'hoje', moreOpen: null, kitchen: false, rep: null, repDays: 7, repQ: '', followToday: true, live: { state: 'connecting', at: Date.now() }, retry: 0,
  wake: localStorage.getItem('dm:wake') !== '0', costs: null, cmvMes: null, custoOpen: new Set(), ficha: null, ftab: 'geral', fsel: null, fdraft: null, ingDraft: null, unsub: [], mq: '', loginErr: '', sync: '', team: null, alarm: localStorage.getItem('dm:alarm') !== '0',
  motos() { return (this.team && Array.isArray(this.team.motos) && this.team.motos.length ? this.team.motos : ['Entregador 1', 'Entregador 2']); },
  menu() { return resolveMenu(this.catalog, this.menuDoc, this.planDoc, new Date()); },
};

const toast = (m) => { const t = $('#toast'); t.textContent = m; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), 3000); };
const isToday = () => dayKey(S.day) === dayKey(new Date());

/* ---------- alerta de pedido novo ---------- */
/*
 * Os navegadores só liberam som depois que a pessoa toca na tela. Se o painel abre já logado (atalho na tela
 * inicial, aba recarregada), ninguém tocou: o aviso de pedido novo ficaria MUDO sem ninguém perceber.
 * Por isso usamos um só "alto-falante" (AudioContext), mostramos uma faixa enquanto ele estiver bloqueado
 * e o liberamos no primeiro toque em qualquer lugar da tela.
 */
let actx = null;
const audio = () => { try { actx = actx || new (window.AudioContext || window.webkitAudioContext)(); } catch { actx = null; } return actx; };
const soundBlocked = () => { const a = audio(); return !!a && a.state !== 'running'; };
function unlockAudio() {
  const a = audio();
  if (a && a.state !== 'running') a.resume().then(() => draw()).catch(() => {});
}
['pointerdown', 'keydown', 'touchstart'].forEach((ev) => addEventListener(ev, unlockAudio, { capture: true, passive: true }));
function beep() {
  try {
    navigator.vibrate && navigator.vibrate([200, 100, 200]);
    const a = audio();
    if (!a) return;
    if (a.state !== 'running') a.resume().catch(() => {});
    [880, 1175].forEach((f, i) => { const o = a.createOscillator(), g = a.createGain(); o.frequency.value = f; g.gain.value = 0.12; o.connect(g); g.connect(a.destination); o.start(a.currentTime + i * 0.18); o.stop(a.currentTime + i * 0.18 + 0.15); });
  } catch { /* sem áudio */ }
}
const soundBar = () => (S.user && soundBlocked() ? h('button', { class: 'snd-bar', type: 'button', onclick: () => { unlockAudio(); setTimeout(beep, 150); toast('Som ativado. Os pedidos novos vão tocar.'); } },
  I('mute'), h('span', {}, h('b', {}, 'Som dos pedidos desligado pelo navegador.'), ' Toque aqui para ativar.')) : null);

/* Dicas: aparecem abertas nas primeiras vezes; depois ficam recolhidas numa linha. */
const seen = (() => { const r = {}; try { for (const k of ['pedidos', 'entregas', 'cardapio']) { const n = Number(localStorage.getItem('dm:dica:' + k)) || 0; r[k] = n; localStorage.setItem('dm:dica:' + k, String(n + 1)); } } catch { /* sem armazenamento */ } return r; })();
const FIRST = 5;
function hint(key, title, ...body) {
  if (!(key in S.hintOpen)) S.hintOpen[key] = (seen[key] || 0) < FIRST;
  return h('details', { class: 'hint', open: S.hintOpen[key], ontoggle: (e) => { S.hintOpen[key] = e.target.open; } }, h('summary', {}, I('bulb'), ' ', title), h('p', {}, ...body));
}

/* Lembrete: repete o aviso enquanto houver pedido novo parado (cozinha barulhenta). */
setInterval(() => { if (S.user && S.alarm && isToday() && S.orders.some((o) => o.status === 'novo')) beep(); }, 45000);

/* ---------- gravações (com tratamento de erro visível) ---------- */
async function guard(p, ok) {
  try { await p; ok && toast(ok); S.sync = 'Salvo ' + new Date().toLocaleTimeString('pt-BR'); }
  catch (e) {
    const denied = e && (e.code === 'permission-denied' || /permission/i.test(e.message || ''));
    toast(denied ? 'Sem permissão para salvar. Confira o UID do dono nas regras do Firestore.' : 'Não consegui salvar. Verifique a internet e tente de novo.');
  }
}
const saveMenu = (doc, msg) => guard(S.store.setMenu(doc), msg || 'Salvo. Os clientes já veem.');
const savePlan = (d, ids) => {
  const dias = { ...((S.planDoc && S.planDoc.dias) || {}) };
  dias[d] = ids;
  return guard(S.store.setPlan({ dias, t: Date.now() }), `Plano de ${WEEKDAYS[d]} salvo.`);
};
const saveOps = (patch) => guard(S.store.setOps({ ...DEFAULT_OPS, ...(S.ops || {}), ...patch, t: Date.now() }), 'Ajustes salvos.');
const move = (o, to, extra = {}) => guard(S.store.updateOrder(o.id, { ...transition(o, to), ...extra }));
const saveTeam = (motos) => guard(S.store.setTeam({ motos, t: Date.now() }), 'Entregadores salvos.');
const saveCosts = (custos, meta) => guard(S.store.setCosts({ custos: cleanCosts(S.catalog, custos), meta, t: Date.now() }), 'Custos salvos. O CMV já usa os novos valores.');
const fichaMap = () => (S.ficha ? fichaCosts(S.catalog, S.ficha) : {});
/** Custo de cada prato para o CMV: a ficha técnica vale mais que o custo digitado à mão. */
const costMap = () => ({ ...((S.costs && S.costs.custos) || {}), ...fichaMap() });
const meta = () => (S.costs && Number(S.costs.meta)) || DEFAULT_META;

/* ---------- diálogo simples (escolher entregador) ---------- */
function askMoto(o) {
  const dlg = $('#dlg'), box = $('#dlg-in');
  const sum = new Map(motoSummary(S.orders, S.motos()).map((m) => [m.name, m]));
  return new Promise((ok) => {
    let chosen = null;
    const done = (v) => { chosen = v; dlg.close(); };
    fill(box, h('h3', {}, I('moto'), ' Quem vai levar?'), h('p', {}, `Pedido Nº ${numbering(S.orders).get(o.id)} · ${o.nome} · ${o.end}`),
      h('div', { class: 'opts' }, ...S.motos().map((m) => h('button', { class: 'btn g', type: 'button', onclick: () => done(m) }, m, h('small', {}, `${(sum.get(m) || { rua: [] }).rua.length} na rua`))),
        h('button', { class: 'btn out', type: 'button', onclick: () => done(null) }, 'Cancelar')));
    dlg.addEventListener('close', () => ok(chosen), { once: true });
    dlg.showModal();
  });
}

/** Avança o pedido respeitando a fila e pedindo o entregador na saída. */
async function advance(o) {
  const to = next(o);
  if (!to) return;
  if (o.status === 'novo') {
    const before = waitingBefore(S.orders, o);
    if (before.length) {
      const n = numbering(S.orders), f = before[0];
      if (!window.confirm(`O pedido Nº ${n.get(f.id)} (${f.nome}) chegou ANTES e ainda não foi começado.\n\nComeçar o Nº ${n.get(o.id)} (${o.nome}) mesmo assim?`)) return;
    }
  }
  if (to === 'saiu') {
    const moto = await askMoto(o);
    if (!moto) return;
    return move(o, 'saiu', { moto });
  }
  return move(o, to);
}
const back = (o) => move(o, o.status === 'cancelado' ? 'novo' : prev(o), o.status === 'saiu' ? { moto: '' } : {});
const markPaid = (o) => guard(S.store.updateOrder(o.id, { pago: true }), 'Pagamento confirmado.');

/* ---------- publica a fila para o site calcular o prazo ---------- */
const publishQueue = debounce(() => {
  if (!isToday() || !S.user) return;
  const fila = queueSize(S.orders);
  if (!S.ops || S.ops.fila !== fila) S.store.setOps({ ...DEFAULT_OPS, ...(S.ops || {}), fila, t: Date.now() }).catch(() => {});
}, 1500);

/* ---------- assinaturas ---------- */
/**
 * Escuta os pedidos do dia em tempo real.
 * keepKnown = reconexão do MESMO dia: guarda quem já era conhecido, para tocar o aviso
 * dos pedidos que chegaram enquanto a conexão estava fora.
 */
function subscribeOrders(keepKnown = false) {
  S.unsubOrders && S.unsubOrders();
  clearTimeout(S.retryT);
  if (!keepKnown) S.knownNew = null;
  S.live = { state: 'connecting', at: Date.now() };
  S.unsubOrders = S.store.onOrders(startOfDay(S.day), endOfDay(S.day), (list, meta = {}) => {
    S.permErr = false; S.retry = 0;
    S.live = { state: meta.fromCache ? 'connecting' : 'live', at: Date.now() };
    S.orders = list;
    const novos = new Set(list.filter((o) => o.status === 'novo').map((o) => o.id));
    if (S.knownNew && isToday()) {
      const fresh = [...novos].filter((id) => !S.knownNew.has(id));
      if (fresh.length) { fresh.forEach((id) => S.fresh.add(id)); beep(); }
    }
    S.knownNew = novos;
    document.title = (novos.size && isToday() ? `(${novos.size}) ` : '') + 'Cozinha · Divina Marmita';
    publishQueue(); draw();
    if (S.fresh.size) setTimeout(() => S.fresh.clear(), 4000);
  }, (e) => {
    const denied = e && (e.code === 'permission-denied' || /permission/i.test(e.message || ''));
    if (denied) { S.orders = []; S.permErr = true; S.live = { state: 'off', at: Date.now() }; draw(); return; }
    // Internet caiu ou o servidor recusou por instantes: tenta de novo sozinho (3 s, 6 s, 12 s… até 1 min).
    S.live = { state: 'off', at: Date.now() };
    S.retryT = setTimeout(() => subscribeOrders(true), Math.min(60000, 3000 * 2 ** S.retry++));
    draw();
  });
}

/**
 * Vigia: roda a cada 15 s.
 * - Virou o dia com o painel aberto: passa a escutar os pedidos de HOJE (antes ficava preso no dia anterior).
 * - Conexão presa há mais de 45 s sem confirmar com o servidor: reconecta.
 */
function healthCheck() {
  if (!S.user) return;
  if (S.followToday && !isToday()) { S.day = new Date(); S.fresh.clear(); S.cmvMes = null; subscribeOrders(); draw(); return; }
  if (S.live.state === 'connecting' && Date.now() - S.live.at > 45000 && navigator.onLine !== false) subscribeOrders(true);
}
setInterval(healthCheck, 15000);

/* Celular/tablet: a tela apaga e o navegador congela a página. Ao voltar, reconecta tudo na hora. */
let hiddenAt = 0;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { hiddenAt = Date.now(); return; }
  if (!S.user) return;
  keepAwake();
  if (Date.now() - hiddenAt > 20000) start(true); else healthCheck();
});
addEventListener('online', () => { if (S.user) start(true); });
addEventListener('offline', () => { if (S.user) { S.live = { state: 'off', at: Date.now() }; draw(); } });

/* Manter a tela ligada enquanto o painel está aberto (o navegador libera sozinho quando a aba some). */
let wakeLock = null;
async function keepAwake() {
  if (!S.user || !S.wake || document.hidden || !('wakeLock' in navigator) || (wakeLock && !wakeLock.released)) return;
  try { wakeLock = await navigator.wakeLock.request('screen'); } catch { /* aparelho não deixa: segue normal */ }
}
function releaseAwake() { if (wakeLock) { wakeLock.release().catch(() => {}); wakeLock = null; } }

function start(keepKnown = false) {
  S.unsub.forEach((f) => f()); S.unsub = [];
  S.unsub.push(S.store.onMenu((d) => { S.menuDoc = d; draw(); }), S.store.onPlan((d) => { S.planDoc = d; draw(); }), S.store.onOps((d) => { S.ops = d; draw(); }), S.store.onTeam((d) => { S.team = d; draw(); }, () => {}), S.store.onCosts((d) => { S.costs = d; S.cmvMes = null; draw(); }, () => {}), S.store.onFicha((d) => { S.ficha = d; S.cmvMes = null; draw(); }, () => {}));
  subscribeOrders(keepKnown);
}
const stop = () => { releaseAwake(); clearTimeout(S.retryT); S.unsub.forEach((f) => f()); S.unsub = []; S.unsubOrders && S.unsubOrders(); S.unsubOrders = null; S.orders = []; };

/* ---------- telas ---------- */
function loginView() {
  const demo = S.store.mode === 'demo';
  let busy = false;
  const form = h('form', { novalidate: true, class: 'f', onsubmit: async (e) => {
    e.preventDefault(); if (busy) return; busy = true;
    const email = $('#lg-e').value, pw = $('#lg-p').value, err = $('#lg-err');
    err.hidden = true;
    try { await S.store.auth.signIn(email, pw); } catch (x) {
      const bad = ['auth/invalid-credential', 'auth/wrong-password', 'auth/user-not-found', 'auth/invalid-email'].includes(x.code);
      err.textContent = x.code === 'auth/too-many-requests' ? 'Muitas tentativas. Aguarde alguns minutos.' : bad ? 'E-mail ou senha incorretos.' : 'Não foi possível entrar. Verifique a internet.';
      err.hidden = false;
    }
    busy = false;
  } },
    h('label', {}, 'E-mail', h('input', { id: 'lg-e', type: 'email', autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false', required: true })),
    h('label', {}, 'Senha', h('span', { class: 'pw' }, h('input', { id: 'lg-p', type: 'password', autocomplete: 'current-password', required: true }), h('button', { type: 'button', onclick: (e) => { const i = $('#lg-p'); const v = i.type === 'password'; i.type = v ? 'text' : 'password'; e.target.textContent = v ? 'Ocultar' : 'Mostrar'; } }, 'Mostrar'))),
    h('div', { class: 'warn', id: 'lg-err', role: 'alert', hidden: true }),
    h('button', { class: 'btn g', type: 'submit' }, 'Entrar'),
  );
  return h('div', { class: 'login' }, h('div', { class: 'login__box' },
    h('span', { class: 'lgic' }, I('lock')), h('h1', {}, 'Área do ', h('em', {}, 'restaurante')), h('p', { class: 'sub' }, 'Entre para ver os pedidos e escolher o cardápio do dia.'), form,
    demo ? h('p', { class: 'note demo' }, 'Modo demonstração (sem Firebase). Entre com ', h('code', {}, S.store.demoLogin.email), ' / ', h('code', {}, S.store.demoLogin.senha)) : null,
    h('p', { class: 'sync mt', }, h('a', { href: '../' }, '← Voltar ao site'))));
}

const kpi = (label, value, cls = '') => h('div', { class: 'kpi ' + cls }, h('small', {}, label), h('b', {}, value));

const ctxFor = (o, nums, novos, opts = {}) => ({
  n: nums.get(o.id), pos: novos.findIndex((x) => x.id === o.id) + 1, up: o.status === 'novo' && novos[0] && novos[0].id === o.id,
  fresh: S.fresh.has(o.id), onAdvance: advance, onBack: back, onPago: markPaid, onPrint: printOrder,
  moreOpen: S.moreOpen === o.id, onMore: (id, open) => { S.moreOpen = open ? id : (S.moreOpen === id ? null : S.moreOpen); },
  onCancel: (x) => window.confirm(`Cancelar o pedido Nº ${nums.get(x.id)} de ${x.nome}?`) && move(x, 'cancelado'), ...opts,
});

function pedidosView() {
  const sm = summarize(S.orders);
  const nums = numbering(S.orders), novos = queue(S.orders, 'novo');
  const visible = S.orders.filter((o) => S.showCancelled || o.status !== 'cancelado');
  const maxH = Math.max(1, ...sm.byHour);
  const topMax = sm.top[0] ? sm.top[0].q : 1;
  const emPreparo = S.orders.filter((o) => o.status === 'producao').length, cooks = (S.ops && S.ops.cozinheiros) || DEFAULT_OPS.cozinheiros;
  // Cancelados (quando "mostrar cancelados" está marcado) aparecem junto com os concluídos, com o botão Reabrir.
  const inCol = (o, st) => o.status === st || (st === 'concluido' && o.status === 'cancelado');
  const col = (st) => {
    const list = visible.filter((o) => inCol(o, st)).sort(st === 'concluido' ? (a, b) => byArrival(b, a) : byArrival);
    return h('section', { class: 'col', 'data-s': st, 'hidden-mobile': S.col === st ? null : '1' },
      h('h2', {}, COL_LABEL[st], h('span', {}, st === 'producao' ? `${list.length}/${cooks}` : String(list.length))),
      ...(list.length ? list.map((o) => ticket(o, ctxFor(o, nums, novos))) : [h('p', { class: 'empty' }, st === 'novo' ? 'Nenhum pedido novo. Quando chegar, toca um aviso.' : 'Nada por aqui.')]));
  };
  const bars = sm.byHour.slice(10, 23).map((n, i) => { const b = h('i', { class: n ? '' : 'z', title: `${i + 10}h: ${n}` }); b.style.setProperty('--h', Math.round((n / maxH) * 100)); return b; });
  const rua = S.orders.filter((o) => o.status === 'saiu').length;
  return h('div', {},
    S.kitchen ? null : hint('pedidos', 'Como funciona a fila', 'Os pedidos aparecem ', h('b', {}, 'na ordem em que chegaram'), '. Faça sempre o que está marcado ', h('b', {}, '▶ PRÓXIMO'), ': se você tentar começar outro antes, o painel pergunta. ', isToday() ? 'Deixe esta tela aberta durante o expediente.' : ''),
    S.permErr ? h('div', { class: 'warn' }, 'Sem permissão para ler os pedidos. Confira o UID do dono nas regras do Firebase (veja docs/SETUP-FIREBASE.md).') : null,
    S.kitchen ? null : h('div', { class: 'kpis' }, kpi('Pedidos', String(sm.count)), kpi('Vendido', brl(sm.revenue), 'hot'), kpi('Na fila', String(sm.queue), sm.queue ? 'hot' : '')),
    S.kitchen || !isToday() ? null : h('div', { class: 'kbar' }, h('button', { class: 'btn out sm', type: 'button', onclick: enterKitchen }, I('expand'), ' Modo cozinha'), h('small', {}, 'Tela cheia, letras grandes, só os pedidos. Ideal para tablet.')),
    sm.toConfirm ? h('div', { class: 'warn mt' }, I('hourglass'), ` ${sm.toConfirm} pedido(s) no Pix/link ainda sem conferir (${brl(sm.toConfirmValue)}). Toque em “Recebi” no pedido quando o pagamento cair.`) : null,
    h('div', { class: 'sub-tabs', role: 'group', 'aria-label': 'Etapa' }, ...COLS.map((st) => h('button', { type: 'button', 'aria-pressed': String(S.col === st), onclick: () => { S.col = st; draw(); } }, `${COL_LABEL[st]} (${visible.filter((o) => inCol(o, st)).length})`))),
    h('div', { class: 'cols' }, ...COLS.map(col)),
    S.kitchen ? null : h('details', { class: 'resumo', open: !!S.resumoOpen, ontoggle: (e) => { S.resumoOpen = e.target.open; } },
      h('summary', {}, I('chart'), ' Resumo e caixa do dia'),
      h('div', { class: 'bar-day mt' },
        h('label', {}, 'Ver outro dia:', h('input', { type: 'date', 'aria-label': 'Dia', value: dayKey(S.day), max: dayKey(new Date()), onchange: (e) => { if (e.target.value) { S.day = fromKey(e.target.value); S.followToday = isToday(); S.fresh.clear(); S.cmvMes = null; subscribeOrders(); } } })),
        !isToday() ? h('button', { class: 'btn out sm', type: 'button', onclick: () => { S.day = new Date(); S.followToday = true; S.cmvMes = null; subscribeOrders(); } }, 'Voltar para hoje') : null,
        h('span', { class: 'sp' }),
        h('label', {}, h('input', { type: 'checkbox', checked: S.showCancelled, onchange: (e) => { S.showCancelled = e.target.checked; draw(); } }), 'mostrar cancelados')),
      // Pedidos e Vendido já aparecem no topo da aba; aqui só os números que não estão lá.
      h('div', { class: 'kpis k4' }, kpi('Ticket médio', brl(sm.ticket)), kpi('Taxas de entrega', brl(sm.fees)), kpi('Atrasados', String(sm.late), sm.late ? 'bad' : ''), kpi('Preparo médio', sm.avgPrep == null ? '—' : sm.avgPrep + ' min')),
      h('div', { class: 'insights' },
        h('div', { class: 'card' }, h('h3', {}, 'Caixa por forma de pagamento'), h('div', { class: 'split' },
          ...(Object.keys(sm.payValue).length ? Object.entries(sm.payValue).map(([k, v]) => h('div', {}, h('span', {}, `${k} (${sm.pay[k]})`), h('b', {}, brl(v)))) : [h('p', { class: 'sync' }, 'Sem vendas ainda.')]),
          h('div', {}, h('span', {}, 'Entrega / Retirada'), h('b', {}, `${sm.delivery} / ${sm.pickup}`)), sm.cancelled ? h('div', {}, h('span', {}, 'Cancelados'), h('b', {}, String(sm.cancelled))) : null)),
        h('div', { class: 'card' }, h('h3', {}, 'Pedidos por hora'), h('div', { class: 'hours' }, ...bars), h('div', { class: 'hl' }, h('span', {}, '10h'), h('span', {}, '14h'), h('span', {}, '18h'), h('span', {}, '22h'))),
        h('div', { class: 'card' }, h('h3', {}, 'Mais pedidos'), sm.top.length ? h('ul', { class: 'top-l' }, ...sm.top.map((t) => { const li = h('li', {}, h('span', {}, t.n), h('span', { class: 'q' }, t.q + 'x')); li.style.setProperty('--w', Math.round((t.q / topMax) * 100)); return li; })) : h('p', { class: 'sync' }, 'Sem pedidos ainda.'))),
      cmvView(sm)),
    rua && !S.kitchen ? h('p', { class: 'sync mt' }, `${rua} pedido(s) na rua agora. Veja na aba Entregas.`) : null,
  );
}

/* ---------- CMV (custo da mercadoria vendida) ---------- */
const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const pctTxt = (p) => (p == null ? '—' : String(p).replace('.', ',') + '%');

function cmvKpis(r) {
  const lv = level(r.pct, meta());
  return h('div', { class: 'kpis' },
    kpi('CMV', brl(r.custo)),
    kpi(`CMV % (meta ${meta()}%)`, pctTxt(r.pct), lv === 'ok' ? 'good' : lv === 'warn' ? 'hot' : lv),
    kpi('Lucro bruto', brl(r.lucro), 'hot'));
}
function cmvNotes(r) {
  return [
    r.semCusto.q ? h('div', { class: 'warn mt' }, I('warn'), ` ${r.semCusto.q} item(ns) vendido(s) sem custo cadastrado (${brl(r.semCusto.venda)}) ficaram fora da conta. Monte a ficha na aba Custos.`) : null,
    level(r.pct, meta()) === 'bad' ? h('p', { class: 'note mt' }, 'CMV acima da meta: confira se algum custo subiu, se as porções estão maiores ou se vale ajustar o preço dos pratos com menor margem.') : null,
  ];
}
function rankList(pratos) {
  const com = pratos.filter((p) => p.lucro != null);
  if (!com.length) return h('p', { class: 'sync' }, 'Cadastre os custos para ver a margem de cada prato.');
  const max = Math.max(1, ...com.map((p) => p.lucro));
  return h('ul', { class: 'top-l rank' }, ...com.map((p) => {
    const li = h('li', { class: 'lv-' + level(p.pct, meta()) }, h('span', {}, `${p.n} · ${p.q}x`), h('span', { class: 'q' }, `${brl(p.lucro)} · CMV ${pctTxt(p.pct)}`));
    li.style.setProperty('--w', Math.max(0, Math.round((p.lucro / max) * 100)));
    return li;
  }));
}

/**
 * Lê os pedidos de um período UMA vez. Espera a resposta do servidor: a primeira resposta pode vir só do
 * que já estava na memória (ex.: só os pedidos de hoje) e deixaria o mês ou o relatório incompleto.
 */
function loadOnce(from, to, ok, fail) {
  let un = null, done = false;
  const end = (f) => { if (done) return; done = true; clearTimeout(timer); setTimeout(() => un && un(), 0); f(); };
  const timer = setTimeout(() => end(() => fail && fail()), 20000);
  un = S.store.onOrders(from, to, (list, meta = {}) => { if (!meta.fromCache) end(() => ok(list)); }, () => end(() => fail && fail()));
}

function loadMonth() {
  const { from, to } = monthRange(S.day);
  S.cmvMes = { loading: true };
  draw();
  loadOnce(from, to, (list) => {
    S.cmvMes = { ...cmv(list, costMap()), pedidos: list.filter((o) => o.status !== 'cancelado').length, label: `${MONTHS[S.day.getMonth()]} de ${S.day.getFullYear()}` };
    draw();
  }, () => { S.cmvMes = { err: true }; draw(); });
}

/* ---------- Relatórios: semana, clientes que mais pedem e histórico ---------- */
function loadReport(days = S.repDays) {
  S.repDays = days; S.rep = { loading: true, days };
  const to = endOfDay(new Date()), from = startOfDay(new Date(Date.now() - (days - 1) * 86400000));
  draw();
  loadOnce(from, to, (list) => { S.rep = { days, from, to, list }; draw(); }, () => { S.rep = { days, err: true }; draw(); });
}
const dLabel = (t) => new Date(t).toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' }).replace('.', '');

function relatoriosView() {
  const r = S.rep;
  const period = h('div', { class: 'seg3', role: 'group', 'aria-label': 'Período' }, ...[7, 30, 90].map((d) => h('button', { type: 'button', 'aria-pressed': String(S.repDays === d), onclick: () => loadReport(d) }, `${d} dias`)));
  const head = h('div', {}, hint('relatorios', 'O que tem aqui', 'Vendas por dia, os clientes que mais pedem e a busca de pedidos antigos. Os dados são lidos quando você abre esta aba ou troca o período.'), period);
  if (!r || r.loading) return h('div', {}, head, h('p', { class: 'sync mt' }, 'Carregando os pedidos do período…'));
  if (r.err) return h('div', {}, head, h('div', { class: 'warn mt' }, 'Não consegui carregar os pedidos. Verifique a internet e tente de novo.', h('button', { class: 'btn out sm mt', type: 'button', onclick: () => loadReport() }, 'Tentar de novo')));
  const d = byDay(r.list, r.from, r.to);
  // Até 30 dias: uma barra por dia. 90 dias: uma barra por semana, para caber na tela.
  let rows = d.days.map((x) => ({ label: dLabel(x.t), pedidos: x.pedidos, vendido: x.vendido }));
  if (r.days > 30) {
    const wk = [];
    for (let i = d.days.length; i > 0; i -= 7) { const ch = d.days.slice(Math.max(0, i - 7), i); wk.unshift({ label: `${dLabel(ch[0].t)} a ${dLabel(ch[ch.length - 1].t)}`, pedidos: ch.reduce((a, x) => a + x.pedidos, 0), vendido: ch.reduce((a, x) => a + x.vendido, 0) }); }
    rows = wk;
  }
  const max = Math.max(1, ...rows.map((x) => x.vendido));
  const clients = topClients(r.list);
  const results = h('div', { class: 'hist' });
  const fillHist = () => {
    const found = searchOrders(r.list, S.repQ);
    fill(results, found.length ? found.map(histRow) : h('p', { class: 'sync' }, 'Nenhum pedido encontrado no período.'));
  };
  queueMicrotask(fillHist);
  return h('div', { class: 'set rel' },
    head,
    h('div', { class: 'kpis k4 mt' }, kpi('Pedidos', String(d.pedidos)), kpi('Vendido', brl(d.vendido), 'hot'), kpi('Ticket médio', brl(d.ticket)), kpi('Dia mais forte', d.best ? dLabel(d.best.t) : '—')),
    h('div', { class: 'card' }, h('h3', {}, I('chart'), r.days > 30 ? ' Vendas por semana' : ' Vendas por dia'),
      h('ul', { class: 'dbars' }, ...rows.map((x) => { const li = h('li', {}, h('span', { class: 'dl' }, x.label), h('span', { class: 'dv' }, `${x.pedidos} ped. · `, h('b', {}, brl(x.vendido)))); li.style.setProperty('--w', Math.round((x.vendido / max) * 100)); return li; }))),
    h('div', { class: 'card' }, h('h3', {}, I('users'), ' Clientes que mais pedem'),
      h('p', { class: 'note' }, 'Juntamos os pedidos pelo telefone (ou pelo nome, quando não há telefone). Para mandar promoção, use só quem está na Lista VIP: lá o cliente autorizou.'),
      clients.length ? h('ol', { class: 'clients' }, ...clients.map((c) => h('li', {}, h('span', { class: 'cn' }, h('b', {}, c.nome), h('small', {}, `último pedido ${dLabel(c.ultimo)}`)),
        h('span', { class: 'cv' }, h('b', {}, `${c.pedidos}x`), h('small', {}, brl(c.gasto))),
        c.tel ? h('a', { class: 'btn out sm', href: `https://wa.me/55${c.tel.replace(/\D/g, '').replace(/^55/, '')}`, target: '_blank', rel: 'noopener', 'aria-label': 'WhatsApp de ' + c.nome }, I('chat')) : null))) : h('p', { class: 'sync' }, 'Sem pedidos no período.')),
    h('div', { class: 'card' }, h('h3', {}, I('history'), ' Histórico de pedidos'),
      h('label', { class: 'search2' }, I('search'), h('input', { id: 'rep-q', type: 'search', placeholder: 'Buscar por nome, telefone, endereço ou prato', value: S.repQ, 'aria-label': 'Buscar pedido', oninput: (e) => { S.repQ = e.target.value; fillHist(); } })),
      results),
  );
}
function histRow(o) {
  const when = new Date(o.t);
  return h('details', { class: 'hrow' + (o.status === 'cancelado' ? ' canc' : '') },
    h('summary', {}, h('span', { class: 'hd' }, when.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }), ' ', when.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })),
      h('span', { class: 'hn' }, h('b', {}, o.nome), h('small', {}, o.itens.map((i) => `${i.q}x ${i.n}`).join(', '))), h('span', { class: 'ht' }, brl(o.total))),
    h('div', { class: 'hbody' },
      h('p', {}, h('b', {}, COL_LABEL[o.status] || o.status), ' · ', o.tipo === 'e' ? 'Entrega' : 'Retirada', ' · ', o.pag, o.moto ? ` · ${o.moto}` : ''),
      o.tipo === 'e' ? h('p', {}, I('pin'), ' ', o.end) : null, o.tel ? h('p', {}, I('phone'), ' ', o.tel) : null, o.obs ? h('p', {}, I('note'), ' ', o.obs) : null,
      h('ul', {}, ...o.itens.map((i) => h('li', {}, `${i.q}x ${i.n} (${i.s}) · ${brl(i.p * i.q)}`))),
      h('button', { class: 'btn out sm', type: 'button', onclick: () => { $('#receipt').replaceChildren(...receipt(o, '—').filter(Boolean)); window.print(); } }, I('printer'), ' Imprimir')));
}

/* ---------- Modo cozinha: tela cheia, letras grandes, só os pedidos ---------- */
function enterKitchen() {
  S.kitchen = true; S.tab = 'pedidos';
  const el = document.documentElement;
  if (el.requestFullscreen) el.requestFullscreen().then(() => { S.kitchenFs = true; }).catch(() => {});
  keepAwake(); draw(); scrollTo(0, 0);
}
function exitKitchen() {
  S.kitchen = false; S.kitchenFs = false;
  if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => {});
  draw();
}
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && S.kitchenFs) exitKitchen(); });

function cmvView() {
  const r = cmv(S.orders, costMap()), m = S.cmvMes;
  const noCosts = !Object.keys(costMap()).length;
  return h('div', { class: 'card cmv' },
    h('h3', {}, I('money'), ' CMV · custo da mercadoria vendida'),
    noCosts
      ? h('div', {}, h('p', { class: 'note' }, 'Para calcular o CMV, cadastre quanto custa fazer cada prato.'), h('button', { class: 'btn g sm mt', type: 'button', onclick: () => { S.tab = 'custos'; draw(); scrollTo(0, 0); } }, I('calc'), ' Montar a ficha das marmitas'))
      : h('div', {},
        h('p', { class: 'note' }, isToday() ? 'Hoje' : 'Neste dia', ` · vendido em comida (sem taxa de entrega): ${brl(r.venda + r.semCusto.venda)}`),
        cmvKpis(r), ...cmvNotes(r),
        h('div', { class: 'mt' },
          !m ? h('button', { class: 'btn out sm', type: 'button', onclick: loadMonth }, I('calendar'), ` Ver o mês de ${MONTHS[S.day.getMonth()]}`)
          : m.loading ? h('p', { class: 'sync' }, 'Carregando o mês…')
          : m.err ? h('div', { class: 'warn' }, 'Não consegui carregar o mês. Verifique a internet e tente de novo.', h('button', { class: 'btn out sm mt', type: 'button', onclick: loadMonth }, 'Tentar de novo'))
          : h('div', { class: 'mes' },
            h('h3', {}, h('span', {}, I('calendar'), ` Mês de ${m.label}`), h('button', { class: 'btn out sm', type: 'button', onclick: loadMonth }, 'Atualizar')),
            h('p', { class: 'note' }, `${m.pedidos} pedido(s) até agora · vendido em comida: ${brl(m.venda + m.semCusto.venda)}`),
            cmvKpis(m), ...cmvNotes(m),
            h('h3', { class: 'mt' }, 'Lucro por prato no mês'),
            h('p', { class: 'note' }, 'Do que mais deu lucro para o que menos deu. Vermelho = CMV acima da meta.'),
            rankList(m.pratos)))));
}

function custosCard() {
  const c = (S.costs && S.costs.custos) || {}, fm = fichaMap(), cats = S.catalog.categorias;
  const fmt = (v) => (v == null ? '' : String(v.toFixed(2)).replace('.', ','));
  const filled = Object.keys(costMap()).length, total = S.catalog.pratos.reduce((a, p) => a + p.tamanhos.length, 0);
  return h('div', { class: 'card' }, h('h3', {}, I('money'), ' Custos dos pratos (CMV)'),
    h('p', { class: 'note' }, 'Quanto custa fazer cada prato (ingredientes + embalagem). Só você vê estes valores: o cliente nunca vê. O jeito mais fácil e certo é montar a ficha na aba ', h('b', {}, 'Custos'), ': o custo vem dos ingredientes e aparece aqui sozinho. Use os campos abaixo só para pratos sem ficha.'),
    h('div', { class: 'f mt' },
      h('label', {}, 'Meta de CMV (%)', h('input', { id: 'c-meta', type: 'number', inputmode: 'numeric', min: 1, max: 100, value: meta() }), h('small', {}, 'Vale para as cores da calculadora (aba Custos) e para o CMV do dia e do mês. Em marmitaria, 30% a 35% é o normal.')),
      h('p', { class: 'sync' }, `${filled} de ${total} preços com custo cadastrado.`),
      ...cats.map((cat) => {
        const pr = S.catalog.pratos.filter((p) => p.cat === cat.id);
        if (!pr.length) return null;
        return h('details', { class: 'custos', open: S.custoOpen.has(cat.id), ontoggle: (e) => { e.target.open ? S.custoOpen.add(cat.id) : S.custoOpen.delete(cat.id); } },
          h('summary', {}, `${cat.icone} ${cat.nome}`),
          ...pr.map((p) => h('div', { class: 'crow' }, h('b', {}, p.nome),
            h('div', { class: 'csz' }, ...p.tamanhos.map((t) => {
              const k = costKey(p.id, t.id);
              if (fm[k] != null) return h('label', {}, `${t.nome === 'Única' ? 'Custo' : t.nome} · vende ${brl(t.preco)}`, h('span', { class: 'fromficha' }, `${brl(fm[k])} · da ficha`));
              return h('label', {}, `${t.nome === 'Única' ? 'Custo' : t.nome} · vende ${brl(t.preco)}`,
                h('input', { class: 'custoin', 'data-k': k, type: 'text', inputmode: 'decimal', placeholder: 'R$ 0,00', value: fmt(c[k]), 'aria-label': `Custo de ${p.nome} ${t.nome}` }));
            })))));
      }),
      h('button', { class: 'btn g', type: 'button', onclick: () => {
        const raw = {};
        document.querySelectorAll('.custoin').forEach((i) => { if (parseCost(i.value) != null) raw[i.dataset.k] = i.value; });
        const m = Math.min(100, Math.max(1, Number($('#c-meta').value) || DEFAULT_META));
        document.activeElement && document.activeElement.blur();
        saveCosts(raw, m);
      } }, 'Salvar custos')));
}

function entregasView() {
  const nums = numbering(S.orders), novos = queue(S.orders, 'novo');
  const prontos = queue(S.orders, 'pronto').filter((o) => o.tipo === 'e');
  const retirar = queue(S.orders, 'pronto').filter((o) => o.tipo === 'r');
  const motos = motoSummary(S.orders, S.motos());
  const mini = (o, ...extra) => ticket(o, ctxFor(o, nums, novos, { onAdvance: (x) => advance(x) }));
  return h('div', {},
    hint('entregas', 'Como funciona esta aba', 'Aqui você vê ', h('b', {}, 'quem está levando o quê'), ' e quanto cada entregador tem para cobrar e para acertar no fim do dia.'),
    h('h2', { class: 'sec2' }, `Prontos esperando entregador (${prontos.length})`),
    prontos.length ? h('div', { class: 'rota' }, ...prontos.map((o) => h('div', {}, mini(o), h('div', { class: 'sendrow' }, ...S.motos().map((m) => h('button', { class: 'btn g sm', type: 'button', onclick: () => move(o, 'saiu', { moto: m }) }, I('moto'), ' Enviar com ' + m)))))) : h('p', { class: 'empty2' }, 'Nenhum pedido de entrega pronto no momento. Os mais antigos aparecem primeiro: leve sempre na ordem.'),
    retirar.length ? h('div', {}, h('h2', { class: 'sec2' }, `Prontos para retirar no balcão (${retirar.length})`), h('div', { class: 'rota' }, ...retirar.map((o) => mini(o)))) : null,
    h('h2', { class: 'sec2' }, 'Entregadores'),
    ...motos.map((m) => h('section', { class: 'moto' },
      h('h3', {}, h('span', {}, I('moto'), ' ' + m.name), h('span', {}, `${m.rua.length} na rua`)),
      h('div', { class: 'stats' },
        h('div', {}, h('small', {}, 'Cobrar na rua agora'), h('b', {}, brl(m.cobrarNaRua))),
        h('div', {}, h('small', {}, 'Entregas feitas hoje'), h('b', {}, String(m.entregues))),
        h('div', {}, h('small', {}, 'Taxas de entrega'), h('b', {}, brl(m.taxas))),
        h('div', {}, h('small', {}, 'Dinheiro a acertar'), h('b', {}, brl(m.acertoDinheiro)))),
      m.acertoMaquininha ? h('p', { class: 'sync' }, `Na maquininha hoje: ${brl(m.acertoMaquininha)}`) : null,
      m.rua.length ? h('div', { class: 'rota' }, ...m.rua.map((o) => mini(o))) : h('p', { class: 'empty2' }, 'Nenhuma entrega na rua com este entregador.'))),
  );
}

function printOrder(o) { $('#receipt').replaceChildren(...receipt(o, numbering(S.orders).get(o.id)).filter(Boolean)); window.print(); }

function menuView() {
  if (!('cardapio' in S.hintOpen)) S.hintOpen.cardapio = (seen.cardapio || 0) < FIRST;
  const root = h('div');
  renderMenuAdmin(root, S, { save: saveMenu, savePlan, toast });
  return root;
}
document.addEventListener('plan-redraw', () => draw());

function fichaView() {
  const root = h('div', { class: 'set fset' });
  renderFicha(root, S, { draw, toast, guard });
  return root;
}

function ajustesView() {
  const ops = { ...DEFAULT_OPS, ...(S.ops || {}) };
  const open = ops.aberto !== false;
  const num = (id, label, hint, min, max) => h('label', {}, label, h('input', { id, type: 'number', inputmode: 'numeric', min, max, value: ops[id.slice(2)] }), h('small', {}, hint));
  return h('div', { class: 'set' },
    h('div', { class: 'swrow' }, h('span', {}, h('b', {}, open ? 'Aceitando pedidos' : 'Pedidos pausados'), h('small', {}, 'Cozinha lotada? Pause. O site avisa o cliente.')),
      h('button', { class: 'sw', type: 'button', role: 'switch', 'aria-checked': String(open), 'aria-label': 'Aceitar pedidos', onclick: () => saveOps({ aberto: !open }) }, h('i'))),
    h('div', { class: 'card' }, h('h3', {}, I('clock'), ' Prazo que o cliente vê'),
      h('p', { class: 'note' }, 'O site mostra uma faixa de tempo (ex.: 35–50 min) que aumenta quando há muitos pedidos na fila. Ajuste os números à realidade da sua cozinha.'),
      h('div', { class: 'f mt' }, h('div', { class: 'grid' }, num('o-base', 'Preparo base (min)', 'Com a fila vazia', 5, 120), num('o-porPedido', 'Minutos por pedido na fila', 'Cada pedido na frente soma isso', 0, 30), num('o-cozinheiros', 'Pessoas cozinhando', 'Dividem a fila', 1, 10), num('o-deslocamento', 'Tempo de entrega (min)', 'Só para entrega', 0, 90))),
      h('p', { class: 'note mt' }, `Agora: ${queueSize(S.orders)} pedido(s) na fila. Entrega ${previewEta('e', ops)} · retirada ${previewEta('r', ops)}.`),
      h('button', { class: 'btn g mt', type: 'button', onclick: () => { const g = (k) => Math.max(0, Number($('#o-' + k).value) || 0); saveOps({ base: g('base') || 5, porPedido: g('porPedido'), cozinheiros: g('cozinheiros') || 1, deslocamento: g('deslocamento') }); } }, 'Salvar prazos')),
    h('div', { class: 'card' }, h('h3', {}, I('moto'), ' Entregadores'),
      h('p', { class: 'note' }, 'Os nomes aparecem na hora de escolher quem leva cada pedido. O cliente vê só o nome de quem está levando o pedido dele.'),
      h('div', { class: 'f mt' }, ...S.motos().map((m, i) => h('div', { class: 'mrow' }, h('input', { class: 'motoin', value: m, maxlength: 20, 'aria-label': 'Nome do entregador ' + (i + 1) }), h('button', { class: 'btn out sm', type: 'button', 'aria-label': 'Remover ' + m, onclick: () => { const l = S.motos().filter((_, j) => j !== i); l.length && saveTeam(l); } }, 'Remover'))),
        h('div', { class: 'pact' }, h('button', { class: 'btn out sm', type: 'button', onclick: () => saveTeam([...S.motos(), 'Entregador ' + (S.motos().length + 1)]) }, '+ Adicionar'),
          h('button', { class: 'btn g sm', type: 'button', onclick: () => { const l = [...document.querySelectorAll('.motoin')].map((i) => i.value.trim().slice(0, 20)).filter(Boolean); l.length && saveTeam([...new Set(l)]); } }, 'Salvar nomes')))),
    h('div', { class: 'swrow' }, h('span', {}, h('b', {}, S.alarm ? 'Repetir o aviso de pedido novo' : 'Aviso só uma vez'), h('small', {}, 'Toca de novo a cada 45 segundos enquanto houver pedido novo sem atender. Vale só para este aparelho.')),
      h('button', { class: 'sw', type: 'button', role: 'switch', 'aria-checked': String(S.alarm), 'aria-label': 'Repetir aviso', onclick: () => { S.alarm = !S.alarm; localStorage.setItem('dm:alarm', S.alarm ? '1' : '0'); draw(); } }, h('i'))),
    h('div', { class: 'swrow' }, h('span', {}, h('b', {}, 'Testar o som'), h('small', {}, soundBlocked() ? 'O navegador está bloqueando o som. Toque em Testar para liberar.' : 'Toque para ouvir o aviso de pedido novo neste aparelho.')),
      h('button', { class: 'btn out sm', type: 'button', onclick: () => { unlockAudio(); setTimeout(beep, 150); } }, I('sound'), ' Testar')),
    custosCard(),
    h('div', { class: 'swrow' }, h('span', {}, h('b', {}, S.wake ? 'Manter a tela ligada' : 'Tela pode apagar'), h('small', {}, 'Com a tela ligada, o painel fica sempre conectado e os pedidos aparecem na hora. Vale só para este aparelho.')),
      h('button', { class: 'sw', type: 'button', role: 'switch', 'aria-checked': String(S.wake), 'aria-label': 'Manter a tela ligada', onclick: () => { S.wake = !S.wake; localStorage.setItem('dm:wake', S.wake ? '1' : '0'); S.wake ? keepAwake() : releaseAwake(); draw(); } }, h('i'))),
    h('div', { class: 'card' }, h('h3', {}, I('gift'), ' Lista VIP'), h('p', { class: 'note' }, 'Baixe a planilha com os contatos de quem entrou na lista.'),
      h('button', { class: 'btn out mt', type: 'button', onclick: exportLeads }, I('download'), ' Baixar planilha')),
    h('div', { class: 'card' }, h('h3', {}, I('user'), ' Conta'), h('p', { class: 'note' }, 'Você entrou como ' + S.user.email), h('button', { class: 'btn out mt', type: 'button', onclick: () => S.store.auth.signOut() }, I('logout'), ' Sair')),
  );
}
const previewEta = (m, ops) => { const e = estimate(queueSize(S.orders), ops, m); return `${e.min}–${e.max} min`; };

function exportLeads() {
  let un; let done = false;
  un = S.store.onLeads((list) => {
    if (done) return; done = true; setTimeout(() => un && un(), 0);
    const url = URL.createObjectURL(new Blob([leadsCsv(list)], { type: 'text/csv;charset=utf-8' }));
    const a = h('a', { href: url, download: `lista-vip-${dayKey()}.csv` }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 2000);
    toast(`${list.length} contato(s) exportado(s).`);
  }, () => toast('Sem permissão para ler a lista VIP.'));
}

/* ---------- casca ---------- */
function liveBadge() {
  const st = !isToday() ? 'past' : S.live.state;
  const txt = { live: 'Ao vivo', connecting: 'Conectando…', off: 'Sem conexão · tentando de novo', past: 'Vendo outro dia' }[st];
  return h('button', { class: 'live live--' + st, type: 'button', title: 'Toque para reconectar agora', onclick: () => { if (!isToday()) { S.day = new Date(); S.followToday = true; S.cmvMes = null; } start(isToday()); toast('Reconectando…'); } }, h('i', { class: 'ld', 'aria-hidden': 'true' }), txt);
}

function draw() {
  if (!S.store) return;
  const ae = document.activeElement;
  if (S.user && (S.tab === 'ajustes' || S.tab === 'custos' || S.tab === 'relatorios') && ae && ae.tagName === 'INPUT' && ae.closest('.set')) return; // não apaga o que está sendo digitado
  if (!S.user) { app.replaceChildren(loginView()); return; }
  const novos = S.orders.filter((o) => o.status === 'novo').length;
  const tabs = [['pedidos', 'receipt', 'Pedidos'], ['entregas', 'moto', 'Entregas'], ['cardapio', 'utensils', 'Cardápio'], ['custos', 'calc', 'Custos'], ['relatorios', 'chart', 'Relatórios'], ['ajustes', 'gear', 'Ajustes']];
  if (S.kitchen) S.tab = 'pedidos';
  const view = S.tab === 'pedidos' ? pedidosView() : S.tab === 'entregas' ? entregasView() : S.tab === 'cardapio' ? menuView() : S.tab === 'custos' ? fichaView() : S.tab === 'relatorios' ? relatoriosView() : ajustesView();
  const scroll = scrollY;
  document.body.classList.toggle('kitchen', S.kitchen);
  fill(app,
    S.store.mode === 'demo' && !S.kitchen ? h('div', { class: 'demo-bar' }, 'MODO DEMONSTRAÇÃO · os dados ficam só neste navegador') : null,
    soundBar(),
    S.kitchen
      ? h('header', { class: 'top' }, h('div', { class: 'top__in' }, h('h1', {}, 'Cozinha'), liveBadge(), novos ? h('span', { class: 'knew' }, `${novos} novo${novos > 1 ? 's' : ''}`) : null,
        h('button', { class: 'btn sm kexit', type: 'button', onclick: exitKitchen }, 'Sair do modo cozinha')))
      : h('header', { class: 'top' }, h('div', { class: 'top__in' }, h('h1', {}, 'Divina Marmita'), liveBadge(),
        h('div', { class: 'tabs', role: 'tablist' }, ...tabs.map(([k, ic, l]) => h('button', { role: 'tab', 'aria-selected': String(S.tab === k), type: 'button', onclick: () => { S.tab = k; if (k === 'relatorios' && !S.rep) loadReport(); draw(); scrollTo(0, 0); } }, I(ic), h('span', {}, l), k === 'pedidos' && novos ? h('span', { class: 'dot' }, String(novos)) : null))),
        h('a', { class: 'sair', href: '../' }, 'Ver o site'))),
    h('main', { class: 'page' + (S.kitchen ? ' kitchen-page' : '') }, view));
  scrollTo(0, scroll);
}
setInterval(() => { if (S.user && (S.tab === 'pedidos' || S.tab === 'entregas')) draw(); }, 30000); // atualiza "há X min" e atrasos

async function boot() {
  try { S.catalog = await (await fetch('../data/menu.json', { cache: 'no-cache' })).json(); } catch { app.textContent = 'Não consegui carregar o cardápio.'; return; }
  S.store = await createStore(CONFIG);
  S.store.auth.onChange((u) => { const was = !!S.user; S.user = u; if (u && !was) { start(); keepAwake(); } if (!u && was) stop(); draw(); });
  draw();
}
boot();
