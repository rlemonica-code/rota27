// Rotas dentro do app. Ruas: OSRM do OpenStreetMap (FOSSGIS). Metrô e ônibus: Transitous (MOTIS).
import { distancia } from './geo.js';

const RUAS = 'https://routing.openstreetmap.de';
const TRENS = 'https://api.transitous.org/api/v5/plan';

export function decodifica(txt, precisao = 5) {
  const f = 10 ** precisao, pts = []; let i = 0, lat = 0, lon = 0;
  const le = () => { let r = 0, s = 1, b; do { b = txt.charCodeAt(i++) - 63; r += (b & 31) * s; s *= 32; } while (b >= 32); return r % 2 ? -(r + 1) / 2 : r / 2; };
  while (i < txt.length) { lat += le(); lon += le(); pts.push({ lat: lat / f, lon: lon / f }); }
  return pts;
}

// ---------- ruas ----------
const LADO = { left: 'à esquerda', right: 'à direita' };
const GIRO = { straight: 0, 'slight right': 45, right: 90, 'sharp right': 135, uturn: 180, 'sharp left': -135, left: -90, 'slight left': -45 };
export function instrucao(p) {
  const m = p.maneuver.modifier || 'straight', t = p.maneuver.type, lado = LADO[m.split(' ').pop()];
  const via = p.name || p.ref || (p.destinations || '').split(',')[0].trim();
  const em = via ? ` em ${via}` : '';
  if (t === 'arrive') return 'Você chegou';
  if (t === 'depart') return via ? `Siga por ${via}` : 'Siga pelo caminho marcado';
  if (/roundabout|rotary/.test(t)) return p.maneuver.exit ? `Na rotatória, pegue a ${p.maneuver.exit}ª saída${em && `, ${via}`}` : `Entre na rotatória${em}`;
  if (m === 'uturn') return `Faça o retorno${em}`;
  if (!lado) return `Siga em frente${em}`;
  if (t === 'off ramp') return `Pegue a saída ${lado}${em && `, ${via}`}`;
  if (t === 'fork' || t === 'merge' || t === 'on ramp' || m.startsWith('slight')) return `Mantenha-se ${lado}${em}`;
  return `Vire ${lado}${em}`;
}

export function deOSRM(j, modo) {
  if (j.code !== 'Ok') throw new Error('sem rota');
  const r = j.routes[0], passos = [];
  let ini = 0;
  for (const s of r.legs[0].steps) {
    const ant = passos.at(-1), t = s.maneuver.type;
    // Junta o que não muda nada para quem anda: troca de nome em linha reta, saída da rotatória e tocos sem nome.
    const some = ant && t !== 'arrive' && (/^exit/.test(t) || (/new name|continue|notification/.test(t) && (s.maneuver.modifier || 'straight') === 'straight') || (!s.name && !s.ref && s.distance < 12));
    if (some) { ant.dist += s.distance; if (ant.anonimo && s.name) { ant.texto += ` e siga por ${s.name}`; ant.anonimo = false; } }
    else passos.push({ texto: instrucao(s), giro: GIRO[s.maneuver.modifier] ?? 0, fim: t === 'arrive', anonimo: !s.name && !s.ref && t !== 'arrive', ini, dist: s.distance, lat: s.maneuver.location[1], lon: s.maneuver.location[0] });
    ini += s.distance;
  }
  return { modo, dist: r.distance, dur: r.duration, trechos: [{ tipo: modo, pontos: decodifica(r.geometry), dist: r.distance, dur: r.duration, passos }] };
}

// O servidor público pede no máximo um pedido por segundo.
let vez = Promise.resolve();
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
async function pega(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}
export function rotaRua(de, para, modo) {
  const url = `${RUAS}/routed-${modo === 'pe' ? 'foot' : 'car'}/route/v1/driving/${de.lon},${de.lat};${para.lon},${para.lat}?overview=full&geometries=polyline&steps=true`;
  const r = vez.then(() => pega(url));
  vez = r.catch(() => {}).then(() => espera(1100));
  return r.then((j) => deOSRM(j, modo));
}

