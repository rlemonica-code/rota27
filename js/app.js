import * as maplibre from '../vendor/maplibre-gl.mjs';
import { distancia, direcao, textoDistancia, minutosAPe, FiltroGPS, DetectorChegada, linksRota } from './geo.js';
import { abreCofre, cofreDeBits, limpaCodigo, b64, deB64 } from './cripto.js';
import { Estado, Sync } from './sync.js';
import { baixaMapa } from './offline.js';
import { rotaRua, rotaTrem, acompanha } from './rotas.js';
import { placaPlano, painelPlano, placaGuia, painelGuia, listaPassos, agora, fuso } from './telarota.js';
import { buscaLugar, buscaHotel, enderecoDe, CIDADES } from './lugares.js';
import { BANCO } from '../config.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const min = (h) => (h ? +h.slice(0, 2) * 60 + +h.slice(3) : null);
const hora = (h) => h.replace(':', 'h');
const pinta = (el, html) => { if (el._h !== html) { el._h = html; el.innerHTML = html; } };
const MARCA = '<svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path d="M3 9l4 5 8-10"/></svg>';

const eu = JSON.parse(localStorage.getItem('eu') || '{}');
const salvaEu = () => localStorage.setItem('eu', JSON.stringify(eu));

let R, cofre, sync, S = new Estado(localStorage);
let sub = 'dias', aba = 'mapa', diaId = null, alvo = null, paradaAberta = null, seguir = true;
let pos = null, bruto = null, erroGPS = '', rumo = null, statusSync = '', baixando = null, tela = null;
let traj = null;
let procuraVersao = null;
const VERSAO = 10; // igual ao sw.js
const pares = {};
const filtro = new FiltroGPS();
const chegada = new DetectorChegada();

// ---------- tempo ----------
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const hoje = () => iso(new Date());
const minutosAgora = () => new Date().getHours() * 60 + new Date().getMinutes();
const faltam = () => Math.round((new Date(`${R.dias[0].data}T12:00`) - new Date(`${iso(new Date())}T12:00`)) / 864e5);
const dataCurta = (d) => `${d.slice(8)}/${d.slice(5, 7)}`;
const semana = (d) => new Date(`${d}T12:00`).toLocaleDateString('pt-BR', { weekday: 'long' }).replace('-feira', '');
const haQuanto = (t) => { const m = Math.round((Date.now() - t) / 60000); return m < 1 ? 'agora' : m < 60 ? `há ${m} min` : `há ${Math.round(m / 60)} h`; };

// ---------- roteiro ----------
function diaDeHoje() {
  const ds = R.dias.filter((d) => d.data === hoje());
  if (ds.length > 1) return pos ? (pos.lat < 35 ? ds[1] : ds[0]) : (minutosAgora() >= 1020 ? ds[1] : ds[0]);
  return ds[0] || (hoje() > R.dias.at(-1).data ? R.dias.at(-1) : R.dias[0]);
}
const dia = () => R.dias.find((d) => d.id === diaId) || diaDeHoje();
const ritmo = () => S.le('ritmo') || 'completo';
const paradas = (d = dia()) => (d[ritmo()] || d.completo).map((s, i) => ({ ...R.lugares[s.id], ...s, nome: s.nome || R.lugares[s.id].nome, n: i + 1, horario: s.inicio, inicio: min(s.inicio), limite: s.fim ? min(s.fim) : null }));
const feito = (id) => S.le(`ck:${id}`);
const passou = (p, folga = 0, d = dia()) => p.limite != null && d.data === hoje() && minutosAgora() > p.limite + folga;
// Próxima = depois da última visitada, pulando o que já terminou. Quem pulou uma parada não fica preso nela.
function proxima() {
  const ps = paradas(), livres = ps.slice(ps.findLastIndex((p) => feito(p.id)) + 1).filter((p) => !pulou(p.id));
  return livres.find((p) => !passou(p)) || livres[0];
}
const pulou = (id) => !feito(id) && !!S.le(`pl:${id}`);
const estadoDe = (p, prox) => (feito(p.id) ? ['feito', 'Visitado'] : pulou(p.id) ? ['pulou', 'Pulada'] : p.id === prox?.id ? ['prox', 'Próxima'] : ['', '']);
const hotel = (c) => S.le(`hotel:${c}`) || R.hoteis[c];
const horario = (p) => (p.horario ? hora(p.horario) + (p.fim ? ` até ${hora(p.fim)}` : '') : '');
const PERTO = 150000; // até aqui dá para ir por terra: vale rota e guia
const perto = (p) => !!pos && !!p && distancia(pos, p) < PERTO;
// Longe da viagem o mapa abre em você, com o seu endereço na placa. O roteiro fica a um toque.
let modoEu = false, onde = null, ondeT = 0, rascunho = null;
const emCasa = () => modoEu && !!pos && !alvo && !traj && !rascunho;
const cidadeDe = (p) => (Math.abs(p.lat - 40.75) < 0.6 && Math.abs(p.lon + 73.95) < 0.8 ? 'nyc' : Math.abs(p.lat - 28.5) < 0.9 && Math.abs(p.lon + 81.3) < 0.9 ? 'orl' : '');

