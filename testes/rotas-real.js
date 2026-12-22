// Testa o motor de rotas contra os serviços reais. Os trajetos vêm no endereço, depois do #.
import { rotaTrem, rotaRua } from '../js/rotas.js';
import { buscaLugar, buscaHotel, enderecoDe } from '../js/lugares.js';
const el = document.getElementById('r'), min = (s) => `${Math.round(s / 60)} min`;
const lista = decodeURIComponent(location.hash.slice(1)).split(';').filter(Boolean).map((x) => x.split(','));
const quando = new Date(Date.now() + 864e5); quando.setUTCHours(15, 0, 0, 0);
if (lista.length) el.textContent = '';
for (const [n, a, b, c, d, rua] of lista) {
  const de = { lat: +a, lon: +b }, para = { lat: +c, lon: +d }; let t = n;
  if (!rua) t += ' | ' + await rotaTrem(de, para, { quando }).then((r) => (r.length ? r.slice(0, 2).map((x) => `${min(x.dur)} ${x.trechos.map((y) => y.linha || 'pé').join('>')}`).join(' ou ') : 'VAZIO'), (e) => `ERRO ${e.message}`);
  else for (const m of rua.split('+')) t += ` | ${m} ` + await rotaRua(de, para, m).then((r) => `${min(r.dur)} ${Math.round(r.dist)} m, ${r.trechos[0].passos.length} passos`, (e) => `ERRO ${e.message}`);
  el.textContent += t + '\n';
}
const q = new URLSearchParams(location.search).get('q');
if (q) { const [t, a, b] = q.split('|'); el.textContent = await buscaLugar(t, { lat: +a, lon: +b }).then((r) => r.map((x) => `${x.nome} | ${Math.round(x.m)} m | ${x.dest}`).join('\n') || 'VAZIO', (e) => `ERRO ${e.message}`) + '\nFIM'; }
if (lista.length) el.textContent += 'FIM';
const h = new URLSearchParams(location.search).get('hotel');
if (h) { const [t, c] = h.split('|'); el.textContent = await buscaHotel(t, c).then((r) => r.map((x) => `${x.hotel ? 'HOTEL ' : ''}${x.nome} | ${x.dest}`).join('\n') || 'VAZIO', (e) => `ERRO ${e.message}`) + '\nFIM'; }
const o = new URLSearchParams(location.search).get('onde');
if (o) { const [a, b] = o.split('|'); el.textContent = await enderecoDe({ lat: +a, lon: +b }).then((r) => `${r.rua} | ${r.local}`, (e) => `ERRO ${e.message}`) + '\nFIM'; }
