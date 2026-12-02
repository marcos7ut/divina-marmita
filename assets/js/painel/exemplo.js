import { buildOrder } from '../lib/validate.js';
import { cleanFicha } from '../lib/ficha.js';

/**
 * Dados de exemplo para APRESENTAR o painel (só no modo demonstração: ficam neste navegador).
 * Preços de mercado aproximados. De propósito: 1 marmita no vermelho, 2 no amarelo e o resto no verde.
 */
export const EXEMPLO = {
  ing: {
    arroz: { n: 'Arroz', u: 'kg', qtd: 5, preco: 28 },
    feijao: { n: 'Feijão carioca', u: 'kg', qtd: 1, preco: 8.5 },
    frango: { n: 'Peito de frango', u: 'kg', qtd: 1, preco: 19.9 },
    coxa: { n: 'Coxa e sobrecoxa', u: 'kg', qtd: 1, preco: 12 },
    contrafile: { n: 'Contrafilé', u: 'kg', qtd: 1, preco: 54 },
    lagarto: { n: 'Lagarto', u: 'kg', qtd: 1, preco: 42 },
    calabresa: { n: 'Calabresa / bacon', u: 'kg', qtd: 1, preco: 30 },
    queijo: { n: 'Muçarela', u: 'kg', qtd: 1, preco: 42 },
    molho: { n: 'Molho de tomate', u: 'kg', qtd: 1, preco: 9 },
    creme: { n: 'Creme de leite', u: 'kg', qtd: 0.2, preco: 4 },
    batata: { n: 'Batata (purê)', u: 'kg', qtd: 1, preco: 5 },
    palha: { n: 'Batata palha', u: 'kg', qtd: 0.5, preco: 15 },
    legumes: { n: 'Pimentão e cebola', u: 'kg', qtd: 1, preco: 8 },
    macarrao: { n: 'Macarrão', u: 'kg', qtd: 1, preco: 6 },
    farofa: { n: 'Farofa pronta', u: 'kg', qtd: 1, preco: 12 },
    ovo: { n: 'Ovo', u: 'un', qtd: 30, preco: 22.5 },
    coca: { n: 'Mini Coca/Fanta', u: 'un', qtd: 12, preco: 26.4 },
    emb: { n: 'Embalagem de marmita', u: 'un', qtd: 100, preco: 45 },
  },
  rec: {
    // 🔴 o prato do dia vem com refrigerante e bife: não se paga a R$ 22
    'pdia|Única': [['contrafile', 200], ['arroz', 150], ['feijao', 120], ['calabresa', 40], ['ovo', 1], ['farofa', 30], ['coca', 1], ['emb', 1]],
    // 🟡
    'lagarto|M': [['lagarto', 180], ['arroz', 150], ['feijao', 100], ['macarrao', 60], ['farofa', 30], ['emb', 1]],
    'parm|G': [['frango', 230], ['arroz', 200], ['feijao', 130], ['molho', 60], ['queijo', 40], ['emb', 1]],
    // 🟢
    'parm|M': [['frango', 180], ['arroz', 150], ['feijao', 100], ['molho', 50], ['queijo', 30], ['emb', 1]],
    'xadrez|M': [['frango', 170], ['legumes', 80], ['arroz', 150], ['batata', 150], ['emb', 1]],
    'coxa|M': [['coxa', 300], ['arroz', 150], ['feijao', 100], ['farofa', 30], ['emb', 1]],
    'estrog|M': [['frango', 160], ['creme', 50], ['arroz', 150], ['palha', 30], ['emb', 1]],
    'estrog|P': [['frango', 120], ['creme', 40], ['arroz', 120], ['palha', 25], ['emb', 1]],
  },
  fixos: { mes: 6500, marmitas: 1500, taxa: 3 },
};

const NOMES = ['Ana Paula', 'Carlos', 'Dona Cida', 'João Pedro', 'Marcos', 'Fernanda', 'Seu Zé', 'Juliana', 'Rafael', 'Beatriz'];
const CARRINHOS = [
  { 'parm|M': 1, 'cola|Única': 1 }, { 'pdia|Única': 2 }, { 'xadrez|M': 1 }, { 'lagarto|M': 1, 'pudim|Única': 1 },
  { 'coxa|M': 2 }, { 'estrog|M': 1 }, { 'pdia|Única': 1, 'parm|G': 1 }, { 'parm|M': 2 }, { 'estrog|P': 1, 'suco|Única': 1 }, { 'lagarto|M': 1 },
];

/** Grava a ficha de exemplo e alguns pedidos concluídos (hoje e em dias anteriores do mês). */
export async function loadExample(store, catalog, now = new Date()) {
  const rec = Object.fromEntries(Object.entries(EXEMPLO.rec).map(([k, rows]) => [k, rows.map(([i, q]) => ({ i, q }))]));
  await store.setFicha({ ...cleanFicha(catalog, { ing: EXEMPLO.ing, rec, fixos: EXEMPLO.fixos }), t: Date.now() });
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const slots = [];
  for (let i = 0; i < 8; i++) slots.push(Math.max(today + 11 * 3600e3, now.getTime() - (i + 1) * 20 * 60e3)); // hoje
  for (let d = 1; d < now.getDate(); d++) for (let i = 0; i < 4; i++) slots.push(today - d * 86400e3 + (11 + i * 2) * 3600e3); // dias anteriores do mês
  let n = 0;
  for (const t of slots) {
    const cart = CARRINHOS[n % CARRINHOS.length];
    const r = buildOrder({ cart, catalog, mode: 'r', nome: NOMES[n % NOMES.length], tel: '', pag: n % 3 ? 'Pix' : 'Dinheiro', eta: { min: 20, max: 30 } });
    n++;
    if (!r.ok) continue;
    const o = { ...r.order, t, pago: true, status: 'concluido', ts: { novo: t, producao: t + 3 * 60e3, pronto: t + 15 * 60e3, concluido: t + 20 * 60e3 } };
    await store.createOrder(o);
  }
  return n;
}