// ---------- mapa ----------
let mapa, pinos = [], pinoEu, pinosGente = {}, assinatura = '';
function criaMapa() {
  const ultima = eu.gps && JSON.parse(localStorage.getItem('ultima') || 'null');
  if (ultima && !traj && !pos) modoEu = !!ultima.longe;
  try {
    mapa = new maplibre.Map({ container: 'mapa', style: 'mapa-estilo.json', center: ultima ? [ultima.lon, ultima.lat] : [-73.99, 40.74], zoom: ultima ? 15 : 12, attributionControl: false, dragRotate: false, pitchWithRotate: false });
  } catch { mapa = null; $('mapa').textContent = ''; return; }
  mapa.addControl(new maplibre.AttributionControl({ compact: true }), 'bottom-left');
  // Créditos abertos por 5 s, como pede o OpenStreetMap; depois viram o botão (i) e liberam o mapa.
  setTimeout(() => { const c = document.querySelector('.maplibregl-ctrl-attrib'); c?.classList.remove('maplibregl-compact-show'); c?.removeAttribute('open'); }, 5000);
  mapa.touchZoomRotate.disableRotation();
  mapa.on('dragstart', () => { seguir = false; foco = ''; vista = metaCam = null; $('centrar').classList.remove('on'); });
  mapa.on('zoomstart', (e) => { if (e.originalEvent) vista = metaCam = null; });
  mapa.on('moveend', confereCamera);
  mapa.on('click', (e) => { if (rascunho) pontoNoMapa(e.lngLat); });
  // Segurar o dedo no mapa escolhe aquele ponto como destino.
  let dedo = null; const solta = () => { clearTimeout(dedo); dedo = null; };
  mapa.on('touchstart', (e) => { solta(); if (e.points.length === 1 && !traj) dedo = setTimeout(() => pontoNoMapa(e.lngLat), 600); });
  for (const ev of ['touchmove', 'touchend', 'touchcancel', 'dragstart', 'zoomstart']) mapa.on(ev, solta);
  mapa.on('contextmenu', (e) => { if (!traj) pontoNoMapa(e.lngLat); });
  mapa.on('load', () => {
    mapa.addSource('rota', { type: 'geojson', data: linha([]) });
    mapa.addLayer({ id: 'rota', type: 'line', source: 'rota', layout: { 'line-cap': 'round' }, paint: { 'line-color': '#00604A', 'line-width': 6, 'line-dasharray': [0.1, 1.8] } });
    mapa.addSource('trajeto', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    const L = { 'line-cap': 'round', 'line-join': 'round' };
    mapa.addLayer({ id: 'tj-borda', type: 'line', source: 'trajeto', filter: ['!', ['get', 'pe']], layout: L, paint: { 'line-color': '#fff', 'line-width': 11 } });
    mapa.addLayer({ id: 'tj-linha', type: 'line', source: 'trajeto', filter: ['!', ['get', 'pe']], layout: L, paint: { 'line-color': ['get', 'cor'], 'line-width': 7 } });
    mapa.addLayer({ id: 'tj-pe', type: 'line', source: 'trajeto', filter: ['get', 'pe'], layout: L, paint: { 'line-color': '#1667C9', 'line-width': 7, 'line-dasharray': [0.1, 1.6] } });
    mapa.addSource('precisao', { type: 'geojson', data: linha([]) });
    mapa.addLayer({ id: 'precisao', type: 'fill', source: 'precisao', paint: { 'fill-color': '#1667C9', 'fill-opacity': 0.14 } }, 'rota');
    mapa.addSource('caminho', { type: 'geojson', data: linha([]) });
    mapa.addLayer({ id: 'caminho-borda', type: 'line', source: 'caminho', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#fff', 'line-width': 10 } });
    mapa.addLayer({ id: 'caminho', type: 'line', source: 'caminho', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#1667C9', 'line-width': 6 } });
    assinatura = ''; assinaturaTraj = ''; caminhoNoMapa = null; desenhaMapa();
  });
}
const circulo = (p, m) => { const k = m / 111320, c = Math.cos(p.lat * Math.PI / 180); return { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [Array.from({ length: 41 }, (_, i) => [p.lon + k / c * Math.cos(i * Math.PI / 20), p.lat + k * Math.sin(i * Math.PI / 20)])] } }; };
const linha = (cs) => ({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: cs } });
const el = (classe, html = '') => { const e = document.createElement('div'); e.className = classe; e.innerHTML = html; return e; };
const poe = (e, p) => new maplibre.Marker({ element: e }).setLngLat([p.lon, p.lat]).addTo(mapa);

// Toda mudança de câmera passa por aqui. Se algo corta a animação (toque, barra do navegador), a câmera termina o serviço;
// se a placa ou o painel mudam de tamanho, enquadra de novo. Para quando a pessoa mexe no mapa.
let vista = null, moldeVista = '', metaCam = null;
const molde = () => [$('mapa').clientWidth, $('mapa').clientHeight, Math.round($('placa').getBoundingClientRect().bottom), $('painel').offsetHeight].join();
function cabe(pontos, maxZoom = 16, lado = 80) {
  const b = new maplibre.LngLatBounds(); for (const p of pontos) b.extend([p.lon, p.lat]);
  const topo = $('placa').getBoundingClientRect().bottom + 28, painel = $('painel').offsetHeight;
  const base = painel + (!traj && $('mapa').clientHeight - topo - painel > 160 ? 95 : 30); // acima dos botões Buscar e Onde estou, se couber
  const cam = mapa.cameraForBounds(b, { padding: { top: topo, bottom: base, left: lado, right: lado }, maxZoom });
  metaCam = cam ? { center: cam.center, zoom: cam.zoom } : { center: b.getCenter(), zoom: 13 };
  const longe = distancia(coord(mapa.getCenter()), coord(maplibre.LngLat.convert(metaCam.center))) > 30000;
  mapa.easeTo({ ...metaCam, duration: longe ? 0 : 600 });
}
const coord = (l) => ({ lat: l.lat, lon: l.lng });
function mostra(f) { if (!mapa) return; seguir = false; vista = f; moldeVista = molde(); f(); }
const meio = () => ($('placa').getBoundingClientRect().bottom + 20 - $('painel').offsetHeight) / 2;
function confereCamera(e) {
  if (e.originalEvent) return;
  if (metaCam) { const m = metaCam, a = mapa.project(m.center), b = mapa.project(mapa.getCenter()); metaCam = null; if (Math.abs(mapa.getZoom() - m.zoom) > 0.05 || Math.hypot(a.x - b.x, a.y - b.y) > 6) mapa.jumpTo(m); return; }
  if (seguir && pos && camPos) { const a = mapa.project([pos.lon, pos.lat]), c = $('mapa'); if (Math.hypot(a.x - c.clientWidth / 2, a.y - c.clientHeight / 2 - meio()) > 12) camPos = ''; }
}
const enquadra = () => mostra(() => cabe(paradas(), 15, 85));

function desenhaMapa() {
  $('centrar').classList.toggle('on', seguir && !!pos); $('centrar').setAttribute('aria-pressed', seguir && !!pos);
  document.documentElement.style.setProperty('--painel', `${$('painel').offsetHeight}px`);
  if (!mapa) return;
  desenhaTraj();
  if (vista && molde() !== moldeVista) { moldeVista = molde(); vista(); }
  const d = dia(), ps = paradas(), prox = proxima(), hs = Object.keys(CIDADES).map(hotel).filter(Boolean), carro = S.le('carro'), enc = S.le('encontro');
  const nova = JSON.stringify([d.id, ritmo(), ps.map((p) => estadoDe(p, prox)[0]), prox?.id, hs, carro, enc, alvo?.solto && [alvo.lat, alvo.lon]]);
  if (nova !== assinatura) {
    const mudouDia = assinatura.slice(0, 12) !== nova.slice(0, 12);
    assinatura = nova;
    pinos.forEach((p) => p.remove()); pinos = [];
    for (const p of ps) {
      const e = document.createElement('button');
      e.className = `num pino ${estadoDe(p, prox)[0]}`;
      e.textContent = p.n; e.setAttribute('aria-label', p.nome); e.dataset.a = 'abre'; e.dataset.id = p.id;
      pinos.push(poe(e, p));
    }
    for (const h of hs) pinos.push(poe(el('casa', 'Hotel'), h));
    if (carro) pinos.push(poe(el('casa carro', 'P'), carro));
    if (alvo?.solto) pinos.push(poe(el('casa destino', 'Destino'), alvo));
    if (enc) pinos.push(poe(el('casa enc', 'Encontro'), enc));
    mapa.getSource('rota')?.setData(linha(ps.length > 1 ? ps.map((p) => [p.lon, p.lat]) : []));
    if (mudouDia && !modoEu && !(seguir && perto(ps[0])) && !traj && !foco && !alvo && !rascunho) { const s = seguir; enquadra(); if (!pos) seguir = s; }
  }
  const c = caminhoAtual();
  if (c !== caminhoNoMapa && mapa.getSource('caminho')) { caminhoNoMapa = c; mapa.getSource('caminho').setData(linha(c ? c.pontos.map((p) => [p.lon, p.lat]) : [])); }
  if (pos) {
    pinoEu ||= poe(el('gente', '<span class="cone" hidden></span>'), pos);
    pinoEu.setLngLat([pos.lon, pos.lat]);
    const cone = pinoEu.getElement().firstChild;
    cone.hidden = rumo == null; cone.style.transform = `rotate(${rumo || 0}deg)`;
    const pr = `${pos.lat},${pos.lon},${bruto.acc}`;
    if (pr !== precisaoNoMapa && mapa.getSource('precisao')) { precisaoNoMapa = pr; mapa.getSource('precisao').setData(circulo(pos, Math.min(bruto.acc, 3000))); }
    if (seguir) camera(c);
  }
  for (const id of new Set([...Object.keys(pinosGente), ...Object.keys(pares)])) {
    const p = pares[id];
    if (!p) { pinosGente[id]?.remove(); delete pinosGente[id]; continue; }
    pinosGente[id] ||= poe(el('gente par', esc(p.nome[0] || '?')), p);
    pinosGente[id].setLngLat([p.lon, p.lat]);
    pinosGente[id].getElement().classList.toggle('velho', Date.now() - p.t > 6e5);
  }
}

// Segue a pessoa sem brigar com o zoom dela: só mexe no zoom quando começa a seguir ou muda de etapa.
let foco = '', camChave = '', camPos = '', caminhoNoMapa = null, precisaoNoMapa = '';
function camera(c) {
  if (!traj && !foco && c && c.dist > 150) { // abriu perto do destino: mostra você e o caminho, uma vez por caminho
    if (camChave === `c${c.para}`) return; camChave = `c${c.para}`; camPos = '';
    return cabe([pos, ...c.pontos], 17, 65);
  }
  const chave = traj?.guia ? `g${traj.inicio}:${traj.trecho}` : `e${foco}`, aqui = `${pos.lat.toFixed(5)},${pos.lon.toFixed(5)},${molde()}`;
  if (chave === camChave && aqui === camPos) return;
  metaCam = vista = null;
  const longe = distancia(coord(mapa.getCenter()), pos) > 30000;
  const op = { center: [pos.lon, pos.lat], duration: longe ? 0 : 600, offset: [0, meio()] }; // offset, não padding: o padding fica preso no mapa e estraga os próximos enquadramentos
  if (chave !== camChave) op.zoom = traj?.guia ? { pe: 16.5, carro: 15.5 }[traj.rota.trechos[traj.trecho].tipo] || 13.5 : 16;
  camChave = chave; camPos = aqui; mapa.easeTo(op);
}
async function pontoNoMapa(l) {
  navigator.vibrate?.(30);
  const p = alvo = { nome: 'Ponto no mapa', lat: +l.lat.toFixed(6), lon: +l.lng.toFixed(6), k: 'busca', solto: true, ponto: true, extra: 'Ponto que você marcou' }; render();
  try { const e = await enderecoDe(p); p.dest = e.dest; if (alvo === p) render(); } catch { /* fica só o ponto */ }
}
// Lê o endereço de onde a pessoa está, só com o app na tela e sem repetir à toa.
async function pedeEndereco() {
  if (!emCasa() || document.hidden || !navigator.onLine || (onde && distancia(onde, pos) < 60) || Date.now() - ondeT < 30000) return;
  ondeT = Date.now(); const p = { lat: pos.lat, lon: pos.lon };
  try { onde = { ...p, ...(await enderecoDe(p)) }; } catch { return; } render();
}

// ---------- telas ----------
function alvoAtual() {
  if (alvo?.par) { const p = pares[alvo.par]; if (p) return { ...p, nome: p.nome, dest: null, extra: `Posição de ${haQuanto(p.t)}` }; alvo = null; }
  return alvo || proxima();
}

const ICONE = {
  hotel: '<path d="M3 19V6M3 15h18v4M21 15v-2a4 4 0 0 0-4-4h-7v6"/><circle cx="6.5" cy="11" r="1.6"/>',
  carro: '<path d="M4 16v-4l2-5h12l2 5v4zM4 12h16M6 16v2.5M18 16v2.5"/>',
  encontro: '<path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.4"/>',
  tudo: '<circle cx="5" cy="18" r="2.2"/><circle cx="19" cy="6" r="2.2"/><path d="M7 17c6-1 1-8 9.8-10.3"/>'
};
const atalho = (a, k, t) => `<button data-a="${a}" data-k="${k}"><svg viewBox="0 0 24 24" aria-hidden="true">${ICONE[k]}</svg>${t}</button>`;
const NOMES = { google: 'Google Maps', apple: 'Mapas da Apple', waze: 'Waze' };

function linhaGPS() {
  const velho = pos && Date.now() - ultimoFix > 60000;
  return !eu.gps ? '<div class="gps"><span>Ligue o GPS para ver onde você está e ser guiado.</span><button class="bt v" data-a="ligarGPS">Ligar GPS</button></div>'
    : erroGPS ? `<div class="gps"><span>${esc(erroGPS)}</span><button class="bt v" data-a="ligarGPS">Tentar de novo</button></div>`
      : `<button class="sinal ${!pos || velho ? 'fraco' : ''}" data-a="centrar"><i></i>${!pos ? 'Procurando o sinal do GPS' : velho ? `Última posição ${haQuanto(ultimoFix)}` : `GPS ligado, precisão de ${textoDistancia(bruto.acc)}${bruto.acc > 150 ? '. Sinal fraco' : ''}`}</button>`;
}
const atalhosGente = () => [...Object.entries(pares).filter(([, p]) => Date.now() - p.t < 432e5).map(([id, p]) => `<button data-a="par" data-id="${esc(id)}"><span class="ini" aria-hidden="true">${esc(p.nome[0] || '?')}</span>${esc(p.nome)}${pos ? ` ${textoDistancia(distancia(pos, p))}` : ''}</button>`)];
const ende = (p) => (p.dest?.startsWith(`${p.nome}, `) ? p.dest.slice(p.nome.length + 2) : p.dest || '');
const atalhosHTML = (l) => (l.length ? `<div class="atalhos">${l.join('')}</div>` : '');
function telaEu() {
  pedeEndereco();
  const novo = onde && distancia(onde, pos) < 250 ? onde : null, f = faltam();
  pinta($('placa'), `<div class="guia">Você está aqui${navigator.onLine ? '' : '. Sem internet'}</div><div class="chapa"><div><div style="flex:1;min-width:0"><h1>${esc(novo?.rua || 'Sua localização')}</h1><p>${esc(novo ? novo.local : navigator.onLine ? 'Lendo o endereço' : 'O endereço aparece quando a internet voltar')}</p></div></div></div>`);
  pinta($('painel'), `${linhaGPS()}${f > 0 ? `<p>Faltam ${f} dias para a viagem.</p>` : ''}<div class="linha"><button class="bt p" data-a="hoteis">Hotéis</button><button class="bt c" data-a="tudo">Ver a viagem</button></div>${atalhosHTML(atalhosGente())}`);
}
function telaMarcar() {
  pinta($('placa'), `<div class="guia">Hotel em ${CIDADES[rascunho.c].nome}</div><div class="chapa"><div><div style="flex:1"><h1>Toque onde fica o hotel</h1><p>Aproxime o mapa para acertar a rua</p></div><button class="fecha" data-a="largaAlvo" aria-label="Cancelar">×</button></div></div>`);
  pinta($('painel'), `<p>${rascunho.texto ? `Procurando: ${esc(rascunho.texto)}` : 'Você confirma antes de salvar.'}</p><div class="linha"><button class="bt c" data-a="mudaHotel" data-k="${rascunho.c}">Voltar para a busca</button></div>`);
}
function telaMapa() {
  document.body.classList.toggle('guiando', !!traj?.guia); document.body.classList.toggle('planejando', !!traj && !traj.guia);
  if (traj) { fuso(traj.previa || traj.cidade ? 'America/New_York' : undefined); pinta($('placa'), traj.guia ? placaGuia(traj) : placaPlano(traj)); return pinta($('painel'), traj.guia ? painelGuia(traj, eu.voz !== false) : painelPlano(traj)); }
  if (rascunho && !alvo) return telaMarcar();
  if (emCasa()) return telaEu();
  const d = dia(), a = alvoAtual(), prox = !alvo && a;
  const reta = a && pos ? distancia(pos, a) : null, dist = reta != null && reta < PERTO ? reta : null;
  let info = 'Todas as paradas feitas';
  const c = caminhoAtual(), onde = reta != null ? `a ${textoDistancia(reta)} de você` : eu.gps ? 'procurando o GPS' : 'GPS desligado';
  if (a) info = dist == null ? (faltam() > 0 && !alvo ? `Faltam ${faltam()} dias, ${onde}` : onde[0].toUpperCase() + onde.slice(1))
    : dist < (a.r || 40) ? 'Você está aqui'
      : c ? `${textoDistancia(c.dist)}, uns ${duracao(Math.max(1, Math.round(c.dur / 60)))} ${c.modo === 'carro' ? 'de carro' : 'a pé'}`
        : textoDistancia(dist) + (dist < 3000 ? `, uns ${minutosAPe(dist)} min a pé` : ' em linha reta');
  if (dist != null && dist >= (a.r || 40)) buscaCaminho(a);
  const giro = dist == null ? 0 : direcao(pos, a) - (rumo ?? 0);
  const miolo = `<h1>${esc(a ? a.nome : 'Dia completo')}</h1><p>${esc(info)}</p>`;
  pinta($('placa'), `<div class="guia">${alvo ? (alvo.k === 'hotel' ? esc(alvo.extra) : 'Destino') : `Dia ${d.n}, ${semana(d.data)} ${dataCurta(d.data)}`}${navigator.onLine ? '' : '. Sem internet'}</div>
    <div class="chapa"><div>${dist == null ? '' : `<svg width="42" height="50" viewBox="0 0 46 54" aria-hidden="true" style="transform:rotate(${Math.round(giro)}deg)"><path d="M23 52V10M6 26L23 7l17 19" fill="none" stroke="#fff" stroke-width="8"/></svg>`}
    ${prox ? `<button class="vai" data-a="abre" data-id="${prox.id}" aria-label="Ver detalhes: ${esc(prox.nome)}, ${esc(info)}">${miolo}</button>` : `<div style="flex:1">${miolo}</div>`}${alvo ? '<button class="fecha" data-a="largaAlvo" aria-label="Voltar ao roteiro">×</button>' : ''}</div></div>`);

  const atraso = prox && d.data === hoje() && prox.inicio != null ? minutosAgora() - prox.inicio : null;
  const estado = atraso == null ? '' : atraso > 15 ? `<span class="mal">Atraso de ${duracao(atraso)}</span>` : '<span class="ok">No horário</span>';
  const sinal = linhaGPS();
  const leva = '<button class="bt p" data-a="leva">Me leva</button>';
  const atalhos = [
    ...atalhosGente(),
    atalho('hotel', 'hotel', hotel(d.cidade) && pos && cidadeDe(pos) === d.cidade ? 'Hotel' : 'Hotéis'),
    d.modo === 'carro' && atalho('carro', 'carro', S.le('carro') ? 'Meu carro' : 'Salvar vaga'),
    BANCO && atalho('encontro', 'encontro', 'Encontro'),
    atalho('tudo', 'tudo', 'Ver o dia')
  ].filter(Boolean).join('');
  const corpo = prox
    ? `<div class="entre"><strong>${esc(horario(prox) || prox.como)}</strong>${estado}</div><p>${esc(prox.horario ? prox.como : '')}</p><div class="linha">${leva}${dist == null && faltam() > 0 ? `<button class="bt c" data-a="abre" data-id="${prox.id}">Detalhes</button>` : `<button class="bt c" data-a="cheguei" data-id="${prox.id}">Cheguei</button>`}</div>`
    : a ? `<div class="entre"><strong>${esc(a.extra || 'Destino escolhido')}</strong></div><p>${esc(ende(a))}</p><div class="linha">${leva}${alvo.k === 'busca' && cidadeDe(a) ? '<button class="bt c" data-a="ehHotel">É meu hotel</button>' : alvo.k === 'hotel' ? `<button class="bt c" data-a="mudaHotel" data-k="${alvo.cidade}">Mudar hotel</button>` : S.le(alvo.apaga) ? `<button class="bt c" data-a="apaga" data-k="${alvo.apaga}">Apagar</button>` : ''}</div>`
      : `<p>${'Bom descanso. O próximo dia já está no roteiro.'}</p><div class="linha"><button class="bt p" data-a="proximoDia">Ver o próximo dia</button></div>`;
  pinta($('painel'), `${sinal}${corpo}<div class="atalhos">${atalhos}</div>`);
}
const duracao = (m) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}`);

function telaDia() {
  const d = dia(), i = R.dias.indexOf(d), prox = proxima();
  const seta = (r) => `<svg width="26" height="26" viewBox="0 0 24 24" aria-hidden="true"><path d="M15 4l-8 8 8 8" fill="none" stroke="currentColor" stroke-width="3.4" transform="rotate(${r} 12 12)"/></svg>`;
  pinta($('dia'), `<div class="topo"><div class="miolo"><div class="passa"><button data-a="passa" data-n="-1" aria-label="Dia anterior" ${i ? '' : 'disabled'}>${seta(0)}</button><span style="text-align:center">${d.cidade === 'nyc' ? 'Nova York' : 'Orlando'}, ${semana(d.data)} ${dataCurta(d.data)}</span><button data-a="passa" data-n="1" aria-label="Próximo dia" ${i < R.dias.length - 1 ? '' : 'disabled'}>${seta(180)}</button></div>
    <h1>Dia ${d.n}: ${esc(d.titulo)}</h1>${d.tranquilo ? `<div class="dupla">${[['completo', 'Ritmo completo'], ['tranquilo', 'Ritmo tranquilo']].map(([k, t]) => `<button data-a="ritmo" data-k="${k}" aria-pressed="${ritmo() === k}">${t}</button>`).join('')}</div>` : ''}</div></div>
    <div class="miolo">${d !== diaDeHoje() && faltam() <= 0 ? '<button class="bt v" style="width:100%;margin-bottom:18px" data-a="voltaHoje">Voltar para hoje</button>' : ''}<ol class="lista">${paradas(d).map((p) => { const [c, t] = estadoDe(p, prox), nota = S.le(`nt:${p.id}`); return `<li><button data-a="abre" data-id="${p.id}" class="${c === 'pulou' ? 'pulada' : ''}"><span class="num ${c}">${p.n}</span><span class="t"><span class="entre"><span>${esc(horario(p) || 'Sem hora marcada')}</span><span class="${c === 'pulou' ? '' : 'ok'}">${t}</span></span><strong>${esc(p.nome)}</strong><small>${esc(p.como)}</small>${nota ? `<small class="recado"><b>Anotação:</b> ${esc(nota.txt)}</small>` : ''}</span></button></li>`; }).join('')}</ol></div>`);
}

function telaViagem() {
  const todas = new Set(R.dias.flatMap((d) => paradas(d).map((p) => p.id)));
  const n = [...todas].filter(feito).length, f = faltam();
  const cidade = (c, nome, cls) => { const ds = R.dias.filter((d) => d.cidade === c);
    return `<div class="faixa ${cls}"><h2>${nome}</h2><span>${dataCurta(ds[0].data)} a ${dataCurta(ds.at(-1).data)}</span></div><button class="item" data-a="mudaHotel" data-k="${c}"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${ICONE.hotel}</svg><span><strong>${esc(hotel(c)?.nome || 'Colocar o hotel')}</strong><small style="display:block">${esc(hotel(c) ? ende(hotel(c)) || 'Ponto marcado no mapa' : 'Nome ou endereço')}</small></span><small>${hotel(c) ? 'Mudar' : ''}</small></button>${ds.map((d) => { const ps = paradas(d), k = ps.filter((p) => feito(p.id)).length;
      return `<button class="item ${d.data === hoje() ? 'hoje' : ''}" data-a="vaiDia" data-id="${d.id}"><b>${d.n}</b><span>${esc(d.titulo)}</span><small>${k ? `${k} de ${ps.length}` : `${semana(d.data).slice(0, 3)} ${dataCurta(d.data)}`}</small></button>`; }).join('')}`; };
  const agora = iso(new Date());
  const res = R.reservas.map((r) => { const ok = !!S.le(`res:${r.id}`);
    const nota = ok ? 'Feito' : !r.de ? '' : agora > r.ate ? 'Prazo ideal passou' : agora >= r.de ? `Comprar até ${dataCurta(r.ate)}` : `Comprar de ${dataCurta(r.de)} a ${dataCurta(r.ate)}`;
    return `<div class="item"><button class="linha" style="align-items:center;flex:1;text-align:left;min-height:44px;font-weight:600" data-a="marca" data-k="res:${r.id}" aria-pressed="${ok}"><span class="quadro">${MARCA}</span><span>${esc(r.nome)}<small style="display:block">${nota}</small></span></button>${r.site ? `<a href="${esc(r.site)}" target="_blank" rel="noopener" style="padding:12px 0 12px 14px;min-width:46px">Site</a>` : ''}</div>`; }).join('');
  const liga = (k, t, on, nota) => `<button class="item" data-a="liga" data-k="${k}" aria-pressed="${!!on}"><span class="quadro" style="flex:none">${MARCA}</span><span>${t}<small style="display:block">${nota}</small></span></button>`;
  const mapaBt = (c, nome) => `<button class="bt c" data-a="baixa" data-k="${c}" ${baixando ? 'disabled' : ''}>${baixando?.c === c ? `${Math.round(baixando.p * 100)}%` : eu[`mapa_${c}`] ? `${nome} salvo` : `Baixar ${nome}`}</button>`;
  const partes = { dias: () => cidade('nyc', 'Nova York', '') + cidade('orl', 'Orlando', 'am'), reservas: () => `<div style="margin-top:14px">${res}</div>`, ajustes: () => `<section class="sec"><h2>Nós dois</h2>${BANCO ? `<p class="nota" style="margin:0 0 6px">Sincronização: ${esc(statusSync || 'desligada')}</p>${liga('compartilha', 'Mostrar minha posição', eu.compartilha, 'Só enquanto o app está aberto na tela')}` : '<p>A sincronização ainda não foi ligada. Por enquanto, tudo fica só neste iPhone.</p>'}</section>
    <section class="sec"><h2>Mapa sem internet</h2><div class="linha">${mapaBt('nyc', 'Nova York')}${mapaBt('orl', 'Orlando')}</div><p class="nota">Baixe no Wi-Fi, até 50 MB por cidade.</p></section>
    <section class="sec"><h2>Ajustes</h2>${liga('acesa', 'Manter a tela acesa', eu.acesa, 'Gasta mais bateria')}</section>
    <section class="sec"><h2>Tamanho da letra</h2><div class="dupla" style="--n:3">${[[0, 'Do iPhone'], [1.15, 'Grande'], [1.3, 'Maior']].map(([v, t]) => `<button data-a="letra" data-k="${v}" aria-pressed="${(eu.letra || 0) === v}">${t}</button>`).join('')}</div></section>
    <section class="sec"><h2>Emergência nos EUA</h2><a class="bt c" href="tel:911">Ligar para 911</a><p class="nota">Polícia, bombeiros e ambulância. Só para emergência de verdade.</p></section>
    <section class="sec"><h2>De onde vêm as rotas</h2><p class="nota">Ruas: <a href="https://routing.openstreetmap.de/about.html" target="_blank" rel="noopener">OSRM da FOSSGIS</a>, dados do <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> (<a href="https://www.openstreetmap.org/fixthemap" target="_blank" rel="noopener">corrigir o mapa</a>). Busca: Nominatim. Metrô e ônibus: <a href="https://transitous.org/sources/" target="_blank" rel="noopener">Transitous</a>. Para ler seu endereço, buscar e traçar rota, a sua posição e o destino vão para esses serviços. <a href="https://github.com/rlemonica-code/rota27" target="_blank" rel="noopener">Código e contato</a>.</p></section>
    <section class="sec"><h2>Versão ${VERSAO}</h2><button class="bt c" style="width:100%" data-a="versao">Procurar atualização</button></section>
    <section class="sec"><button class="item" data-a="sair"><span>Sair deste iPhone</span></button></section>` };
  const falta = R.reservas.filter((r) => !S.le(`res:${r.id}`)).length;
  pinta($('viagem'), `<div class="miolo" style="padding-top:calc(var(--topo) + 20px)"><h1 class="grande">${f > 0 ? `Faltam ${f} dias` : 'Boa viagem'}</h1><p class="nota">${n} de ${todas.size} paradas carimbadas</p>
    <div class="dupla seg" style="--n:3">${[['dias', 'Dias'], ['reservas', falta ? `Reservas (${falta})` : 'Reservas'], ['ajustes', 'Ajustes']].map(([k, t]) => `<button data-a="sub" data-k="${k}" aria-pressed="${sub === k}">${t}</button>`).join('')}</div>
    ${partes[sub]()}</div>`);
}

function telaParada() {
  const caixa = $('parada');
  caixa.hidden = !paradaAberta;
  if (!paradaAberta) return;
  const d = R.dias.find((x) => paradas(x).some((p) => p.id === paradaAberta.id)) || dia();
  const p = paradas(d).find((x) => x.id === paradaAberta.id), ok = feito(p.id);
  pinta(caixa, `<div class="miolo"><div><strong style="font-weight:600;font-size:1.062rem">${paradaAberta.chegou ? 'Você chegou. ' : ''}Dia ${d.n}, parada ${p.n}</strong><h1>${esc(p.nome)}</h1><p style="margin-top:6px">${esc([horario(p), p.como].filter(Boolean).join('. '))}</p></div>
    ${p.dica ? `<div class="papel">${p.titulo ? `<h2>${esc(p.titulo)}</h2>` : ''}<p>${esc(p.dica)}</p>${p.site ? `<a href="${esc(p.site)}" target="_blank" rel="noopener" style="display:inline-block;padding:10px 0 0;font-weight:700">Abrir site oficial</a>` : ''}</div>` : p.site ? `<div class="papel"><a href="${esc(p.site)}" target="_blank" rel="noopener" style="font-weight:700">Abrir site oficial</a></div>` : ''}
    ${p.frase ? `<div class="frase"><span style="font-weight:600">Mostre ou toque para ouvir</span><p lang="en">${esc(p.frase[0])}</p><div><span>${esc(p.frase[1])}</span><button class="ouvir" data-a="ouvir" data-t="${esc(p.frase[0])}" aria-label="Ouvir a frase em inglês"><svg width="26" height="26" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M4 9v6h4l5 4V5L8 9zM16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11"/></svg></button></div></div>` : ''}
    ${p.missoes ? `<div><h2 style="font-size:1.25rem">Missões daqui</h2>${p.missoes.map((m, i) => `<button class="missao" data-a="marca" data-k="ms:${p.id}:${i}" aria-pressed="${!!S.le(`ms:${p.id}:${i}`)}"><span class="quadro">${MARCA}</span>${esc(m)}</button>`).join('')}</div>` : ''}
    <div class="copia"><span>${esc(p.dest)}</span><button data-a="copia" data-t="${esc(p.dest)}">Copiar</button></div>
    <div><h2 style="font-size:1.25rem">Anotação de vocês</h2>${S.le(`nt:${p.id}`) ? `<p class="recado" style="margin:4px 0">${esc(S.le(`nt:${p.id}`).txt)}</p>` : ''}<button data-a="nota" data-id="${p.id}" style="min-height:44px;text-decoration:underline">${S.le(`nt:${p.id}`) ? 'Mudar anotação' : 'Anotar reserva ou lembrete'}</button></div>
    <div class="fim">${ok ? `<p style="font-weight:600">Carimbado por ${esc(ok.por)} às ${esc(ok.h)}</p><button class="bt v" data-a="fechaParada">${paradaAberta.chegou && proxima() ? 'Ir para a próxima' : 'Fechar'}</button><button class="bt c" data-a="descarimba" data-id="${p.id}">Desfazer carimbo</button>`
      : `<button class="bt v" data-a="cheguei" data-id="${p.id}">Carimbar parada</button><div class="linha"><button class="bt c" data-a="pula" data-id="${p.id}">${pulou(p.id) ? 'Não pular mais' : 'Pular'}</button><button class="bt c" data-a="fechaParada">Voltar</button></div>`}</div></div>`);
  if (caixa._foco !== paradaAberta) { caixa._foco = paradaAberta; caixa.scrollTop = 0; const h = caixa.querySelector('h1'); h.tabIndex = -1; h.style.outline = 'none'; h.focus({ preventScroll: true }); }
}

function render() {
  if (!R) return;
  pinta($('abas'), [['mapa', 'Mapa'], ['dia', 'Dia'], ['viagem', 'Viagem']].map(([k, t]) => `<button data-a="aba" data-k="${k}" ${aba === k ? 'aria-current="page"' : ''}>${t}</button>`).join(''));
  $('dia').hidden = aba !== 'dia'; $('viagem').hidden = aba !== 'viagem';
  telaMapa(); if (aba === 'dia') telaDia(); if (aba === 'viagem') telaViagem(); telaParada(); desenhaMapa();
}

let relogioAviso;
function avisa(t) { const a = $('aviso'); a.textContent = t; a.classList.add('on'); clearTimeout(relogioAviso); relogioAviso = setTimeout(() => a.classList.remove('on'), 3200); }

// ---------- levar até lá ----------
let jeito = null;
// Abre o app de mapas instalado. Se ele não abrir em 1,5 s (app não instalado), vai pela versão web.
function linkApp(a, app, j, cls, texto, extra = '') {
  const l = linksRota(a, app, j);
  return `<a class="${cls}" href="${esc(l.app)}" data-web="${esc(l.web)}" ${extra}>${texto}</a>`;
}
document.addEventListener('click', (ev) => {
  const l = ev.target.closest('a[data-web]'); if (!l) return;
  const web = l.dataset.web, t = setTimeout(() => { if (!document.hidden) location.href = web; }, 1500);
  document.addEventListener('visibilitychange', () => clearTimeout(t), { once: true });
}, true);

// ---------- caminho pelas ruas ----------
let caminho = null, buscando = false;
const chaveDe = (a) => `${a.lat},${a.lon}`;
const caminhoAtual = () => { if (traj) return null; const a = alvoAtual(); return caminho?.pontos && a && caminho.para === chaveDe(a) && pos && distancia(pos, caminho.de) < 80 ? caminho : null; };
async function buscaCaminho(a) {
  if (buscando || !navigator.onLine || !pos) return;
  const para = chaveDe(a), d = distancia(pos, a), modo = d < 3000 || (d < 8000 && dia().modo === 'pe' && !alvo) ? 'pe' : 'carro';
  if (caminho?.para === para && Date.now() - caminho.t < (caminho.pontos ? 180000 : 60000) && distancia(pos, caminho.de) < 40) return;
  buscando = true; const de = { lat: pos.lat, lon: pos.lon };
  try { const r = await rotaRua(de, modo === 'carro' && a.nav ? { lat: a.nav[0], lon: a.nav[1] } : a, modo); caminho = { para, de, modo, t: Date.now(), pontos: r.trechos[0].pontos, dist: r.dist, dur: r.dur }; }
  catch { caminho = { para, de, t: Date.now() }; }
  buscando = false; render();
}
function folha(html, cheia) { $('folha').classList.toggle('cheia', !!cheia); $('folha').innerHTML = html; if (!$('folha').open) $('folha').showModal(); }
function folhaLeva() {
  const a = traj?.para || alvoAtual(); if (!a) return;
  jeito ||= traj && traj.modo !== 'uber' ? traj.modo : dia().modo;
  const op = (app, c) => linkApp(a, app, jeito, `bt ${c}`, NOMES[app], `data-a="usaNav" data-k="${app}"`);
  folha(`<h2>Ir para ${esc(a.nome)}</h2><div class="dupla" style="--n:3">${[['pe', 'A pé'], ['trem', 'Transporte'], ['carro', 'Carro']].map(([k, t]) => `<button data-a="jeito" data-k="${k}" aria-pressed="${jeito === k}">${t}</button>`).join('')}</div>
    <div class="pilha">${op('google', 'p')}${op('apple', 'c')}${jeito === 'carro' ? op('waze', 'c') : ''}
    <button class="bt" data-a="fechaFolha">Cancelar</button></div>`);
}

// ---------- rota dentro do app ----------
const escolhida = (T = traj) => T.rota || (T.modo === 'trem' ? T.op.trem?.[T.i] : T.op[T.modo]);
const RESERVA = { nyc: (d) => (d.n === 1 ? { nome: 'Aeroporto JFK', lat: 40.6447, lon: -73.7823 } : { nome: 'Times Square', lat: 40.75715, lon: -73.98593 }) };

function origem(d, a) {
  if (perto(a)) return { nome: 'Onde você está', lat: pos.lat, lon: pos.lon, real: true };
  const ps = paradas(d), i = ps.findIndex((p) => p.id === a.id), h = hotel(d.cidade);
  if (i > 0) return ps[i - 1];
  if (a.solto) return ps[0];
  if (h && a.k !== 'hotel') return { ...h, nome: h.nome || 'Hotel' };
  return RESERVA[d.cidade]?.(d) || ps[0];
}
function abrePlano() {
  const a = alvoAtual(); if (!a) return;
  const d = dia(), de = origem(d, a), reta = distancia(de, a);
  const [cLat, cLon] = a.nav || [a.lat, a.lon];
  traj = { para: a, carroPara: { ...a, lat: cLat, lon: cLon }, de, reta, cidade: cidadeDe(a), longeAPe: reta > 8000, op: {}, erro: {}, i: 0, trecho: 0, soOnibus: !!eu.soOnibus, previa: !de.real,
    modo: reta < 1500 ? 'pe' : cidadeDe(a) === 'nyc' ? 'trem' : 'carro' };
  const T = traj;
  busca(T, T.modo).then(() => { for (const m of ['trem', 'pe', 'carro']) if (T === traj && !T.guia) busca(T, m); });
}
async function busca(T, m) {
  if (m === 'uber' || T.op[m] || T.erro[m] || (m === 'pe' && T.longeAPe) || T[`indo_${m}`]) return;
  T[`indo_${m}`] = true; const bus = T.soOnibus;
  try {
    const amanha = new Date(Date.now() + 864e5); amanha.setUTCHours(15, 0, 0, 0);
    const r = m === 'trem' ? await rotaTrem(T.de, T.para, { soOnibus: bus, quando: T.previa ? amanha : null }) : await rotaRua(T.de, m === 'carro' ? T.carroPara : T.para, m);
    T[`indo_${m}`] = false;
    if (m === 'trem' && bus !== T.soOnibus) return busca(T, m);
    if (m === 'trem' && !r.length) { T.erro.trem = 'vazio'; if (T.modo === 'trem' && !T.escolheu) { T.modo = 'carro'; if (T === traj) avisa('Sem metrô ou ônibus bom neste trecho. Mostrando de carro.'); } } else T.op[m] = r;
  } catch (e) { T[`indo_${m}`] = false; T.erro[m] = /sem rota|HTTP 4/.test(e.message) ? 'vazio' : 'rede'; }
  if (T !== traj) return;
  render(); if (m === T.modo && !T.guia) mostraTraj();
}
function mostraTraj() {
  const r = traj && escolhida(); render();
  if (!r || !mapa) return;
  mostra(() => cabe(r.trechos.flatMap((t) => t.pontos), 16, 45));
}
function comecaRota() {
  const r = escolhida(); if (!r) return;
  if (!traj.de.real) return avisa('O guia liga quando você estiver na cidade.');
  Object.assign(traj, { rota: r, guia: true, trecho: 0, a: null, falado: '', inicio: Date.now() });
  seguir = true; pedeBussola(); acesaNaRota(true); guardaRota(); segueRota(); narra();
}
function encerraRota(chegou) {
  if (traj?.guia) { if (!chegou) speechSynthesis?.cancel(); acesaNaRota(false); }
  traj = null; localStorage.removeItem('trajeto'); camChave = ''; seguir = perto(alvoAtual()); foco = ''; if (seguir) return; if (!perto(alvoAtual()) && pos && modoEu) seguir = true; else enquadra();
}
function guardaRota() { if (traj?.guia) { const { para, carroPara, de, cidade, modo, rota, trecho, inicio } = traj; localStorage.setItem('trajeto', JSON.stringify({ para, carroPara, de, cidade, modo, rota, trecho, inicio })); } }
function retomaRota() {
  const t = JSON.parse(localStorage.getItem('trajeto') || 'null');
  if (t && Date.now() - t.inicio < 108e5) traj = { ...t, guia: true, op: {}, erro: {}, falado: '' }; else localStorage.removeItem('trajeto');
}
function avancaTrecho() {
  traj.a = null; traj.falado = '';
  if (++traj.trecho >= traj.rota.trechos.length) { const { para } = traj; fala(`Você chegou. ${para.nome}`, true); if (alvo && alvo.lat === para.lat) alvo = null; encerraRota(true); return avisa(`Você chegou: ${para.nome}`); }
  guardaRota(); segueRota(); narra();
}
function segueRota() {
  if (!traj?.guia || !pos) return;
  const t = traj.rota.trechos[traj.trecho], a = (traj.a = acompanha(traj.rota, traj.trecho, pos));
  if (t.pontos.length > 1 && a.resta != null) { // seta para um ponto 30 m à frente na linha
    let s = 0; const k = t.pontos.findIndex((p, i) => i && (s += distancia(t.pontos[i - 1], p)) > a.feito + 30);
    traj.giro = direcao(pos, k < 0 ? t.destino || t.pontos.at(-1) : t.pontos[k]) - (rumo ?? 0);
  }
  if (a.acabou) return avancaTrecho();
  const rua = t.tipo === 'pe' || t.tipo === 'carro', limite = Math.max(t.tipo === 'carro' ? 60 : 45, pos.acc * 1.5);
  if (rua && a.fora > limite) { traj.foraDesde ||= Date.now(); if (Date.now() - traj.foraDesde > 12000) refazRota(); } else traj.foraDesde = null;
  narra();
}
async function refazRota() {
  const T = traj;
  if (T.recalculando || !navigator.onLine || Date.now() - (T.ultima || 0) < 25000) return;
  T.recalculando = true; T.ultima = Date.now();
  try {
    const de = { lat: pos.lat, lon: pos.lon };
    const r = T.modo === 'trem' ? (await rotaTrem(de, T.para, { soOnibus: !!eu.soOnibus }))[0] : await rotaRua(de, T.modo === 'carro' ? T.carroPara : T.para, T.modo);
    if (T === traj && r) { Object.assign(T, { rota: r, trecho: 0, a: null, falado: '', foraDesde: null }); fala('Rota recalculada'); guardaRota(); }
  } catch { /* segue com a rota antiga */ }
  T.recalculando = false; if (T === traj) { segueRota(); render(); }
}
function fala(txt) {
  if (eu.voz === false || !window.speechSynthesis) return;
  const f = new SpeechSynthesisUtterance(txt); f.lang = 'pt-BR'; speechSynthesis.speak(f);
}
function narra() {
  if (!traj?.guia) return;
  const g = agora(traj), a = traj.a, t = traj.rota.trechos[traj.trecho], perto = t.passos && a?.ate != null && a.ate < (t.tipo === 'carro' ? 180 : 35);
  const chave = `${traj.trecho}:${a?.passo ?? 0}:${perto ? 1 : 0}`;
  if (chave === traj.falado) return;
  const mesmoPasso = traj.falado.split(':').slice(0, 2).join() === chave.split(':').slice(0, 2).join();
  if (mesmoPasso && !perto) return;
  traj.falado = chave;
  fala(perto ? g.titulo : t.passos ? `${g.detalhe ? `${g.detalhe.replace(' km', ' quilômetros').replace(/ m$/, ' metros')}, ` : ''}${g.titulo}` : `${g.titulo}. ${g.linha ? g.detalhe : ''}`);
}
let telaRota = null;
async function acesaNaRota(liga) { try { if (liga) telaRota ||= await navigator.wakeLock.request('screen'); else { await telaRota?.release(); telaRota = null; } } catch { telaRota = null; } }

let assinaturaTraj = '';
function desenhaTraj() {
  if (!mapa?.getSource('trajeto')) return;
  const r = traj && escolhida(), nova = r ? `${traj.modo}${traj.i}${r.dur}${r.trechos[0].pontos[0]?.lat}` : '';
  if (nova === assinaturaTraj) return;
  assinaturaTraj = nova;
  mapa.getSource('trajeto').setData({ type: 'FeatureCollection', features: (r?.trechos || []).filter((t) => t.pontos.length > 1).map((t) => ({ ...linha(t.pontos.map((p) => [p.lon, p.lat])), properties: { pe: t.tipo === 'pe', cor: t.cor || '#1667C9' } })) });
  mapa.setLayoutProperty('rota', 'visibility', traj ? 'none' : 'visible');
}

// ---------- ações ----------
const aqui = () => ({ lat: +pos.lat.toFixed(6), lon: +pos.lon.toFixed(6), por: eu.nome });
function carimba(id, chegou) {
  const m = minutosAgora();
  S.grava(`ck:${id}`, { por: eu.nome, h: `${String(Math.floor(m / 60)).padStart(2, '0')}h${String(m % 60).padStart(2, '0')}` });
  if (traj?.para.id === id) encerraRota();
  paradaAberta = { id, chegou };
}
const soRoteiro = () => { alvo = rascunho = null; if (modoEu) { modoEu = false; seguir = false; } };
const acoes = {
  aba: (b) => { aba = b.dataset.k; }, abre: (b) => { paradaAberta = { id: b.dataset.id }; $('parada').scrollTop = 0; },
  fechaParada: () => { if (paradaAberta.chegou) aba = 'mapa'; paradaAberta = null; }, cheguei: (b) => { carimba(b.dataset.id, true); $('parada').scrollTop = 0; },
  descarimba: (b) => { S.grava(`ck:${b.dataset.id}`, null); paradaAberta = null; },
  marca: (b) => S.grava(b.dataset.k, S.le(b.dataset.k) ? null : true),
  ritmo: (b) => S.grava('ritmo', b.dataset.k),
  passa: (b) => { if (traj && !traj.guia) encerraRota(); diaId = R.dias[R.dias.indexOf(dia()) + +b.dataset.n].id; soRoteiro(); $('dia').scrollTop = 0; },
  vaiDia: (b) => { if (traj && !traj.guia) encerraRota(); diaId = b.dataset.id; soRoteiro(); aba = 'dia'; $('dia').scrollTop = 0; },
  proximoDia: () => { if (traj && !traj.guia) encerraRota(); const p = R.dias[R.dias.indexOf(dia()) + 1]; if (p) diaId = p.id; soRoteiro(); aba = 'dia'; },
  par: (b) => { alvo = { par: b.dataset.id }; mostraAlvo(pares[b.dataset.id]); },
  hotel: () => { const c = dia().cidade, p = hotel(c); if (p && pos && cidadeDe(pos) === c) return verHotel(c); folhaHoteis(); },
  hoteis: () => folhaHoteis(), mudaHotel: (b) => folhaHotel(b.dataset.k), verHotel: (b) => { $('folha').close(); verHotel(b.dataset.k); },
  apagaHotel: (b) => { S.grava(`hotel:${b.dataset.k}`, null); if (alvo?.k === 'hotel') alvo = null; folhaHoteis(); avisa('Hotel apagado'); },
  escolheHotel: (b) => { const p = achados[+b.dataset.n]; salvaHotel(b.dataset.k, p.hotel ? p : { ...p, nome: 'Hotel' }); },
  aquiHotel: (b) => { salvaHotel(b.dataset.k, { ...aqui(), nome: 'Hotel', dest: onde && distancia(onde, pos) < 60 ? onde.dest : null }); },
  marcaHotel: (b) => { const c = b.dataset.k; rascunho = { c, texto: $('q')?.value.trim() || '' }; $('folha').close(); alvo = null; modoEu = false; aba = 'mapa'; render(); mostra(() => cabe([CIDADES[c]], 12)); },
  carro: () => { const p = S.le('carro'); if (p) return miraEm('carro', p, 'Meu carro');
    if (!pos) return avisa('Ligue o GPS. Quando estacionar, toque aqui para salvar a vaga.');
    S.grava('carro', aqui()); avisa('Vaga salva'); },
  encontro: () => { const p = S.le('encontro'); if (p) return miraEm('encontro', p, 'Encontro');
    if (!pos) return avisa('Ligue o GPS para marcar um ponto de encontro.');
    folha('<h2>Marcar encontro onde você está?</h2><p style="margin-bottom:16px">O ponto aparece no mapa de vocês dois.</p><div class="pilha"><button class="bt p" data-a="marcaEncontro">Marcar aqui</button><button class="bt" data-a="fechaFolha">Cancelar</button></div>'); },
  marcaEncontro: () => { $('folha').close(); S.grava('encontro', aqui()); avisa(sync?.pronto ? 'Ponto de encontro enviado' : 'Sem conexão. O ponto vai assim que a internet voltar.'); },
  tudo: () => { foco = ''; alvo = null; modoEu = false; render(); enquadra(); },
  // Um pedido de permissão por vez: o iPhone descarta o segundo se vierem juntos. A bússola fica para o próximo toque.
  ligarGPS: () => { largaLonge(); eu.gps = true; salvaEu(); erroGPS = ''; seguir = true; foco = 'eu'; camChave = ''; ligaGPS(); },
  regiao: (b) => { regiao = b.dataset.k; for (const x of $('folha').querySelectorAll('[data-a=regiao]')) x.setAttribute('aria-pressed', x === b); },
  buscar: () => folhaBusca(), achou: (b) => { const p = achados[+b.dataset.n]; $('folha').close(); alvo = { ...p, k: 'busca', solto: true, extra: 'Lugar que você buscou' }; aba = 'mapa'; mostraAlvo(p); },
  ehHotel: () => salvaHotel(cidadeDe(alvo), alvo.ponto ? { ...alvo, nome: 'Hotel', dest: rascunho?.texto || alvo.dest } : alvo),
  voltaHoje: () => { diaId = null; soRoteiro(); }, sub: (b) => { sub = b.dataset.k; $('viagem').scrollTop = 0; },
  letra: (b) => { eu.letra = +b.dataset.k; salvaEu(); aplicaLetra(); },
  pula: (b) => { S.grava(`pl:${b.dataset.id}`, pulou(b.dataset.id) ? null : true); paradaAberta = null; },
  nota: (b) => { const id = b.dataset.id; folha(`<h2>Anotação: ${esc(R.lugares[id].nome)}</h2><label for="txt" class="nota">Aparece para vocês dois. Não guarde senha de banco nem número de cartão.</label><textarea id="txt" maxlength="500">${esc(S.le(`nt:${id}`)?.txt)}</textarea><div class="pilha" style="margin-top:12px"><button class="bt p" data-a="salvaNota" data-id="${id}">Salvar anotação</button><button class="bt" data-a="fechaFolha">Cancelar</button></div>`); $('txt').focus(); },
  salvaNota: (b) => { const txt = $('txt').value.trim(); S.grava(`nt:${b.dataset.id}`, txt ? { txt, por: eu.nome } : null); $('folha').close(); avisa(txt ? 'Anotação salva' : 'Anotação apagada'); },
  usaNav: () => $('folha').close(),
  taxista: () => { const a = traj?.para || alvoAtual(), frase = `Please take me to ${a.dest}`; folha(`<p>Please take me to:</p><p class="taxi" lang="en">${esc(a.dest)}</p><div class="pilha"><button class="bt p" data-a="ouvir" data-t="${esc(frase)}">Ouvir em inglês</button><button class="bt c" data-a="fechaFolha">Fechar</button></div>`); },
  largaAlvo: () => { alvo = null; if (rascunho) { rascunho = null; enquadra(); } else if (modoEu) { seguir = true; camChave = ''; } }, apaga: (b) => { S.grava(b.dataset.k, null); alvo = null; },
  leva: () => abrePlano(), outroApp: () => { jeito = null; folhaLeva(); },
  modo: (b) => { traj.modo = b.dataset.k; traj.escolheu = true; busca(traj, traj.modo); mostraTraj(); }, opcao: (b) => { traj.i = +b.dataset.n; mostraTraj(); },
  refaz: () => { delete traj.erro[traj.modo]; busca(traj, traj.modo); },
  soOnibus: () => { traj.soOnibus = !traj.soOnibus; eu.soOnibus = traj.soOnibus; salvaEu(); delete traj.op.trem; delete traj.erro.trem; traj.i = 0; busca(traj, 'trem'); },
  comeca: () => comecaRota(), encerra: () => encerraRota(), avanca: () => avancaTrecho(),
  passos: () => folha(listaPassos(traj.rota || escolhida(), traj.para)),
  voz: () => { eu.voz = eu.voz === false; salvaEu(); if (eu.voz) { traj.falado = ''; narra(); } else speechSynthesis?.cancel(); },
  copia: async (b) => { try { await navigator.clipboard.writeText(b.dataset.t); avisa('Endereço copiado'); } catch { folha(`<h2>Copie o endereço</h2><p class="taxi" style="user-select:all;-webkit-user-select:all">${esc(b.dataset.t)}</p><div class="pilha"><button class="bt c" data-a="fechaFolha">Fechar</button></div>`); } }, jeito: (b) => { jeito = b.dataset.k; folhaLeva(); }, fechaFolha: () => $('folha').close(),
  centrar: () => { largaLonge(); seguir = true; foco = 'eu'; camChave = ''; if (!eu.gps || !pos || erroGPS) return acoes.ligarGPS(); pedeBussola(); if (Date.now() - ultimoFix > 15000) ligaGPS(); },
  ouvir: (b) => { const f = new SpeechSynthesisUtterance(b.dataset.t); f.lang = 'en-US'; f.rate = 0.85; speechSynthesis.cancel(); speechSynthesis.speak(f); },
  liga: (b) => { const k = b.dataset.k; eu[k] = !eu[k]; salvaEu(); if (k === 'compartilha') { ultimoEnvio = null; eu[k] ? mandaPosicao() : sync?.posicao(null); } if (k === 'acesa') telaAcesa(); },
  baixa: async (b) => { const c = b.dataset.k; baixando = { c, p: 0 };
    try { await baixaMapa([...R.dias.filter((d) => d.cidade === c).flatMap((d) => paradas(d)), hotel(c)].filter(Boolean), (p) => { baixando.p = p; if (aba === 'viagem') telaViagem(); }); eu[`mapa_${c}`] = true; salvaEu(); avisa('Mapa salvo no iPhone'); }
    catch { avisa('O download parou no meio. Toque de novo para continuar.'); } baixando = null; },
  versao: async () => { if (!procuraVersao) return avisa('Abra o app com internet para atualizar.');
    try { const reg = await procuraVersao(); avisa(reg?.installing || reg?.waiting ? 'Baixando a versão nova. O app recarrega sozinho.' : `Você já está na versão ${VERSAO}`); } catch { avisa('Sem internet para procurar a versão nova.'); } },
  sair: async () => { if (!confirm('Sair apaga deste iPhone o código, os carimbos e as posições. Continuar?')) return; await sync?.posicao(null); sync?.desliga(); localStorage.clear(); location.reload(); }
};
document.addEventListener('click', async (ev) => { const b = ev.target.closest('[data-a]'); if (!b || b.disabled) return; const r = acoes[b.dataset.a]?.(b); render(); if (r) { await r; render(); } });
// "Onde estou" com um destino do outro lado do mundo na tela: larga o destino e mostra a pessoa.
function largaLonge() { if (traj && !traj.guia) encerraRota(); rascunho = null; if (pos && !traj && !perto(alvoAtual())) { alvo = null; modoEu = true; } }
function salvaHotel(c, { nome, lat, lon, dest }) {
  S.grava(`hotel:${c}`, { nome, lat, lon, dest: dest || null, por: eu.nome }); rascunho = null; $('folha').close(); aba = 'mapa'; verHotel(c); avisa(`Hotel de ${CIDADES[c].nome} salvo`);
}
function verHotel(c) { const p = hotel(c); aba = 'mapa'; alvo = { ...p, nome: p.nome || 'Hotel', k: 'hotel', cidade: c, extra: `Hotel em ${CIDADES[c].nome}` }; mostraAlvo(p); }
function folhaHoteis() {
  folha(`<h2>Hotéis da viagem</h2>${Object.entries(CIDADES).map(([c, { nome }]) => { const h = hotel(c);
    return `<section class="hotel"><h3>${nome}</h3>${h ? `<strong>${esc(h.nome || 'Hotel')}</strong><p>${esc(ende(h) || 'Ponto marcado no mapa')}</p><div class="linha"><button class="bt v" data-a="verHotel" data-k="${c}">Ver no mapa</button><button class="bt c" data-a="mudaHotel" data-k="${c}">Mudar</button></div>` : `<p>Sem hotel ainda.</p><button class="bt p" data-a="mudaHotel" data-k="${c}">Colocar endereço</button>`}</section>`; }).join('')}<button class="bt" style="width:100%" data-a="fechaFolha">Fechar</button>`);
}
function folhaHotel(c) {
  const h = hotel(c);
  folha(`<h2>Hotel em ${CIDADES[c].nome}</h2><form id="busca"><label for="q">Nome ou endereço do hotel</label><input id="q" type="search" enterkeyhint="search" autocomplete="off" autocorrect="off" placeholder="${c === 'nyc' ? '400 W 42nd St' : '7389 Universal Blvd'}"><button class="bt p">Buscar</button></form><div id="res" role="status">${h ? `<p class="nota">Salvo agora: ${esc(h.nome)}${ende(h) ? `, ${esc(ende(h))}` : ''}</p>` : '<p class="nota">Pode colar o endereço da reserva.</p>'}</div>
    <div class="pilha" style="margin-top:14px">${pos && cidadeDe(pos) === c ? `<button class="bt c" data-a="aquiHotel" data-k="${c}">Estou no hotel agora</button>` : ''}<button class="bt c" data-a="marcaHotel" data-k="${c}">Marcar no mapa</button>${S.le(`hotel:${c}`) ? `<button class="bt" data-a="apagaHotel" data-k="${c}">Apagar o hotel salvo</button>` : ''}<button class="bt" data-a="fechaFolha">Cancelar</button></div>`, true);
  ligaBusca((q) => buscaHotel(q, c), (p, i) => `<button class="item" data-a="escolheHotel" data-k="${c}" data-n="${i}"><span><strong>${esc(p.nome)}</strong><small style="display:block">${esc(ende(p))}</small></span><small class="ok">Salvar</small></button>`,
    'Não achei em ' + CIDADES[c].nome + '. Tente só o número e a rua, ou toque em Marcar no mapa.');
}
let regiao = 'eu';
function folhaBusca() {
  if (!pos && regiao === 'eu') regiao = dia().cidade; else if (pos && !modoEu && !perto(alvoAtual())) regiao = dia().cidade; else if (pos) regiao = 'eu';
  folha(`<h2>Para onde?</h2><div class="dupla" style="--n:3">${[['eu', 'Perto de mim'], ['nyc', 'Nova York'], ['orl', 'Orlando']].map(([k, t]) => `<button data-a="regiao" data-k="${k}" aria-pressed="${regiao === k}">${t}</button>`).join('')}</div><form id="busca"><input id="q" type="search" enterkeyhint="search" autocomplete="off" autocorrect="off" placeholder="Nome do lugar ou endereço" aria-label="Nome do lugar ou endereço"><button class="bt p">Buscar</button></form><div id="res" role="status"><p class="nota">Também dá para segurar o dedo em um ponto do mapa.</p></div><button class="bt" style="width:100%;margin-top:12px" data-a="fechaFolha">Fechar</button>`, true);
  ligaBusca((q) => buscaLugar(q, regiao === 'eu' ? pos : CIDADES[regiao]), (p, i) => `<button class="item" data-a="achou" data-n="${i}"><span><strong>${esc(p.nome)}</strong><small style="display:block">${esc(ende(p))}</small></span><small>${pos && regiao === 'eu' ? textoDistancia(p.m) : ''}</small></button>`, 'Não achei. Tente a rua, o número e a cidade.');
}
function ligaBusca(procura, item, vazio) {
  $('q').focus();
  $('busca').addEventListener('submit', async (ev) => {
    ev.preventDefault(); const q = $('q').value.trim(), res = $('res'), bt = ev.target.querySelector('button.p'); if (bt.disabled) return;
    if (q.length < 3) { res.innerHTML = '<p>Escreva pelo menos 3 letras.</p>'; return; }
    $('q').blur(); bt.disabled = true; bt.textContent = 'Buscando';
    try { const r = await procura(q); if (!res.isConnected) return; achados = r; res.innerHTML = r.length ? r.map(item).join('') : `<p>${vazio}</p>`; }
    catch { res.innerHTML = '<p>Sem resposta da busca. Confira a internet e tente de novo.</p>'; }
    bt.disabled = false; bt.textContent = 'Buscar';
  });
}
let achados = [];
function miraEm(k, p, nome, apaga = k) { alvo = { ...p, nome, k, apaga, extra: p.por ? `Marcado por ${p.por}` : '' }; mostraAlvo(p); }
function mostraAlvo(p) { foco = ''; render(); mostra(() => cabe(perto(p) ? [p, pos] : [p])); }

// ---------- GPS ----------
let vigia = null, ligadoEm = 0, ultimoEnvio = null;
function ligaGPS() {
  if (!eu.gps) return;
  if (!navigator.geolocation) { erroGPS = 'Este aparelho não tem GPS no navegador.'; return; }
  if (vigia != null) navigator.geolocation.clearWatch(vigia);
  ligadoEm = Date.now();
  vigia = navigator.geolocation.watchPosition(
    // Hora do próprio app: a que vem com a posição pode ser antiga e travaria o filtro.
    ({ coords: c }) => recebeGPS({ lat: c.latitude, lon: c.longitude, acc: c.accuracy, vel: c.speed, t: Date.now() }),
    (e) => { erroGPS = e.code === 1 ? 'Localização bloqueada. No iPhone, abra Ajustes, Privacidade e Segurança, Serviços de Localização e libere o Safari ou o Chrome.' : e.code === 2 && !pos ? 'Sem sinal de GPS. Vá para perto de uma janela ou da rua.' : ''; render(); },
    { enableHighAccuracy: true, maximumAge: 1000, timeout: 30000 });
}
function recebeGPS(g) {
  const primeira = !pos;
  erroGPS = ''; bruto = g; pos = { ...filtro.passo(g) }; ultimoFix = g.t;
  if (primeira) {
    const longe = !perto(proxima() || paradas()[0]);
    if (longe && seguir && !alvo && !traj && !rascunho) { modoEu = true; camChave = ''; } else if (!longe) modoEu = false;
    localStorage.setItem('ultima', JSON.stringify({ lat: +g.lat.toFixed(4), lon: +g.lon.toFixed(4), longe }));
  }
  segueRota(); veChegada(g.t); mandaPosicao(); render();
}
// Parado, o iPhone quase não manda posição nova: por isso o relógio também pergunta.
let ultimoFix = 0;
function veChegada(t) {
  const d = diaDeHoje(); // o dia de hoje, mesmo que a pessoa esteja olhando outro
  if (d.data !== hoje() || paradaAberta) return;
  const p = chegada.passo({ ...pos, t }, bruto.acc, paradas(d).filter((x) => !feito(x.id) && !pulou(x.id) && !passou(x, 60, d)), minutosAgora());
  if (!p) return;
  const outra = traj?.guia && traj.para.id !== p.id;
  carimba(p.id, true); navigator.vibrate?.(200);
  if (outra) { paradaAberta = null; avisa(`Carimbado no caminho: ${p.nome}`); } // não cobre a tela de quem está sendo guiado
}
function mandaPosicao() {
  if (!sync || !eu.compartilha || !pos) return;
  if (ultimoEnvio && Date.now() - ultimoEnvio.t < 30000 && (distancia(ultimoEnvio, pos) < 25 || Date.now() - ultimoEnvio.t < 5000)) return;
  if (!sync.pronto) return;
  ultimoEnvio = { lat: pos.lat, lon: pos.lon, t: Date.now() };
  sync.posicao({ nome: eu.nome, lat: +pos.lat.toFixed(5), lon: +pos.lon.toFixed(5), t: Date.now() });
}
let bussola = false;
async function pedeBussola() {
  if (bussola || !window.DeviceOrientationEvent) return;
  try { if (DeviceOrientationEvent.requestPermission && (await DeviceOrientationEvent.requestPermission()) !== 'granted') return; } catch { return; }
  bussola = true; let ultimo = 0;
  addEventListener('deviceorientation', (e) => { if (e.webkitCompassHeading == null || e.webkitCompassAccuracy < 0 || Date.now() - ultimo < 200) return; ultimo = Date.now(); rumo = e.webkitCompassHeading; if (aba === 'mapa' && !document.hidden) { if (traj?.guia) segueRota(); telaMapa(); desenhaMapa(); } });
}
async function telaAcesa() {
  try { if (eu.acesa) tela = await navigator.wakeLock.request('screen'); else { await tela?.release(); tela = null; } } catch { /* sem suporte ou bateria baixa */ }
}

// ---------- entrada ----------
function telaEntrada() {
  $('entrada').hidden = false;
  $('entrada').innerHTML = `<form class="miolo"><h1 class="grande">Rota 27</h1><p>Digite o código da viagem. Vocês dois usam o mesmo código.</p>
    <label>Código da viagem<input type="text" name="codigo" autocomplete="off" autocapitalize="characters" autocorrect="off" spellcheck="false" required></label>
    <label>Seu nome<input type="text" name="nome" maxlength="20" autocomplete="given-name" required></label>
    ${BANCO ? '<label class="marca"><input type="checkbox" name="compartilha"><span>Mostrar minha posição para quem tem o código, só com o app aberto</span></label>' : ''}
    <div class="erro" hidden></div><button class="bt p">Entrar</button></form>`;
  $('entrada').firstChild.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const f = ev.target, erro = f.querySelector('.erro'), bt = f.querySelector('button');
    erro.hidden = true; bt.disabled = true; bt.textContent = 'Abrindo';
    try {
      if (limpaCodigo(f.codigo.value).length !== 16) throw new Error('O código tem 16 letras e números. Confira se faltou algum.');
      const c = await abreCofre(f.codigo.value);
      const enc = await fetch('roteiro.enc').then((r) => r.text()).catch(() => { throw new Error('Sem internet. Conecte para entrar pela primeira vez.'); });
      try { R = await c.abre(enc.trim(), 'roteiro'); } catch { throw new Error('Este código não abre a viagem. Confira letra por letra.'); }
      cofre = c;
      Object.assign(eu, { id: b64Hex(crypto.getRandomValues(new Uint8Array(16))), nome: f.nome.value.trim(), compartilha: !!f.compartilha?.checked, bits: b64(c.bits) });
      salvaEu(); navigator.storage?.persist?.(); $('entrada').hidden = true; comeca();
    } catch (e) { erro.textContent = e.message; erro.hidden = false; bt.disabled = false; bt.textContent = 'Entrar'; }
  });
}
const b64Hex = (u) => [...u].map((x) => x.toString(16).padStart(2, '0')).join('');

function aplicaLetra() {
  let v = eu.letra;
  if (!v) { // segue o tamanho de texto do iPhone
    const t = el('', ''); t.style.cssText = 'font:-apple-system-body;position:absolute;visibility:hidden'; document.body.append(t);
    v = CSS.supports('font', '-apple-system-body') ? Math.min(1.35, Math.max(1, parseFloat(getComputedStyle(t).fontSize) / 17)) : 1; t.remove();
  }
  document.documentElement.style.setProperty('--letra', v);
}
aplicaLetra();
let relogioTela; addEventListener('resize', () => { clearTimeout(relogioTela); relogioTela = setTimeout(render, 120); });
addEventListener('online', render); addEventListener('offline', render);

let saiu = Date.now();
function comeca() {
  retomaRota(); render(); criaMapa(); ligaGPS(); if (traj) acesaNaRota(true); telaAcesa();
  if (BANCO) {
    S.ouvintes.push((k, remoto) => {
      if (!remoto) return;
      const v = S.le(k);
      if (sync.pronto && v?.por && v.por !== eu.nome) {
        if (k === 'encontro') avisa(`${v.por} marcou um ponto de encontro`);
        if (k.startsWith('ck:')) avisa(`${v.por} chegou: ${R.lugares[k.slice(3)]?.nome || 'parada'}`);
      }
      render();
    });
    sync = new Sync({ url: BANCO, cofre, estado: S, eu: eu.id,
      aoMover: (id, p) => { if (p) pares[id] = p; else delete pares[id]; render(); },
      aoStatus: (s) => { const antes = statusSync; statusSync = s; if (s === 'ligado' && antes !== s) { ultimoEnvio = null; mandaPosicao(); } if (aba === 'viagem') telaViagem(); } });
    sync.liga();
  }
  setInterval(() => {
    if (document.hidden) return;
    if (pos && Date.now() - ultimoFix < 90000) veChegada(Date.now());
    segueRota();
    if (eu.gps && Date.now() - Math.max(ultimoFix, ligadoEm) > 45000) ligaGPS(); // o iPhone às vezes para de avisar: pede de novo
    render();
  }, 5000);
  document.addEventListener('visibilitychange', () => { if (document.hidden) { sync?.desliga(); saiu = Date.now(); return; } if (Date.now() - saiu > 18e5) diaId = null; ligaGPS(); telaAcesa(); if (traj?.guia) { telaRota = null; acesaNaRota(true); } sync?.liga(); render(); });
}

// Atualização: procura versão nova ao abrir e ao voltar para o app, e recarrega assim que ela termina de baixar.
if ('serviceWorker' in navigator) {
  const sw = navigator.serviceWorker, tinha = !!sw.controller; let nova = false;
  const ocupado = () => traj || baixando || paradaAberta || $('folha').open || !$('entrada').hidden;
  const troca = () => { if (nova && !ocupado()) location.reload(); };
  sw.addEventListener('controllerchange', () => { if (!tinha) return; nova = true; if (ocupado()) avisa('Versão nova pronta. Entra quando você voltar ao mapa.'); troca(); });
  setInterval(troca, 3000);
  sw.register('sw.js', { updateViaCache: 'none' }).then((reg) => {
    procuraVersao = () => reg.update();
    document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); });
  }).catch(() => {});
}
if (eu.bits) {
  cofre = await cofreDeBits(deB64(eu.bits));
  try { R = await cofre.abre((await (await fetch('roteiro.enc')).text()).trim(), 'roteiro'); comeca(); }
  catch { telaEntrada(); }
} else telaEntrada();
