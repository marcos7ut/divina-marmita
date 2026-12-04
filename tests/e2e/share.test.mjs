// Primeira impressão do site: foto do topo sem depender do JavaScript, fontes locais
// e dados de compartilhamento (WhatsApp/redes) e de restaurante (Google).
// Rodar com: npm run test:e2e
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';

const PORT = 8197, BASE = `http://localhost:${PORT}`;
let server, browser;
before(async () => {
  server = spawn('node', ['tools/serve.mjs'], { env: { ...process.env, PORT }, stdio: 'ignore' });
  await new Promise((r) => setTimeout(r, 600));
  browser = await chromium.launch();
});
after(async () => { await browser.close(); server.kill(); });

test('foto do topo aparece mesmo com o JavaScript desligado', async () => {
  const ctx = await browser.newContext({ javaScriptEnabled: false });
  const p = await ctx.newPage();
  await p.goto(BASE + '/');
  const img = p.locator('#sl img.on');
  await img.waitFor();
  assert.equal(await img.getAttribute('fetchpriority'), 'high');
  assert.ok(await img.evaluate((i) => i.complete && i.naturalWidth > 0), 'a foto carregou');
  await ctx.close();
});

test('site não depende de servidor de fontes externo', async () => {
  const ctx = await browser.newContext(); const p = await ctx.newPage(); const hosts = new Set();
  p.on('request', (r) => hosts.add(new URL(r.url()).host));
  await p.goto(BASE + '/?demo=1'); await p.waitForSelector('.it2');
  assert.ok(![...hosts].some((h) => /fonts\.(googleapis|gstatic)\.com/.test(h)), [...hosts].join(', '));
  assert.ok(await p.evaluate(async () => { await document.fonts.ready; return [...document.fonts].some((f) => f.family.includes('Poppins') && f.status === 'loaded'); }));
  await ctx.close();
});

test('link no WhatsApp tem foto, título e descrição; Google recebe a ficha do restaurante', () => {
  const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
  for (const prop of ['og:title', 'og:description', 'og:image', 'og:url']) assert.match(html, new RegExp(`property="${prop}" content="[^"]+"`), prop);
  const ld = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  assert.equal(ld['@type'], 'Restaurant');
  assert.equal(ld.address.addressLocality, 'Sorocaba');
  assert.equal(ld.telephone, '+55 15 99785-7492');
});
