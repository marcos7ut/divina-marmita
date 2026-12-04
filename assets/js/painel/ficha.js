import { h, fill, icon } from '../lib/dom.js';

const I = (n) => icon(n, '../');
import { brl } from '../lib/money.js';
import { costKey, DEFAULT_META } from '../lib/cmv.js';
import { loadExample } from './exemplo.js';
import { parseNum as parseCost, UNITS, FOLGA, unitPrice, recipeCost, analyze, overview, fixoPorMarmita, cleanFicha, leftGreen, newId } from '../lib/ficha.js';

/**
 * Aba "Custos": ficha técnica de cada marmita.
 * Ingredientes (o que comprou e quanto pagou) → receita de cada prato → custo, CMV % e preço sugerido,
 * com cor: vermelho = prejuízo, amarelo = atenção (acima da meta), verde = dentro da meta de CMV do dono (padrão 35%).
 */
const pctTxt = (p) => (p == null ? '—' : String(p).replace('.', ',') + '%');
const dec = (v) => (v == null || v === '' ? '' : String(v).replace('.', ','));
const COR = { red: '🔴', yellow: '🟡', green: '🟢' };
/** Meta de CMV do dono (Ajustes → Custos dos pratos). Vale para as cores, a barra e o preço sugerido. */
export const metaOf = (S) => Math.min(90, Math.max(5, Number(S.costs && S.costs.meta) || DEFAULT_META));

export function renderFicha(root, S, { draw, toast, guard }) {
  const f = S.ficha || {}, ings = f.ing || {};
  const tabs = [['geral', [I('list'), ' Visão geral']], ['calc', [I('calc'), ' Calcular marmita']], ['ing', [I('leaf'), ' Ingredientes']], ['fixos', [I('home'), ' Custos fixos']]];
  const save = (raw, msg) => guard(S.store.setFicha({ ...cleanFicha(S.catalog, raw), t: Date.now() }), msg);
  const go = (t, extra = {}) => { Object.assign(S, { ftab: t }, extra); draw(); scrollTo(0, 0); };
  const meta = metaOf(S);
  const ctx = { S, f, ings, save, go, draw, toast, meta, demo: demoCard(S, toast, draw) };
  const view = S.ftab === 'calc' ? calcView(ctx) : S.ftab === 'ing' ? ingView(ctx) : S.ftab === 'fixos' ? fixosView(ctx) : geralView(ctx);
  fill(root,
    h('p', { class: 'hello' }, 'Aqui você descobre ', h('b', {}, 'quanto custa cada marmita'), ' e ', h('b', {}, 'por quanto precisa vender'), '. ',
      h('b', {}, '🔴 Vermelho'), ' = prejuízo · ', h('b', {}, '🟡 Amarelo'), ' = atenção · ', h('b', {}, '🟢 Verde'), ` = dentro da meta (CMV até ${meta}%). A meta muda em Ajustes.`),
    h('div', { class: 'ftabs', role: 'group', 'aria-label': 'Seção' }, ...tabs.map(([k, l]) => h('button', { type: 'button', 'aria-pressed': String(S.ftab === k), onclick: () => go(k) }, l))),
    view);
}

/* ---------- Visão geral: todos os pratos coloridos ---------- */
/** Só no modo demonstração: carrega um exemplo pronto para apresentar o painel. */
function demoCard(S, toast, draw) {
  if (S.store.mode !== 'demo') return null;
  return h('div', { class: 'card demo-ex' },
    h('h3', {}, I('sparkle'), ' Quer ver funcionando?'),
    h('p', { class: 'note' }, 'Carrega um exemplo pronto: ingredientes com preços de mercado, 8 marmitas montadas, custos fixos e pedidos de exemplo. Fica só neste navegador; nada vai para o site de verdade.'),
    h('button', { class: 'btn g mt', type: 'button', onclick: async (e) => {
      if (S.ficha && Object.keys(S.ficha.ing || {}).length && !window.confirm('Isso troca a ficha deste navegador pelo exemplo. Continuar?')) return;
      e.target.disabled = true;
      try { await loadExample(S.store, S.catalog); S.ingDraft = null; S.fdraft = null; S.ftab = 'geral'; toast('Exemplo carregado! Toque num prato para ver a conta.'); }
      catch { toast('Não consegui carregar o exemplo.'); }
      draw();
    } }, I('sparkle'), ' Carregar exemplo'));
}

