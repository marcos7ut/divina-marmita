import { cents } from './money.js';

/** Meta padrão de CMV (% do que foi vendido em comida). Em marmitaria, 30% a 35% é o normal de quem está saudável. */
export const DEFAULT_META = 35;

/** Chave do custo de um item: prato + tamanho, igual ao carrinho (ex.: "parm|M"). */
export const costKey = (id, size) => `${id}|${size}`;

/** Lê um custo digitado ("9,50", "R$ 9.50"). Vazio ou inválido = sem custo (null). */
export function parseCost(v) {
  const s = String(v == null ? '' : v).replace(/[^\d,.-]/g, '').replace(',', '.');
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 && n < 10000 ? cents(n) : null;
}

/** Limpa o mapa de custos: só prato|tamanho que existem no catálogo e valores válidos. */
export function cleanCosts(catalog, raw) {
  const ok = new Set(catalog.pratos.flatMap((p) => p.tamanhos.map((t) => costKey(p.id, t.id))));
  const out = {};
  for (const [k, v] of Object.entries(raw || {})) {
    const n = parseCost(v);
    if (ok.has(k) && n != null) out[k] = n;
  }
  return out;
}

/** Nível do CMV frente à meta: ok (dentro), warn (até 5 pontos acima), bad (mais que isso). */
export function level(pct, meta = DEFAULT_META) {
  if (pct == null) return '';
  return pct <= meta ? 'ok' : pct <= meta + 5 ? 'warn' : 'bad';
}

/**
 * CMV teórico: soma o custo cadastrado de cada item vendido.
 * Base = valor dos ITENS (sem taxa de entrega). Cancelados não contam.
 * Itens sem custo cadastrado ficam de fora do % e aparecem em `semCusto`,
 * para o número nunca parecer melhor do que é.
 */
export function cmv(orders, costs = {}) {
  const pratos = new Map();
  let venda = 0, custo = 0, semQ = 0, semVenda = 0;
  for (const o of orders) {
    if (o.status === 'cancelado') continue;
    for (const i of o.itens || []) {
      const q = Number(i.q) || 0, v = (Number(i.p) || 0) * q;
      const c = costs[costKey(i.id, i.s)];
      const key = i.n + (i.s && i.s !== 'Única' ? ' ' + i.s : '');
      const row = pratos.get(key) || { n: key, q: 0, venda: 0, custo: 0, temCusto: c != null };
      row.q += q; row.venda += v;
      if (c == null) { row.temCusto = false; semQ += q; semVenda += v; }
      else { row.custo += c * q; venda += v; custo += c * q; }
      pratos.set(key, row);
    }
  }
  const lista = [...pratos.values()].map((r) => ({
    ...r, venda: cents(r.venda), custo: cents(r.custo),
    lucro: r.temCusto ? cents(r.venda - r.custo) : null,
    pct: r.temCusto && r.venda > 0 ? Math.round((r.custo / r.venda) * 1000) / 10 : null,
  }));
  // Ranking: com custo primeiro, do maior lucro para o menor; sem custo no fim.
  lista.sort((a, b) => (a.lucro == null) - (b.lucro == null) || (b.lucro || 0) - (a.lucro || 0) || a.n.localeCompare(b.n));
  return {
    venda: cents(venda), custo: cents(custo), lucro: cents(venda - custo),
    pct: venda > 0 ? Math.round((custo / venda) * 1000) / 10 : null,
    semCusto: { q: semQ, venda: cents(semVenda) },
    pratos: lista,
  };
}

/** Período do mês de `d`: do dia 1 até o fim de hoje (ou do mês, se já passou). */
export function monthRange(d = new Date(), now = new Date()) {
  const from = new Date(d.getFullYear(), d.getMonth(), 1).getTime();
  const endMonth = new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime();
  const endToday = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
  return { from, to: Math.min(endMonth, endToday) };
}
