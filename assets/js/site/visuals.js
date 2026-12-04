import { $, h } from '../lib/dom.js';
import { S } from './state.js';

const SLIDES = ['bife', 'coxa', 'marmitas', 'feijoada', 'lagarto', 'escond', 'pdia'];
const CAPTION = { marmitas: 'Marmitas fresquinhas, todo dia', feijoada: 'Feijoada de quarta e sábado', pdia: 'Prato do dia completo' };
const GALLERY = [['lagarto', 'Lagarto assado na pressão'], ['bife', 'Bife acebolado'], ['costela', 'Costelinha suína'], ['panela', 'Carne de panela com purê'], ['medalhao', 'Medalhão de frango'], ['feijoada', 'Feijoada de quarta e sábado'], ['lasanha', 'Lasanha gratinada'], ['coxa', 'Coxa com sobrecoxa'], ['coxao', 'Coxão mole ao molho'], ['almond', 'Almôndegas ao molho'], ['recheado', 'Medalhão recheado com calabresa'], ['parm', 'Parmegiana de frango'], ['linguica', 'Linguiça toscana'], ['batata', 'Batata recheada'], ['escond', 'Escondidinho de frango'], ['pdia', 'Prato do dia completo'], ['empanado', 'Frango empanado'], ['marmitas', 'Marmitas fresquinhas']];
const src = (k) => `assets/img/${k}.webp`;
const nameOf = (k) => { const p = S.catalog.pratos.find((x) => x.id === k); return CAPTION[k] || (p ? p.nome : ''); };

/** Slideshow do topo (mesmo efeito do site original: zoom lento + barras de progresso). */
export function initHero() {
  const sl = $('#sl'), hd = $('#hd'), cap = $('#hc');
  // A primeira foto já vem no HTML, com prioridade (aparece antes do JavaScript e do cardápio); aqui só entram as outras.
  const first = sl.querySelector('img');
  const make = (k) => h('img', { src: src(k), alt: '', width: 900, height: 600, loading: 'lazy' });
  if (first) sl.append(...SLIDES.slice(1).map(make)); else sl.replaceChildren(...SLIDES.map(make));
  hd.replaceChildren(...SLIDES.map(() => h('i')));
  // Celular em pé: atrás do prato inteiro vai a mesma foto desfocada, preenchendo a tela (CSS mostra só no celular).
  // São só 2 camadas de fundo que se revezam: o desfoque custa processamento, então não desfocamos as 7 fotos.
  const bks = [0, 1].map(() => h('img', { class: 'bk', alt: '', 'aria-hidden': 'true', width: 900, height: 600 }));
  sl.prepend(...bks);
  let i = 0;
  const imgs = [...sl.querySelectorAll('img:not(.bk)')], bars = [...hd.children];
  const step = () => {
    const c = i, bk = bks[c % 2];
    bk.src = imgs[c].currentSrc || imgs[c].src; // mesma foto, já baixada: não gasta internet
    bks.forEach((e) => e.classList.toggle('on', e === bk));
    imgs.forEach((e) => e.classList.remove('on'));
    bars.forEach((d, j) => { d.classList.remove('on'); d.classList.toggle('dn', j < c); });
    void imgs[c].offsetWidth;
    imgs[c].classList.add('on'); bars[c].classList.add('on');
    cap.style.opacity = 0;
    setTimeout(() => { cap.textContent = nameOf(SLIDES[c]); cap.style.opacity = 1; }, 350);
    i = (c + 1) % imgs.length;
  };
  step();
  setInterval(step, 5000);
}

export function initGallery() {
  const g = $('#gal');
  g.replaceChildren(...GALLERY.map(([k, t]) => h('figure', {}, h('img', { src: src(k), alt: t, loading: 'lazy', width: 320, height: 400 }), h('figcaption', {}, t))));
  const zo = new IntersectionObserver((es) => es.forEach((e) => e.target.classList.toggle('z', e.isIntersecting)), { root: g, threshold: 0.6 });
  g.querySelectorAll('figure').forEach((f) => zo.observe(f));
  setInterval(() => { if (g.scrollLeft + g.clientWidth >= g.scrollWidth - 4) g.scrollTo({ left: 0, behavior: 'smooth' }); else g.scrollBy({ left: 250, behavior: 'smooth' }); }, 3500);
}

/** Feijões e folhas caindo no cartão da feijoada. */
export function initFall() {
  const fl = $('#fall');
  // 5 folhas de coentro (caem devagar, balançando) e 8 feijões pretos (um pouco mais rápidos, são mais pesados).
  // Poucos itens: o cartão da feijoada é compacto e a animação não pode atrapalhar a leitura.
  // O atraso negativo espalha os itens pela tela desde o início, sem "chuva" sincronizada.
  for (let i = 0; i < 13; i++) {
    const leaf = i < 5, e = document.createElement('i');
    e.className = leaf ? 'ct' : 'bn';
    const dur = leaf ? 12 + Math.random() * 6 : 8 + Math.random() * 5;
    if (leaf) { const s = 18 + Math.random() * 8; e.style.width = s + 'px'; e.style.height = s + 'px'; }
    e.style.left = 3 + Math.random() * 90 + '%';
    e.style.animationDuration = dur + 's';
    e.style.animationDelay = -Math.random() * dur + 's';
    fl.append(e);
  }
}

/** Mostra os blocos .rv suavemente ao rolar. */
export function initReveal() {
  document.querySelectorAll('.rv').forEach((el) => {
    const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { el.classList.add('in'); io.disconnect(); } }), { threshold: 0.12 });
    io.observe(el);
  });
}

export function trackTop() {
  const top = $('#top'), set = () => document.documentElement.style.setProperty('--tb', top.offsetHeight + 'px');
  set();
  'ResizeObserver' in window ? new ResizeObserver(set).observe(top) : addEventListener('resize', set);
}
