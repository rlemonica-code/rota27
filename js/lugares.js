// Busca de lugares no OpenStreetMap (Nominatim). Só quando a pessoa manda buscar: a regra deles proíbe buscar a cada letra.
import { distancia } from './geo.js';
const RAIZ = 'https://nominatim.openstreetmap.org/search';
const espera = (ms) => new Promise((r) => setTimeout(r, ms));

export function deNominatim(j, perto) {
  return j.map((x) => {
    const partes = x.display_name.split(', '), nome = x.name || partes.slice(0, 2).join(', ');
    return { nome, dest: x.display_name, lat: +x.lat, lon: +x.lon, m: perto ? distancia(perto, { lat: +x.lat, lon: +x.lon }) : null };
  }).sort((a, b) => (a.m ?? 0) - (b.m ?? 0));
}
export async function buscaLugar(texto, perto) {
  const pede = async (soPerto) => {
    const q = new URLSearchParams({ format: 'jsonv2', limit: '8', 'accept-language': 'pt-BR', q: texto });
    if (perto) { q.set('viewbox', [perto.lon - 0.3, perto.lat + 0.25, perto.lon + 0.3, perto.lat - 0.25].map((n) => n.toFixed(4)).join()); if (soPerto) q.set('bounded', '1'); }
    const r = await fetch(`${RAIZ}?${q}`, { signal: AbortSignal.timeout(12000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return deNominatim(await r.json(), perto);
  };
  let r = perto ? await pede(true) : [];
  if (!r.length) { if (perto) await espera(1100); r = await pede(false); }
  return r;
}