function geralView({ S, f, ings, go, demo, meta }) {
  const rows = overview(S.catalog, f, meta);
  const order = { red: 0, yellow: 1, green: 2 };
  const com = rows.filter((r) => !r.sem).sort((a, b) => order[a.cor] - order[b.cor] || (b.pct || 0) - (a.pct || 0));
  const sem = rows.filter((r) => r.sem);
  const count = (c) => com.filter((r) => r.cor === c).length;
  if (!Object.keys(ings).length) return h('div', {}, demo, h('div', { class: 'card' }, h('h3', {}, 'Vamos começar'),
    h('ol', { class: 'steps' },
      h('li', {}, h('b', {}, 'Ingredientes: '), 'cadastre o que você compra e quanto pagou (ex.: arroz, 5 kg, R$ 28).'),
      h('li', {}, h('b', {}, 'Custos fixos: '), 'gás, aluguel, luz, salários… por mês.'),
      h('li', {}, h('b', {}, 'Calcular marmita: '), 'monte cada prato com as quantidades.')),
    h('button', { class: 'btn g mt', type: 'button', onclick: () => go('ing') }, I('leaf'), ' Cadastrar ingredientes')));
  return h('div', {},
    h('div', { class: 'kpis fsum' }, h('div', { class: 'kpi fx-red' }, h('small', {}, '🔴 Prejuízo'), h('b', {}, String(count('red')))),
      h('div', { class: 'kpi fx-yellow' }, h('small', {}, '🟡 Atenção'), h('b', {}, String(count('yellow')))),
      h('div', { class: 'kpi fx-green' }, h('small', {}, '🟢 Na meta'), h('b', {}, String(count('green'))))),
    !(f.fixos && f.fixos.mes > 0) ? h('div', { class: 'warn' }, I('warn'), ' Sem custos fixos cadastrados, o vermelho só considera os ingredientes. ', h('button', { class: 'btn out sm', type: 'button', onclick: () => go('fixos') }, 'Cadastrar custos fixos')) : null,
    com.length ? h('div', { class: 'flist' }, ...com.map((r) => h('button', { class: 'frow fx-' + r.cor, type: 'button', onclick: () => go('calc', { fsel: r.k, fdraft: null }) },
      h('span', { class: 'fn' }, h('b', {}, r.n), h('small', {}, `custa ${brl(r.custo)} · vende ${brl(r.preco)} · ${r.lucro < 0 ? 'perde ' + brl(-r.lucro) : 'sobra ' + brl(r.lucro)}`)),
      h('span', { class: 'fp' }, COR[r.cor] + ' ' + pctTxt(r.pct))))) : h('p', { class: 'note' }, 'Nenhuma marmita calculada ainda. Toque em um prato abaixo para montar a ficha.'),
    sem.length ? h('details', { class: 'custos mt' }, h('summary', {}, `⚪ Sem ficha (${sem.length})`),
      h('div', { class: 'flist' }, ...sem.map((r) => h('button', { class: 'frow', type: 'button', onclick: () => go('calc', { fsel: r.k, fdraft: null }) }, h('span', { class: 'fn' }, h('b', {}, r.n), h('small', {}, 'vende ' + brl(r.preco))), h('span', { class: 'fp' }, 'Montar →'))))) : null,
    demo);
}

/* ---------- Calcular marmita ---------- */
function sizes(S) { return S.catalog.pratos.flatMap((p) => p.tamanhos.map((t) => ({ k: costKey(p.id, t.id), p, t, n: p.nome + (t.nome === 'Única' ? '' : ' ' + t.nome) }))); }

