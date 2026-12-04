import { cents } from './money.js';
import { dayKey, startOfDay } from './dates.js';

/** Pedidos que contam como venda (cancelados ficam de fora). */
const sold = (orders) => orders.filter((o) => o.status !== 'cancelado');

/**
 * Vendas por dia no período [from, to), inclusive os dias sem venda (aparecem com zero).
 * Devolve os dias do mais antigo para o mais novo, o total e o dia mais forte.
 */
export function byDay(orders, from, to) {
  const days = new Map();
  for (let t = startOfDay(new Date(from)); t < to; t = startOfDay(new Date(t + 36 * 3600e3))) days.set(dayKey(new Date(t)), { day: dayKey(new Date(t)), t, pedidos: 0, vendido: 0 });
  for (const o of sold(orders)) {
    const d = days.get(dayKey(new Date(o.t)));
    if (d) { d.pedidos++; d.vendido = cents(d.vendido + o.total); }
  }
  const list = [...days.values()];
  const pedidos = list.reduce((a, d) => a + d.pedidos, 0), vendido = cents(list.reduce((a, d) => a + d.vendido, 0));
  const best = list.reduce((b, d) => (d.vendido > (b ? b.vendido : 0) ? d : b), null);
  return { days: list, pedidos, vendido, ticket: pedidos ? cents(vendido / pedidos) : 0, best };
}

/** Chave do cliente: telefone (só dígitos, sem o 55) quando houver; senão o nome em minúsculas. */
export const clientKey = (o) => {
  const tel = String(o.tel || '').replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '');
  return tel.length >= 10 ? 'tel:' + tel : 'nome:' + String(o.nome || '').trim().toLowerCase().replace(/\s+/g, ' ');
};

/** Clientes que mais pedem no período: quantas vezes, quanto gastaram e quando foi o último pedido. */
export function topClients(orders, limit = 10) {
  const map = new Map();
  for (const o of sold(orders)) {
    const k = clientKey(o), c = map.get(k) || { key: k, nome: o.nome, tel: o.tel || '', pedidos: 0, gasto: 0, ultimo: 0 };
    c.pedidos++; c.gasto = cents(c.gasto + o.total);
    if (o.t > c.ultimo) { c.ultimo = o.t; c.nome = o.nome; if (o.tel) c.tel = o.tel; }
    map.set(k, c);
  }
  return [...map.values()].sort((a, b) => b.pedidos - a.pedidos || b.gasto - a.gasto || b.ultimo - a.ultimo).slice(0, limit);
}

const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Busca no histórico por nome, telefone, endereço ou prato. Mais recentes primeiro. */
export function searchOrders(orders, q, limit = 50) {
  const words = norm(q).trim().split(/\s+/).filter(Boolean), digits = String(q || '').replace(/\D/g, '');
  const hit = (o) => {
    if (!words.length) return true;
    if (digits.length >= 4 && String(o.tel || '').replace(/\D/g, '').includes(digits)) return true;
    const text = norm([o.nome, o.end, o.obs, ...(o.itens || []).map((i) => i.n)].join(' '));
    return words.every((w) => text.includes(w));
  };
  return orders.filter(hit).sort((a, b) => b.t - a.t).slice(0, limit);
}
