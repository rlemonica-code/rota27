// Contas de mapa e filtro do GPS. Sem dependência de tela: dá para testar no Node.

const RAD = Math.PI / 180;
const R = 6371000;

export function distancia(a, b) {
  const dLat = (b.lat - a.lat) * RAD, dLon = (b.lon - a.lon) * RAD;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export function direcao(a, b) {
  const dLon = (b.lon - a.lon) * RAD, la = a.lat * RAD, lb = b.lat * RAD;
  const y = Math.sin(dLon) * Math.cos(lb);
  const x = Math.cos(la) * Math.sin(lb) - Math.sin(la) * Math.cos(lb) * Math.cos(dLon);
  return (Math.atan2(y, x) / RAD + 360) % 360;
}

export function textoDistancia(m) {
  if (m < 1000) return `${Math.max(10, Math.round(m / 10) * 10)} m`;
  return `${(m / 1000).toFixed(m < 10000 ? 1 : 0).replace('.', ',')} km`;
}

// As ruas não são em linha reta: 1,3 é a folga usada sobre a distância direta.
export const minutosAPe = (m) => Math.max(1, Math.round((m * 1.3) / 75));

// Kalman de posição. Ruído de medida = precisão que o iPhone informa.
// Ruído de processo cresce com a velocidade, para não atrasar no carro.
export class FiltroGPS {
  constructor() { this.zera(); }
  zera() { this.p = null; this.recusas = 0; }
  passo({ lat, lon, acc, t, vel }) {
    acc = Math.max(3, acc || 30);
    if (!this.p) return this._novo(lat, lon, acc, t);
    const dt = (t - this.p.t) / 1000;
    if (dt <= 0) return this.p;
    const salto = distancia(this.p, { lat, lon }) - acc - this.p.acc;
    if (salto / dt > 70 && dt < 60) {
      // Reflexo em prédio. Três seguidos deixam de ser reflexo: a pessoa está mesmo lá.
      if (++this.recusas < 3) return this.p;
      return this._novo(lat, lon, acc, t);
    }
    this.recusas = 0;
    const v = vel > 0 ? vel : 0;
    const variancia = this.p.acc ** 2 + (v * dt) ** 2 + dt * 9;
    const k = variancia / (variancia + acc ** 2);
    this.p = {
      lat: this.p.lat + k * (lat - this.p.lat),
      lon: this.p.lon + k * (lon - this.p.lon),
      acc: Math.sqrt((1 - k) * variancia), t
    };
    return this.p;
  }
  _novo(lat, lon, acc, t) { this.recusas = 0; return (this.p = { lat, lon, acc, t }); }
}

// Chegada: dentro do raio por 15 s, com GPS bom e a partir de 45 min antes do horário.
export class DetectorChegada {
  constructor(espera = 15000) { this.espera = espera; this.desde = new Map(); }
  passo(pos, precisao, paradas, minutosAgora) {
    if (precisao > 80) { this.desde.clear(); return null; }
    let melhor = null;
    for (const p of paradas) {
      const cedo = p.inicio != null && minutosAgora < p.inicio - 45;
      const d = distancia(pos, p);
      if (cedo || d > p.r + Math.min(pos.acc, 30)) { this.desde.delete(p.id); continue; }
      if (!this.desde.has(p.id)) this.desde.set(p.id, pos.t);
      if (pos.t - this.desde.get(p.id) >= this.espera && !melhor) melhor = p;
    }
    if (melhor) this.desde.delete(melhor.id);
    return melhor;
  }
}

// Quadradinhos do mapa para guardar no iPhone.
export function quadros(pontos, anel = 1) {
  const s = new Set();
  const x = (lon, z) => Math.floor(((lon + 180) / 360) * 2 ** z);
  const y = (lat, z) => Math.floor(((1 - Math.asinh(Math.tan(lat * RAD)) / Math.PI) / 2) * 2 ** z);
  for (const p of pontos) for (let z = 0; z <= 14; z++) {
    const n = 2 ** z, cx = x(p.lon, z), cy = y(p.lat, z), a = z < 9 ? 0 : anel;
    for (let i = -a; i <= a; i++) for (let j = -a; j <= a; j++) {
      const yy = cy + j; if (yy >= 0 && yy < n) s.add(`${z}/${(cx + i + n) % n}/${yy}`);
    }
  }
  return [...s];
}

// Abre o app de mapas já com a rota. Destino em coordenadas: o endereço em texto às vezes cai no lugar errado.
// No app da Tela de Início, link https abre um navegador por cima em vez do app; por isso o esquema do próprio app.
const MODOS = { google: { pe: 'walking', trem: 'transit', carro: 'driving' }, apple: { pe: 'w', trem: 'r', carro: 'd' } };
export function linksRota(a, app, jeito) {
  const [lat, lon] = a.nav || [a.lat, a.lon], ll = `${(+lat).toFixed(6)},${(+lon).toFixed(6)}`;
  if (app === 'waze') return { app: `waze://?ll=${ll}&navigate=yes`, web: `https://waze.com/ul?ll=${ll}&navigate=yes` };
  if (app === 'apple') return { app: `maps://?daddr=${ll}&dirflg=${MODOS.apple[jeito]}`, web: `https://maps.apple.com/?daddr=${ll}&dirflg=${MODOS.apple[jeito]}` };
  return { app: `comgooglemaps://?daddr=${ll}&directionsmode=${MODOS.google[jeito]}`,
    web: `https://www.google.com/maps/dir/?api=1&destination=${ll}&travelmode=${MODOS.google[jeito]}` };
}

// Caminho pelas ruas, do servidor público do OpenStreetMap (FOSSGIS). Sem chave.
export function urlCaminho(de, para, carro) {
  const perfil = carro ? 'routed-car/route/v1/driving' : 'routed-foot/route/v1/foot';
  return `https://routing.openstreetmap.de/${perfil}/${de.lon.toFixed(5)},${de.lat.toFixed(5)};${(+para.lon).toFixed(5)},${(+para.lat).toFixed(5)}?overview=full&geometries=geojson`;
}