function calcView({ S, f, ings, save, go, draw, toast, meta }) {
  const all = sizes(S);
  const sel = all.find((x) => x.k === S.fsel) || all[0];
  S.fsel = sel.k;
  if (!S.fdraft || S.fdraft.k !== sel.k) S.fdraft = { k: sel.k, rows: ((f.rec || {})[sel.k] || []).map((r) => ({ ...r })), preco: sel.t.preco };
  const d = S.fdraft;
  const ingList = Object.entries(ings).sort((a, b) => a[1].n.localeCompare(b[1].n));
  const picker = h('select', { 'aria-label': 'Prato', onchange: (e) => { S.fsel = e.target.value; S.fdraft = null; draw(); } },
    ...S.catalog.categorias.map((c) => {
      const items = all.filter((x) => x.p.cat === c.id);
      return items.length ? h('optgroup', { label: `${c.icone} ${c.nome}` }, ...items.map((x) => h('option', { value: x.k, selected: x.k === sel.k }, x.n))) : null;
    }));
  if (!ingList.length) return h('div', { class: 'card' }, h('label', { class: 'f' }, 'Prato', picker), h('p', { class: 'note mt' }, 'Primeiro cadastre os ingredientes que você compra.'), h('button', { class: 'btn g mt', type: 'button', onclick: () => go('ing') }, I('leaf'), ' Cadastrar ingredientes'));

  const res = h('div', { class: 'fresw' });
  const lineCost = (r) => { const ing = ings[r.i], up = ing && unitPrice(ing); return up != null && r.q > 0 ? brl(up * r.q) : '—'; };
  const refresh = () => {
    const rc = recipeCost(d.rows, ings);
    fill(res, resultBox(sel.n, analyze(Number(d.preco) || 0, rc.custo, f.fixos, meta), sel.t.preco, !!(f.fixos && f.fixos.mes > 0), rc.faltando.length));
    res.parentNode && res.parentNode.querySelectorAll('.fl-c').forEach((el, i) => { el.textContent = lineCost(d.rows[i]); });
  };
  const rows = d.rows.map((r, idx) => {
    const ing = ings[r.i];
    return h('div', { class: 'fline' },
      h('select', { 'aria-label': 'Ingrediente', onchange: (e) => { r.i = e.target.value; draw(); } },
        ...(ing ? [] : [h('option', { value: '', selected: true }, '(ingrediente apagado)')]),
        ...ingList.map(([id, x]) => h('option', { value: id, selected: id === r.i }, x.n))),
      h('span', { class: 'fq' }, h('input', { type: 'text', inputmode: 'decimal', value: dec(r.q || ''), placeholder: '0', 'aria-label': 'Quantidade', oninput: (e) => { r.q = parseCost(e.target.value) || 0; refresh(); } }), h('small', {}, ing ? UNITS[ing.u].base : '')),
      h('span', { class: 'fl-c' }, lineCost(r)),
      h('button', { class: 'btn out sm', type: 'button', 'aria-label': 'Tirar', onclick: () => { d.rows.splice(idx, 1); draw(); } }, '✕'));
  });
  const others = all.filter((x) => x.p.id === sel.p.id && x.k !== sel.k && (f.rec || {})[x.k]);
  const root = h('div', { class: 'card' },
    h('label', { class: 'f' }, 'Prato', picker),
    h('h3', { class: 'mt' }, 'O que vai na marmita'),
    h('p', { class: 'note' }, 'Quantidade em gramas (ou ml / unidades), pesando ', h('b', {}, 'cru'), ', do jeito que você compra.'),
    rows.length ? h('div', { class: 'flines' }, ...rows) : h('p', { class: 'sync' }, 'Nenhum ingrediente ainda.'),
    h('div', { class: 'pact mt' },
      h('button', { class: 'btn out sm', type: 'button', onclick: () => { d.rows.push({ i: ingList[0][0], q: 0 }); draw(); } }, '+ Adicionar ingrediente'),
      ...others.map((x) => h('button', { class: 'btn out sm', type: 'button', onclick: () => { d.rows = f.rec[x.k].map((r) => ({ ...r })); draw(); toast('Copiado. Ajuste as quantidades para este tamanho.'); } }, `Copiar do ${x.t.nome}`))),
    h('label', { class: 'f mt' }, 'Simular preço de venda (R$)', h('input', { type: 'text', inputmode: 'decimal', value: dec(d.preco), oninput: (e) => { d.preco = parseCost(e.target.value) || 0; refresh(); } }),
      h('small', {}, `Preço no cardápio hoje: ${brl(sel.t.preco)}. A simulação não muda o cardápio.`)),
    res,
    h('button', { class: 'btn g mt', type: 'button', onclick: () => save({ ...f, rec: { ...(f.rec || {}), [sel.k]: d.rows } }, 'Ficha salva. O CMV já usa este custo.') }, I('save'), ' Salvar ficha'),
    (f.rec || {})[sel.k] ? h('button', { class: 'btn out sm mt', type: 'button', onclick: () => { if (!window.confirm(`Apagar a ficha de ${sel.n}?`)) return; const rec = { ...f.rec }; delete rec[sel.k]; S.fdraft = null; save({ ...f, rec }, 'Ficha apagada.'); } }, 'Apagar ficha') : null);
  queueMicrotask(refresh);
  return root;
}

