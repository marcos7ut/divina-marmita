/** Escapa texto para HTML (uso raro: a interface é montada com h(), que nunca interpreta HTML). */
export const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
/** Cria elemento via DOM (textContent), nunca interpretando HTML. Ex.: h("button", {class:"x", onclick}, "texto") */
export function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) el.append(k.nodeType ? k : document.createTextNode(k));
  return el;
}
export const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
/** Substitui os filhos ignorando null/false (replaceChildren puro escreveria "null" na tela). */
export const fill = (el, ...kids) => el.replaceChildren(...kids.flat().filter((k) => k != null && k !== false));
/** Ícone do conjunto do site (assets/img/icons.svg). base = caminho até a raiz do site ('' no site, '../' no painel). */
export function icon(name, base = '') {
  const NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg'), use = document.createElementNS(NS, 'use');
  svg.setAttribute('class', 'ic'); svg.setAttribute('aria-hidden', 'true');
  use.setAttribute('href', base + 'assets/img/icons.svg#' + name);
  svg.append(use);
  return svg;
}
