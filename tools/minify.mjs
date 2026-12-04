// Compacta JS e CSS de uma pasta já montada para publicação (ex.: _site/). Não mexe no código do projeto.
// Tira comentários, espaços e console.*; o comportamento não muda. Rodar com: node tools/minify.mjs _site
import { minify } from 'terser';
import CleanCSS from 'clean-css';
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { join, extname } from 'node:path';

const dir = process.argv[2];
if (!dir) { console.error('uso: node tools/minify.mjs <pasta>'); process.exit(1); }
const walk = (d) => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : [p]; });
let before = 0, after = 0;
for (const f of walk(dir)) {
  const ext = extname(f);
  if (ext !== '.js' && ext !== '.css') continue;
  const src = readFileSync(f, 'utf8');
  const out = ext === '.js'
    ? (await minify(src, { module: true, compress: { drop_console: true }, mangle: true, format: { comments: false } })).code
    : new CleanCSS({ level: 1 }).minify(src).styles;
  before += src.length; after += out.length;
  writeFileSync(f, out);
}
console.log(`✔ JS e CSS compactados: ${Math.round(before / 1024)} KB → ${Math.round(after / 1024)} KB`);
