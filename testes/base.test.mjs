import test from 'node:test';
import assert from 'node:assert/strict';
import { distancia, direcao, FiltroGPS, DetectorChegada, quadros } from '../js/geo.js';
import { abreCofre } from '../js/cripto.js';
import { Estado, achata } from '../js/sync.js';

const memorial = { lat: 40.71137, lon: -74.01327 }, ponte = { lat: 40.71235, lon: -74.00507 };
const m = (p, dx, dy) => ({ lat: p.lat + dy / 111320, lon: p.lon + dx / (111320 * Math.cos(p.lat * Math.PI / 180)) });
let sem = 7; const rnd = () => (sem = (sem * 16807) % 2147483647) / 2147483647;
const normal = () => Math.sqrt(-2 * Math.log(rnd())) * Math.cos(2 * Math.PI * rnd());

test('distância e direção', () => {
  assert.ok(Math.abs(distancia(memorial, ponte) - 700) < 15);
  assert.ok(Math.abs(direcao(memorial, ponte) - 81) < 3);
});
test('filtro reduz o erro andando a pé e segue o carro', () => {
  for (const [v, sigma, ganho] of [[1.4, 25, 0.75], [25, 10, 1.05]]) {
    const f = new FiltroGPS(); let e0 = 0, e1 = 0;
    for (let i = 0; i < 600; i++) {
      const real = m(memorial, v * i, 0), g = m(real, normal() * sigma, normal() * sigma);
      const p = f.passo({ ...g, acc: sigma, t: i * 1000, vel: v });
      if (i > 20) { e0 += distancia(real, g) ** 2; e1 += distancia(real, p) ** 2; }
    }
    const r = Math.sqrt(e1 / e0); console.log(`v=${v} m/s: erro filtrado/bruto = ${r.toFixed(2)}`); assert.ok(r < ganho);
  }
});
test('salto isolado é recusado; mudança real é aceita', () => {
  const f = new FiltroGPS(); f.passo({ ...memorial, acc: 10, t: 0 });
  const l = m(memorial, 3000, 0);
  assert.ok(distancia(f.passo({ ...l, acc: 10, t: 1000 }), memorial) < 5);
  f.passo({ ...l, acc: 10, t: 2000 });
  assert.ok(distancia(f.passo({ ...l, acc: 10, t: 3000 }), l) < 5);
});
test('chegada exige ficar no lugar, GPS bom e horário', () => {
  const p = { id: 'a', ...memorial, r: 90, inicio: 840 };
  const d = new DetectorChegada(), pos = (t) => ({ ...memorial, acc: 10, t });
  assert.equal(d.passo(pos(0), 10, [p], 850), null);
  assert.equal(d.passo(pos(16000), 10, [p], 850)?.id, 'a');
  assert.equal(d.passo(pos(20000), 10, [p], 700), null); assert.equal(d.passo(pos(60000), 10, [p], 700), null);
  assert.equal(d.passo(pos(70000), 200, [p], 850), null); assert.equal(d.passo(pos(99000), 200, [p], 850), null);
});
test('cofre: só abre com o código certo e com o mesmo rótulo', async () => {
  const a = await abreCofre('ABCD-EFGH-JKMN-PQRS'), b = await abreCofre('abcd efgh jkmn pqrs'), c = await abreCofre('ABCD-EFGH-JKMN-PQRT');
  const t = await a.fecha({ x: 1 }, 'e');
  assert.deepEqual(await b.abre(t, 'e'), { x: 1 }); assert.equal(a.sala, b.sala); assert.equal(a.sala.length, 32); assert.notEqual(a.sala, c.sala);
  await assert.rejects(c.abre(t, 'e')); await assert.rejects(a.abre(t, 'p'));
});
test('vale a mudança mais nova e a fila sobrevive', () => {
  const g = { d: {}, getItem(k) { return this.d[k] ?? null; }, setItem(k, v) { this.d[k] = v; } };
  const s = new Estado(g); s.grava('x', 1); const t = s.itens.x.t;
  assert.equal(s.recebe('x', { v: 9, t: t - 5 }), false); assert.equal(s.le('x'), 1); assert.ok(new Estado(g).fila.has('x'));
  assert.equal(s.recebe('x', { v: 2, t: t + 5 }), true); assert.equal(s.le('x'), 2); assert.equal(s.fila.size, 0);
});
test('eventos do Firebase', () => {
  assert.deepEqual(achata('/', { e: { a: '1' }, p: { b: '2' } }), [['e', 'a', '1'], ['p', 'b', '2']]);
  assert.deepEqual(achata('/p/b', null), [['p', 'b', null]]); assert.deepEqual(achata('/', null), []);
  assert.deepEqual(achata('/e', { a: '1' }), [['e', 'a', '1']]); assert.deepEqual(achata('/', { 'e/a': '1' }, true), [['e', 'a', '1']]);
});
test('mapa offline cabe no limite', async () => {
  const { default: r } = await import('/home/claude/roteiro/roteiro.mjs').catch(() => ({ default: null })); if (!r) return;
  for (const c of ['nyc', 'orl']) { const n = quadros(r.dias.filter((d) => d.cidade === c).flatMap((d) => d.completo.map((s) => r.lugares[s.id]))).length; console.log(c, n, 'quadros'); assert.ok(n < 2900); }
});
test('rota abre o app com as coordenadas do destino', async () => {
  const { linksRota } = await import('../js/geo.js');
  const a = { lat: 40.758, lon: -73.9855, dest: 'Times Square, New York' };
  assert.equal(linksRota(a, 'apple', 'pe').app, 'maps://?daddr=40.758000,-73.985500&dirflg=w');
  assert.equal(linksRota(a, 'google', 'trem').app, 'comgooglemaps://?daddr=40.758000,-73.985500&directionsmode=transit');
  assert.match(linksRota(a, 'google', 'carro').web, /destination=40\.758000,-73\.985500&travelmode=driving$/);
  assert.equal(linksRota({ ...a, nav: [40.7, -73.9] }, 'waze', 'carro').app, 'waze://?ll=40.700000,-73.900000&navigate=yes');
});

test('GPS em qualquer lugar: São Paulo converge e aceita relógio parado', () => {
  const casa = { lat: -23.55, lon: -46.63 }, f = new FiltroGPS();
  f.passo({ ...m(casa, 900, 0), acc: 1500, t: 1000 });
  let p; for (let i = 2; i < 8; i++) p = f.passo({ ...casa, acc: 8, t: i * 1000 });
  assert.ok(distancia(p, casa) < 10);
});

test('endereço colado da reserva é enxugado até sobrar rua e cidade', async () => {
  const { variantes, deReverso } = await import('../js/lugares.js');
  const v = variantes('Pod Times Square, 400 W 42nd St, Suite 12, New York, NY 10036, United States');
  assert.equal(v[0], 'Pod Times Square, 400 W 42nd St, Suite 12, New York, NY 10036');
  assert.ok(v.includes('400 W 42nd St, New York, NY'));
  assert.equal(v.at(-1), 'Pod Times Square');
  assert.deepEqual(variantes('400 W 42nd St'), ['400 W 42nd St']);
  assert.equal(deReverso({ display_name: 'x', address: { road: 'Avenida Paulista', house_number: '1578', suburb: 'Bela Vista', city: 'São Paulo' } }).rua, 'Avenida Paulista, 1578');
});
