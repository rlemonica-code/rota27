// Busca de lugares no OpenStreetMap (Nominatim). Só quando a pessoa manda buscar: a regra deles proíbe buscar a cada letra.
import { distancia } from './geo.js';
const RAIZ = 'https://nominatim.openstreetmap.org/';
export const CIDADES = { nyc: { nome: 'Nova York', lat: 40.745, lon: -73.96 }, orl: { nome: 'Orlando', lat: 28.46, lon: -81.45 } };
const HOSPEDA = new Set(['hotel', 'motel', 'hostel', 'guest_house', 'apartment', 'apartments', 'resort', 'chalet']);

// No máximo um pedido a cada 1,1 s, em fila, venha de onde vier.
let fila = Promise.resolve(), ultimo = 0;
function pede(caminho, q) {
  const vez = fila.then(async () => {
    await new Promise((r) => setTimeout(r, Math.max(0, ultimo + 1100 - Date.now()))); ultimo = Date.now();
    const r = await fetch(`${RAIZ}${caminho}?${new URLSearchParams({ format: 'jsonv2', 'accept-language': 'pt-BR', ...q })}`, { signal: AbortSignal.timeout(12000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
  });
  fila = vez.catch(() => {}); return vez;
}

export function deNominatim(j, perto) {
  return j.map((x) => {
    const partes = x.display_name.split(', '), nome = x.name || partes.slice(0, 2).join(', ');
    return { nome, dest: x.display_name, lat: +x.lat, lon: +x.lon, hotel: HOSPEDA.has(x.type), m: perto ? distancia(perto, { lat: +x.lat, lon: +x.lon }) : null };
  }).sort((a, b) => (a.m ?? 0) - (b.m ?? 0));
}
// Endereço colado de reserva vem com andar, CEP e país. Tenta como veio e depois vai enxugando.
export function variantes(texto) {
  const limpo = texto.replace(/\s+/g, ' ').replace(/,?\s*(united states( of america)?|usa|u\.s\.a\.|eua|estados unidos)\.?$/i, '').trim();
  const semSala = limpo.replace(/,?\s*(\b(suite|ste|apt|apartment|unit|floor|room|rm)\b\.?\s*#?\d+\w*|\bfl\.?\s*\d{1,2}\b|#\s*\d+\w*|\b\d+(st|nd|rd|th) floor\b)/gi, '').replace(/\s*,\s*(,\s*)+/g, ', ').trim();
  const semCep = semSala.replace(/\s+\d{5}(-\d{4})?$/, '').trim(), partes = semCep.split(/\s*,\s*/);
  const rua = partes.findIndex((p) => /^\d+[\w-]*\s+\S/.test(p));
  return [...new Set([limpo, semSala, semCep, rua > 0 ? partes.slice(rua).join(', ') : '', rua > 0 ? partes.slice(0, rua).join(', ') : ''])].filter((x) => x.length > 2);
}
const caixa = (p, la, lo) => [p.lon - lo, p.lat + la, p.lon + lo, p.lat - la].map((n) => n.toFixed(4)).join();

export async function buscaLugar(texto, perto) {
  const q = { limit: '8', q: texto };
  if (perto) q.viewbox = caixa(perto, 0.25, 0.3);
  const r = perto ? await pede('search', { ...q, bounded: '1' }) : [];
  return deNominatim(r.length ? r : await pede('search', q), perto);
}
// Procura na cidade do hotel, não perto de quem busca. Hospedagem vem primeiro.
export async function buscaHotel(texto, cidade) {
  const c = CIDADES[cidade];
  for (const q of variantes(texto)) {
    const r = await pede('search', { limit: '8', q, viewbox: caixa(c, 0.4, 0.45), bounded: '1' });
    if (r.length) return deNominatim(r, null).sort((a, b) => b.hotel - a.hotel);
  }
  return [];
}
export function deReverso(j) {
  const a = j.address || {}, rua = a.road || a.pedestrian || a.footway || a.path, bairro = a.suburb || a.neighbourhood || a.city_district || a.quarter, cidade = a.city || a.town || a.village || a.municipality;
  return { rua: rua ? rua + (a.house_number ? `, ${a.house_number}` : '') : bairro || cidade || 'Sua localização', local: [...new Set([rua ? bairro : '', cidade].filter(Boolean))].join(', '), dest: j.display_name };
}
export const enderecoDe = (p) => pede('reverse', { lat: p.lat.toFixed(6), lon: p.lon.toFixed(6), zoom: '18' }).then((j) => { if (j.error) throw new Error(j.error); return deReverso(j); });
