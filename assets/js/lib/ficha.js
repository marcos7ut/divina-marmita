import { cents } from './money.js';
import { costKey } from './cmv.js';

/**
 * Ficha técnica: custo de cada marmita a partir dos ingredientes.
 *
 * Ingrediente: { n: 'Arroz', u: 'kg' | 'L' | 'un', qtd: 5, preco: 28 }  → comprou 5 kg por R$ 28
 * Receita (por prato|tamanho): [{ i: idDoIngrediente, q: 150 }]        → 150 g (kg), 150 ml (L) ou 150 un
 * Fixos: { mes: R$ por mês (gás, aluguel, luz, salários…), marmitas: vendidas por mês, taxa: % da maquininha }
 */
export const UNITS = { kg: { base: 'g', mult: 1000 }, L: { base: 'ml', mult: 1000 }, un: { base: 'un', mult: 1 } };
/** Faixa ideal de CMV (só ingredientes + embalagem) para marmitaria. */
export const FAIXA = { min: 25, max: 30 };

/** Lê número digitado ("1.250,50", "150", "3,5"). Vazio, negativo ou inválido = null. */
export function parseNum(v, max = 1e7) {
  if (typeof v === 'number') return Number.isFinite(v) && v >= 0 && v <= max ? cents(v) : null;
  let s = String(v == null ? '' : v).replace(/[^\d,.]/g, '');
  if (!s) return null;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.'); // padrão brasileiro: 1.250,50
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 && n <= max ? cents(n) : null;
}
const num = parseNum;

/** Preço de 1 g / 1 ml / 1 unidade do ingrediente. */
export function unitPrice(ing) {
  const u = UNITS[ing && ing.u];
  if (!u || !(ing.qtd > 0) || !(ing.preco >= 0)) return null;
  return ing.preco / (ing.qtd * u.mult);
}

/** Custo da receita. Linhas com ingrediente apagado ou inválido vão para `faltando`. */
export function recipeCost(rows, ings) {
  let total = 0;
  const itens = [], faltando = [];
  for (const r of rows || []) {
    const ing = ings[r.i], up = ing && unitPrice(ing);
    if (up == null || !(r.q > 0)) { faltando.push(r); continue; }
    const c = up * r.q;
    total += c;
    itens.push({ i: r.i, n: ing.n, q: r.q, base: UNITS[ing.u].base, custo: cents(c) });
  }
  return { custo: cents(total), itens, faltando };
}

/** Parte dos custos fixos que cada marmita precisa pagar. */
export const fixoPorMarmita = (fx) => (fx && fx.mes > 0 && fx.marmitas > 0 ? fx.mes / fx.marmitas : 0);

/**
 * Analisa um preço de venda.
 * - vermelho: o preço não cobre ingredientes + parte dos fixos + taxa → prejuízo em cada marmita
 * - amarelo:  cobre, mas o CMV passou de 30% → sobra pouco ("zero a zero")
 * - verde:    CMV de 25% a 30% (faixa ideal) — ou abaixo de 25% (margem ótima)
 */
export function analyze(preco, custo, fx = {}) {
  const taxaPct = Math.min(50, Math.max(0, Number(fx.taxa) || 0)) / 100;
  const fixo = fixoPorMarmita(fx);
  const taxa = preco * taxaPct;
  const total = custo + fixo + taxa;
  const lucro = preco - total;
  const pct = preco > 0 ? Math.round((custo / preco) * 1000) / 10 : null;
  const zero = (custo + fixo) / (1 - taxaPct);
  const sugMin = Math.max(custo / (FAIXA.max / 100), zero);
  const sugMax = Math.max(custo / (FAIXA.min / 100), sugMin);
  const cor = !(preco > 0) ? '' : lucro < 0 ? 'red' : pct > FAIXA.max ? 'yellow' : 'green';
  const msg = cor === 'red' ? `Você PERDE ${fmt(-lucro)} em cada marmita`
    : cor === 'yellow' ? 'Zero a zero: quase não sobra lucro'
    : cor === 'green' ? (pct < FAIXA.min ? 'Margem ótima (CMV abaixo de 25%)' : 'Na faixa ideal (25% a 30%)') : '';
  return { preco: cents(preco), custo: cents(custo), fixo: cents(fixo), taxa: cents(taxa), total: cents(total), lucro: cents(lucro), pct, zero: cents(zero), sugMin: cents(sugMin), sugMax: cents(sugMax), cor, msg };
}
const fmt = (n) => 'R$ ' + cents(n).toFixed(2).replace('.', ',');

/** Todos os pratos/tamanhos do catálogo com a análise (para a visão geral). */
export function overview(catalog, ficha) {
  const f = ficha || {}, ings = f.ing || {}, rec = f.rec || {};
  const out = [];
  for (const p of catalog.pratos) for (const t of p.tamanhos) {
    const k = costKey(p.id, t.id), rows = rec[k];
    const n = p.nome + (t.nome === 'Única' ? '' : ' ' + t.nome);
    if (!rows || !rows.length) { out.push({ k, n, cat: p.cat, preco: t.preco, sem: true }); continue; }
    const rc = recipeCost(rows, ings);
    out.push({ k, n, cat: p.cat, preco: t.preco, sem: false, faltando: rc.faltando.length, ...analyze(t.preco, rc.custo, f.fixos) });
  }
  return out;
}

/** Custos por prato|tamanho vindos da ficha, no formato do CMV ({ 'parm|M': 8.7 }). */
export function fichaCosts(catalog, ficha) {
  const out = {};
  for (const r of overview(catalog, ficha)) if (!r.sem) out[r.k] = r.custo;
  return out;
}

/** Pratos que estavam verdes e deixaram de estar (alerta após mudar preço de ingrediente). */
export function leftGreen(catalog, before, after) {
  const was = new Map(overview(catalog, before).map((r) => [r.k, r.cor]));
  return overview(catalog, after).filter((r) => !r.sem && was.get(r.k) === 'green' && r.cor !== 'green');
}

/** Limpa a ficha antes de salvar: só campos conhecidos, números válidos, receitas de pratos que existem. */
export function cleanFicha(catalog, raw = {}) {
  const ing = {};
  for (const [id, v] of Object.entries(raw.ing || {})) {
    if (!/^[a-z0-9]{1,24}$/.test(id) || !v) continue;
    const n = String(v.n || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 40);
    const qtd = num(v.qtd), preco = num(v.preco);
    if (n && UNITS[v.u] && qtd > 0 && preco != null) ing[id] = { n, u: v.u, qtd, preco };
  }
  const ok = new Set(catalog.pratos.flatMap((p) => p.tamanhos.map((t) => costKey(p.id, t.id))));
  const rec = {};
  for (const [k, rows] of Object.entries(raw.rec || {})) {
    if (!ok.has(k) || !Array.isArray(rows)) continue;
    const clean = rows.map((r) => ({ i: r.i, q: num(r.q, 100000) })).filter((r) => ing[r.i] && r.q > 0).slice(0, 30);
    if (clean.length) rec[k] = clean;
  }
  const fx = raw.fixos || {};
  const fixos = { mes: num(fx.mes) || 0, marmitas: Math.round(num(fx.marmitas) || 0), taxa: Math.min(50, num(fx.taxa) || 0) };
  return { ing, rec, fixos };
}

export const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