function resultBox(nome, a, precoCardapio, temFixos, faltando) {
  const pos = (p) => Math.min(100, Math.round((p / 60) * 1000) / 10); // a barra vai de 0% a 60% de CMV
  const mark = (p, cls) => { const m = h('span', { class: 'mk ' + cls }, h('small', {}, p + '%')); m.style.setProperty('--p', pos(p)); return m; };
  const bar = h('div', { class: 'fbar' }, h('i'), mark(a.alvo, 'alvo'), mark(a.meta, 'meta'));
  bar.style.setProperty('--w', pos(a.pct || 0));
  const line = (l, v, cls = '') => h('div', { class: cls }, h('span', {}, l), h('b', {}, v));
  return h('div', { class: 'fres fx-' + (a.cor || 'none') },
    h('h4', {}, nome),
    h('div', { class: 'fbig' }, h('b', {}, a.cor ? COR[a.cor] + ' ' + pctTxt(a.pct) : '—'), h('small', {}, 'CMV · quanto do preço vai em ingredientes')),
    bar,
    h('p', { class: 'fmsg' }, a.msg || 'Informe um preço.'),
    h('div', { class: 'split' },
      line('Ingredientes + embalagem', brl(a.custo)),
      a.fixo ? line('Parte dos custos fixos', brl(a.fixo)) : null,
      a.taxa ? line('Taxa da maquininha', brl(a.taxa)) : null,
      line('Custo total da marmita', brl(a.total), 'tot'),
      line('Você vende por', brl(a.preco)),
      line(a.lucro < 0 ? 'Prejuízo por marmita' : 'Sobra por marmita', brl(Math.abs(a.lucro)), 'tot')),
    h('div', { class: 'fsug' },
      h('p', {}, I('bulb'), ' Preço sugerido: ', h('b', {}, `${brl(a.sugMin)} a ${brl(a.sugMax)}`)),
      h('p', { class: 'sync' }, `O menor deixa a marmita no verde (CMV ${a.meta}%). O maior mira ${a.alvo}%, deixando folga de ${FOLGA} pontos para perdas e desperdício.`),
      h('p', {}, 'Zero a zero: ', h('b', {}, brl(a.zero)), ' (abaixo disso, prejuízo)'),
      a.preco > 0 && a.sugMin > a.preco * 1.4 ? h('p', { class: 'fdica' }, 'Difícil cobrar tudo isso? Então o caminho é ', h('b', {}, 'baixar o custo'), ': porção um pouco menor, um ingrediente mais barato ou tirar algum item que vai junto.') : null,
      a.preco !== precoCardapio ? h('p', { class: 'sync' }, `Simulando ${brl(a.preco)} (no cardápio: ${brl(precoCardapio)})`) : null),
    faltando ? h('p', { class: 'warn' }, I('warn'), ` ${faltando} linha(s) sem quantidade ou com ingrediente apagado não entraram na conta.`) : null,
    !temFixos ? h('p', { class: 'note' }, 'Dica: cadastre os custos fixos para o vermelho mostrar o prejuízo de verdade.') : null);
}