// ---------- metrô e ônibus ----------
const TIPO = { SUBWAY: 'metro', TRAM: 'trem', RAIL: 'trem', REGIONAL_RAIL: 'trem', SUBURBAN: 'trem', FERRY: 'balsa' };
const cor = (c, padrao) => (/^[0-9a-f]{6}$/i.test(c || '') ? `#${c}` : padrao);
export const nomeTipo = { metro: 'metrô', trem: 'trem', balsa: 'balsa', onibus: 'ônibus' };

// Nome que está na placa da estação, não o número interno do trem.
const nomeLinha = (l) => (/Long Island Rail/.test(l.agencyName) ? 'LIRR' : l.agencyName === 'PATH' ? 'PATH' : l.routeShortName || l.displayName || l.routeLongName || '');
const baldeia = (r) => r.trechos.filter((t) => t.tipo !== 'pe').length - 1;

export function deMOTIS(j) {
  const vistos = new Set();
  // NY Waterway é ônibus só para quem comprou a balsa deles.
  return j.itineraries.filter((it) => !it.legs.some((l) => /Waterway/.test(l.agencyName))).map((it) => {
    const trechos = it.legs.map((l) => {
      const base = { pontos: decodifica(l.legGeometry?.points || '', l.legGeometry?.precision ?? 6), dur: l.duration, sai: Date.parse(l.startTime), chega: Date.parse(l.endTime), de: l.from.name, para: l.to.name, destino: { lat: l.to.lat, lon: l.to.lon } };
      // Baldeação vem sem desenho: usa uma reta e não cobra que a pessoa ande em cima dela.
      if (base.pontos.length < 2) { base.pontos = [{ lat: l.from.lat, lon: l.from.lon }, base.destino]; base.reto = true; }
      if (l.mode === 'WALK') return { ...base, tipo: 'pe', dist: l.distance ?? null };
      return { ...base, tipo: TIPO[l.mode] || 'onibus', linha: nomeLinha(l), cor: cor(l.routeColor, '#1B2427'), tinta: cor(l.routeTextColor, '#FFFFFF'),
        sentido: l.headsign || '', paradas: (l.intermediateStops?.length || 0) + 1, vivo: !!l.realTime };
    }).filter((t) => t.tipo !== 'pe' || t.dur > 0);
    return { modo: 'trem', dur: it.duration, sai: Date.parse(it.startTime), chega: Date.parse(it.endTime), trechos,
      anda: trechos.filter((t) => t.tipo === 'pe').reduce((s, t) => s + t.dur, 0) };
  }).filter((r) => r.trechos.some((t) => t.tipo !== 'pe'))
    // Mesma sequência de linhas mais tarde não é outra opção.
    .filter((r) => { const k = r.trechos.map((t) => t.linha || '').join('>'); if (vistos.has(k)) return false; vistos.add(k); return true; })
    // Cada baldeação pesa como 6 minutos: com mala e calor, trocar menos vale mais.
    .sort((a, b) => a.chega + baldeia(a) * 36e4 - b.chega - baldeia(b) * 36e4).slice(0, 4);
}
// O Transitous não tem o AirTrain do JFK. Sem ele, não há saída do aeroporto: emenda até Jamaica e segue de lá.
const JFK = { lat: 40.6447, lon: -73.7823 }, JAMAICA = { lat: 40.6993, lon: -73.8086 }, AIRTRAIN = 1080;
const trechoAirTrain = (de, sai) => ({ tipo: 'trem', linha: 'AirTrain', cor: '#1B2427', tinta: '#FFFFFF', sentido: 'Jamaica Station', de: 'seu terminal', para: 'Jamaica Station', final: true, paradas: 1,
  aviso: 'Passa toda hora, em todos os terminais. Você paga na saída, em Jamaica.', sai, chega: sai + AIRTRAIN * 1000, dur: AIRTRAIN, pontos: [{ lat: de.lat, lon: de.lon }, { lat: 40.6613, lon: -73.8075 }, JAMAICA], destino: JAMAICA });

export async function rotaTrem(de, para, { soOnibus = false, quando = null } = {}) {
  const jfk = !soOnibus && distancia(de, JFK) < 3500 && distancia(para, JFK) > 5000;
  const t0 = quando ? +new Date(quando) : Date.now(), ini = jfk ? JAMAICA : de;
  const pede = (raio) => {
    const q = new URLSearchParams({ fromPlace: `${ini.lat},${ini.lon}`, toPlace: `${para.lat},${para.lon}`, numItineraries: '5', time: new Date(t0 + (jfk ? (AIRTRAIN + 300) * 1000 : 0)).toISOString() });
    if (soOnibus) q.set('transitModes', 'BUS');
    if (raio) q.set('radius', raio);
    return pega(`${TRENS}?${q}`).then(deMOTIS);
  };
  let r = await pede();
  if (!r.length) r = await pede('1000'); // parque, shopping e aeroporto: o ponto cai longe da calçada
  return jfk ? r.map((x) => { const a = trechoAirTrain(de, x.sai - (AIRTRAIN + 120) * 1000); return { ...x, sai: a.sai, dur: (x.chega - a.sai) / 1000, trechos: [a, ...x.trechos] }; }) : r;
}

// ---------- acompanhar ----------
// Ponto mais perto na linha: quanto falta e quão longe da rota a pessoa está.
export function naLinha(pos, pts) {
  const kx = 111320 * Math.cos(pos.lat * Math.PI / 180), ky = 110574;
  let melhor = { fora: Infinity, feito: 0 }, soma = 0;
  for (let i = 1; i < pts.length; i++) {
    const ax = (pts[i - 1].lon - pos.lon) * kx, ay = (pts[i - 1].lat - pos.lat) * ky, bx = (pts[i].lon - pos.lon) * kx, by = (pts[i].lat - pos.lat) * ky;
    const dx = bx - ax, dy = by - ay, c = Math.hypot(dx, dy);
    const k = c ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (c * c))) : 0;
    const fora = Math.hypot(ax + k * dx, ay + k * dy);
    if (fora < melhor.fora) melhor = { fora, feito: soma + k * c };
    soma += c;
  }
  return { ...melhor, total: soma, resta: soma - melhor.feito };
}

// Diz onde a pessoa está na rota. Não guarda nada: quem chama guarda o trecho.
export function acompanha(rota, i, pos) {
  const t = rota.trechos[i];
  if (t.tipo !== 'pe' && t.tipo !== 'carro') return { acabou: distancia(pos, t.destino) < 120, fora: 0 };
  if (t.reto) { const resta = distancia(pos, t.destino); return { acabou: resta < 50, fora: 0, resta, feito: 0 }; }
  const l = naLinha(pos, t.pontos);
  const passos = t.passos || [], prox = passos.findIndex((p, k) => k > 0 && p.ini > l.feito + 5);
  return { ...l, passo: prox < 0 ? passos.length - 1 : prox, ate: prox < 0 ? l.resta : passos[prox].ini - l.feito, acabou: l.resta < (t.tipo === 'carro' ? 60 : 30) && l.fora < 60 };
}

export const linkUber = (p) => `https://m.uber.com/looking?pickup=my_location&drop[0]=${encodeURIComponent(JSON.stringify({ latitude: p.lat, longitude: p.lon, addressLine1: p.nome, addressLine2: p.dest || '' }))}`;
// No app da Tela de Início, link https abre um navegador por cima; o esquema uber:// abre o app instalado.
export const appUber = (p) => `uber://?action=setPickup&pickup=my_location&dropoff%5Blatitude%5D=${p.lat}&dropoff%5Blongitude%5D=${p.lon}&dropoff%5Bnickname%5D=${encodeURIComponent(p.nome)}&dropoff%5Bformatted_address%5D=${encodeURIComponent(p.dest || p.nome)}`;