/* ---------- Ingredientes ---------- */
function ingView({ S, f, save, draw, toast }) {
  if (!S.ingDraft) S.ingDraft = Object.entries(f.ing || {}).sort((a, b) => a[1].n.localeCompare(b[1].n)).map(([id, x]) => ({ id, ...x }));
  const list = S.ingDraft;
  const used = (id) => Object.values(f.rec || {}).filter((rows) => rows.some((r) => r.i === id)).length;
  const per = (x) => { const up = unitPrice({ ...x, qtd: parseCost(x.qtd), preco: parseCost(x.preco) }); return up == null ? '—' : x.u === 'un' ? brl(up) + ' / un' : brl(up * 1000) + ' / ' + x.u; };
  const rows = list.map((x, idx) => {
    const perEl = h('small', { class: 'per' }, per(x));
    const upd = (k) => (e) => { x[k] = e.target.value; perEl.textContent = per(x); };
    return h('div', { class: 'iline' },
      h('input', { type: 'text', maxlength: 40, value: x.n || '', placeholder: 'Ex.: Arroz', 'aria-label': 'Nome', oninput: upd('n') }),
      h('div', { class: 'irow' },
        h('label', {}, 'Comprei', h('input', { type: 'text', inputmode: 'decimal', value: dec(x.qtd), placeholder: '5', oninput: upd('qtd') })),
        h('label', {}, 'Unidade', h('select', { onchange: (e) => { x.u = e.target.value; perEl.textContent = per(x); } }, ...Object.keys(UNITS).map((u) => h('option', { value: u, selected: u === x.u }, u === 'un' ? 'unidades' : u)))),
        h('label', {}, 'Paguei (R$)', h('input', { type: 'text', inputmode: 'decimal', value: dec(x.preco), placeholder: '28,00', oninput: upd('preco') }))),
      h('div', { class: 'ifoot' }, perEl,
        h('button', { class: 'btn out sm', type: 'button', onclick: () => { const n = used(x.id); if (n && !window.confirm(`${x.n} está em ${n} ficha(s). Apagar mesmo assim?`)) return; list.splice(idx, 1); draw(); } }, 'Apagar')));
  });
  return h('div', { class: 'card' },
    h('h3', {}, I('leaf'), ' Ingredientes'),
    h('p', { class: 'note' }, 'Coloque o que você compra e quanto pagou da última vez. Inclua a ', h('b', {}, 'embalagem'), ' (em unidades). Quando o preço do fornecedor mudar, atualize aqui: todas as marmitas se recalculam.'),
    h('div', { class: 'ilist mt' }, ...rows),
    h('div', { class: 'pact mt' },
      h('button', { class: 'btn out sm', type: 'button', onclick: () => { list.push({ id: newId(), n: '', u: 'kg', qtd: '', preco: '' }); draw(); } }, '+ Adicionar ingrediente'),
      h('button', { class: 'btn g sm', type: 'button', onclick: async () => {
        const ing = Object.fromEntries(list.map((x) => [x.id, { n: x.n, u: x.u, qtd: x.qtd, preco: x.preco }]));
        const next = cleanFicha(S.catalog, { ...f, ing });
        const dropped = list.length - Object.keys(next.ing).length;
        const out = leftGreen(S.catalog, f, next, metaOf(S));
        S.ingDraft = null;
        await save(next, 'Ingredientes salvos. As marmitas foram recalculadas.');
        if (dropped) toast(`${dropped} ingrediente(s) sem nome, quantidade ou preço não foram salvos.`);
        if (out.length) window.alert(`⚠️ Com os novos preços, ${out.length} marmita(s) saíram do verde:\n\n` + out.map((r) => `${COR[r.cor]} ${r.n}: CMV ${pctTxt(r.pct)}`).join('\n') + '\n\nVeja em Visão geral.');
      } }, I('save'), ' Salvar ingredientes')));
}

/* ---------- Custos fixos ---------- */
function fixosView({ f, save }) {
  const fx = f.fixos || {};
  const preview = h('p', { class: 'fpre' });
  const upd = () => {
    const v = { mes: parseCost(document.getElementById('fx-mes').value) || 0, marmitas: parseCost(document.getElementById('fx-mar').value) || 0 };
    const c = fixoPorMarmita(v);
    preview.textContent = c ? `Cada marmita precisa pagar ${brl(c)} de custos fixos.` : 'Preencha os dois primeiros campos para ver quanto cada marmita paga.';
  };
  const inp = (id, label, hint, val, mode = 'decimal') => h('label', {}, label, h('input', { id, type: 'text', inputmode: mode, value: dec(val || ''), oninput: upd }), h('small', {}, hint));
  const root = h('div', { class: 'card' },
    h('h3', {}, I('home'), ' Custos fixos do mês'),
    h('p', { class: 'note' }, 'São os gastos que existem mesmo sem vender nada. Cada marmita precisa pagar um pedacinho deles: é isso que mostra se você está ', h('b', {}, 'perdendo de verdade'), '.'),
    h('div', { class: 'f mt' },
      inp('fx-mes', 'Total de custos fixos por mês (R$)', 'Some: aluguel, gás, luz, água, internet, salários, contador, MEI…', fx.mes),
      inp('fx-mar', 'Marmitas vendidas por mês', 'Uma estimativa. Dica: em Pedidos → Resumo → Ver o mês.', fx.marmitas, 'numeric'),
      inp('fx-taxa', 'Taxa da maquininha / app (%)', 'Média do que você paga por venda. Ex.: 3,5', fx.taxa),
      preview,
      h('button', { class: 'btn g', type: 'button', onclick: () => save({ ...f, fixos: { mes: document.getElementById('fx-mes').value, marmitas: document.getElementById('fx-mar').value, taxa: document.getElementById('fx-taxa').value } }, 'Custos fixos salvos.') }, I('save'), ' Salvar custos fixos')));
  queueMicrotask(upd);
  return root;
}
