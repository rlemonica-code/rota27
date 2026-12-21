import * as maplibre from '../vendor/maplibre-gl.mjs';
import { distancia, direcao, textoDistancia, minutosAPe, FiltroGPS, DetectorChegada } from './geo.js';
import { abreCofre, cofreDeBits, limpaCodigo, b64, deB64 } from './cripto.js';
import { Estado, Sync } from './sync.js';
import { baixaMapa } from './offline.js';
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
let aba = 'mapa', diaId = null, alvo = null, paradaAberta = null, seguir = true;
let pos = null, bruto = null, erroGPS = '', rumo = null, simula = null, statusSync = '', baixando = null, tela = null;
const pares = {};
const filtro = new FiltroGPS();
let chegada = new DetectorChegada();

// ---------- tempo ----------
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const hoje = () => (simula ? simula.dia.data : iso(new Date()));
const minutosAgora = () => (simula ? simula.min : new Date().getHours() * 60 + new Date().getMinutes());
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
const dia = () => simula?.dia || R.dias.find((d) => d.id === diaId) || diaDeHoje();
const ritmo = () => S.le('ritmo') || 'completo';
const paradas = (d = dia()) => (d[ritmo()] || d.completo).map((s, i) => ({ ...R.lugares[s.id], ...s, nome: s.nome || R.lugares[s.id].nome, n: i + 1, horario: s.inicio, inicio: min(s.inicio), limite: s.fim ? min(s.fim) : null }));
const feito = (id) => S.le(`ck:${id}`);
const passou = (p, folga = 0) => p.limite != null && dia().data === hoje() && minutosAgora() > p.limite + folga;
// Próxima = depois da última visitada, pulando o que já terminou. Quem pulou uma parada não fica preso nela.
function proxima() {
  const ps = paradas(), livres = ps.slice(ps.findLastIndex((p) => feito(p.id)) + 1);
  return livres.find((p) => !passou(p)) || livres[0];
}
const hotel = (c) => S.le(`hotel:${c}`) || R.hoteis[c];
const horario = (p) => (p.horario ? hora(p.horario) + (p.fim ? ` até ${hora(p.fim)}` : '') : '');
const longe = () => !pos || distancia(pos, paradas()[0]) > 150000;

// ---------- mapa ----------
let mapa, pinos = [], pinoEu, pinosGente = {}, assinatura = '';
function criaMapa() {
  try {
    mapa = new maplibre.Map({ container: 'mapa', style: 'mapa-estilo.json', center: [-73.99, 40.74], zoom: 12, attributionControl: { compact: true }, dragRotate: false });
  } catch { mapa = null; $('mapa').textContent = ''; return; }
  mapa.touchZoomRotate.disableRotation();
  mapa.on('dragstart', () => { seguir = false; desenhaMapa(); });
  mapa.on('load', () => {
    mapa.addSource('rota', { type: 'geojson', data: linha([]) });
    mapa.addLayer({ id: 'rota', type: 'line', source: 'rota', layout: { 'line-cap': 'round' }, paint: { 'line-color': '#00604A', 'line-width': 6, 'line-dasharray': [0.1, 1.8] } });
    assinatura = ''; desenhaMapa();
  });
}
const linha = (cs) => ({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: cs } });
const el = (classe, html = '') => { const e = document.createElement('div'); e.className = classe; e.innerHTML = html; return e; };
const poe = (e, p) => new maplibre.Marker({ element: e }).setLngLat([p.lon, p.lat]).addTo(mapa);

function enquadra() {
  if (!mapa) return;
  const b = new maplibre.LngLatBounds();
  for (const p of paradas()) b.extend([p.lon, p.lat]);
  const alt = $('painel').offsetHeight;
  mapa.fitBounds(b, { padding: { top: $('placa').offsetHeight + 60, bottom: alt + 40, left: 50, right: 60 }, maxZoom: 15, duration: 600 });
}

function desenhaMapa() {
  $('centrar').classList.toggle('on', seguir && !!pos);
  document.documentElement.style.setProperty('--painel', `${$('painel').offsetHeight}px`);
  if (!mapa) return;
  const d = dia(), ps = paradas(), prox = proxima(), h = hotel(d.cidade), carro = S.le('carro'), enc = S.le('encontro');
  const nova = JSON.stringify([d.id, ritmo(), ps.map((p) => !!feito(p.id)), prox?.id, h, carro, enc]);
  if (nova !== assinatura) {
    const mudouDia = assinatura.slice(0, 12) !== nova.slice(0, 12);
    assinatura = nova;
    pinos.forEach((p) => p.remove()); pinos = [];
    for (const p of ps) {
      const e = document.createElement('button');
      e.className = `num pino ${feito(p.id) ? 'feito' : p.id === prox?.id ? 'prox' : ''}`;
      e.textContent = p.n; e.setAttribute('aria-label', p.nome); e.dataset.a = 'abre'; e.dataset.id = p.id;
      pinos.push(poe(e, p));
    }
    if (h) pinos.push(poe(el('casa', 'Hotel'), h));
    if (carro) pinos.push(poe(el('casa carro', 'P'), carro));
    if (enc) pinos.push(poe(el('casa enc', 'Encontro'), enc));
    mapa.getSource('rota')?.setData(linha(ps.length > 1 ? ps.map((p) => [p.lon, p.lat]) : []));
    if (mudouDia && (longe() || !seguir)) enquadra();
  }
  if (pos) {
    pinoEu ||= poe(el('gente', '<span class="cone" hidden></span>'), pos);
    pinoEu.setLngLat([pos.lon, pos.lat]);
    const cone = pinoEu.getElement().firstChild;
    cone.hidden = rumo == null; cone.style.transform = `rotate(${rumo || 0}deg)`;
    if (seguir && !longe()) mapa.easeTo({ center: [pos.lon, pos.lat], zoom: Math.max(mapa.getZoom(), d.modo === 'pe' ? 15 : 12), duration: 500, padding: { top: 130, bottom: $('painel').offsetHeight, left: 0, right: 0 } });
  }
  for (const id of new Set([...Object.keys(pinosGente), ...Object.keys(pares)])) {
    const p = pares[id];
    if (!p) { pinosGente[id]?.remove(); delete pinosGente[id]; continue; }
    pinosGente[id] ||= poe(el('gente par', esc(p.nome[0] || '?')), p);
    pinosGente[id].setLngLat([p.lon, p.lat]);
    pinosGente[id].getElement().classList.toggle('velho', Date.now() - p.t > 6e5);
  }
}

// ---------- telas ----------
function alvoAtual() {
  if (alvo?.par) { const p = pares[alvo.par]; if (p) return { ...p, nome: p.nome, dest: null, extra: `Posição de ${haQuanto(p.t)}` }; alvo = null; }
  return alvo || proxima();
}

function telaMapa() {
  const d = dia(), a = alvoAtual(), prox = !alvo && a;
  const dist = a && pos && !longe() ? distancia(pos, a) : null;
  let sub = 'Todas as paradas carimbadas';
  if (a) sub = dist == null ? (faltam() > 0 && !simula ? `Faltam ${faltam()} dias para a viagem` : pos ? 'Você está em outra cidade' : 'Esperando o GPS')
    : dist < (a.r || 60) ? 'Você está aqui' : textoDistancia(dist) + (d.modo === 'pe' && dist < 6000 ? `, uns ${minutosAPe(dist)} min a pé` : ' em linha reta');
  const giro = dist == null ? 0 : direcao(pos, a) - (rumo ?? 0);
  pinta($('placa'), `<div class="guia">${simula ? `<span>Simulação do dia ${d.n}</span><button data-a="parar"><u>Parar</u></button>` : `Dia ${d.n}, ${semana(d.data)} ${dataCurta(d.data)}`}</div>
    <div class="chapa"><div>${dist == null ? '' : `<svg width="42" height="50" viewBox="0 0 46 54" aria-hidden="true" style="transform:rotate(${Math.round(giro)}deg)"><path d="M23 52V10M6 26L23 7l17 19" fill="none" stroke="#fff" stroke-width="8"/></svg>`}
    <div><h1>${esc(a ? a.nome : 'Dia completo')}</h1><p>${esc(sub)}</p></div>${alvo ? '<button class="fecha" data-a="largaAlvo" aria-label="Voltar ao roteiro">×</button>' : ''}</div></div>`);

  const atraso = prox && d.data === hoje() && prox.inicio != null ? minutosAgora() - prox.inicio : null;
  const estado = atraso == null ? '' : atraso > 15 ? `<span class="mal">Atraso de ${atraso} min</span>` : '<span class="ok">No horário</span>';
  const gps = erroGPS || (bruto && bruto.acc > 150 ? 'GPS fraco aqui. Marque a chegada na mão.' : '');
  const fichas = [
    ...Object.entries(simula ? {} : pares).filter(([, p]) => Date.now() - p.t < 432e5).map(([id, p]) => `<button class="ficha" data-a="par" data-id="${esc(id)}"><i></i>${esc(p.nome)}${pos ? `, ${textoDistancia(distancia(pos, p))}` : ''}, ${haQuanto(p.t)}</button>`),
    S.le('encontro') && '<button class="ficha" data-a="alvo" data-k="encontro">Encontro</button>',
    hotel(d.cidade) ? `<button class="ficha" data-a="alvo" data-k="hotel">Hotel</button>` : pos && !longe() && '<button class="ficha" data-a="hotelAqui">Salvar hotel aqui</button>',
    d.modo === 'carro' && (S.le('carro') ? '<button class="ficha" data-a="alvo" data-k="carro">Meu carro</button>' : pos && '<button class="ficha" data-a="estaciona">Salvar onde estacionei</button>'),
    BANCO && pos && '<button class="ficha" data-a="encontro">Me encontra aqui</button>'
  ].filter(Boolean).join('');
  const corpo = prox
    ? `<div class="entre"><strong>${esc(horario(prox) || prox.como)}</strong>${estado}</div><p>${esc(gps || prox.dica || (prox.horario ? prox.como : ''))}</p><div class="linha"><button class="bt p" data-a="leva">Me leva</button><button class="bt c" data-a="cheguei" data-id="${prox.id}">Cheguei</button></div>`
    : a ? `<div class="entre"><strong>${esc(a.extra || 'Destino escolhido')}</strong></div><p>${esc(gps || a.dest || 'Ponto marcado no mapa')}</p><div class="linha"><button class="bt p" data-a="leva">Me leva</button>${alvo.k === 'carro' || alvo.k === 'encontro' ? `<button class="bt c" data-a="apaga" data-k="${alvo.k}">Apagar</button>` : ''}</div>`
      : `<p>${esc(gps || 'Bom descanso. O próximo dia já está no roteiro.')}</p><div class="linha"><button class="bt p" data-a="proximoDia">Ver o próximo dia</button></div>`;
  pinta($('painel'), corpo + (fichas && `<div class="fichas">${fichas}</div>`));
}

function telaDia() {
  const d = dia(), i = R.dias.indexOf(d), prox = proxima();
  const seta = (r) => `<svg width="26" height="26" viewBox="0 0 24 24" aria-hidden="true"><path d="M15 4l-8 8 8 8" fill="none" stroke="currentColor" stroke-width="3.4" transform="rotate(${r} 12 12)"/></svg>`;
  pinta($('dia'), `<div class="topo"><div class="miolo"><div class="passa"><button data-a="passa" data-n="-1" aria-label="Dia anterior" ${i ? '' : 'disabled'}>${seta(0)}</button><span>${d.cidade === 'nyc' ? 'Nova York' : 'Orlando'}, ${semana(d.data)} ${dataCurta(d.data)}</span><button data-a="passa" data-n="1" aria-label="Próximo dia" ${i < R.dias.length - 1 ? '' : 'disabled'}>${seta(180)}</button></div>
    <h1>Dia ${d.n}: ${esc(d.titulo)}</h1>${d.tranquilo ? `<div class="dupla">${[['completo', 'Ritmo completo'], ['tranquilo', 'Ritmo tranquilo']].map(([k, t]) => `<button data-a="ritmo" data-k="${k}" aria-pressed="${ritmo() === k}">${t}</button>`).join('')}</div>` : ''}</div></div>
    <div class="miolo"><ol class="lista">${paradas(d).map((p) => `<li><button data-a="abre" data-id="${p.id}"><span class="num ${feito(p.id) ? 'feito' : p.id === prox?.id ? 'prox' : ''}">${p.n}</span><span class="t"><span class="entre"><span>${esc(horario(p) || 'Sem hora marcada')}</span><span class="ok">${feito(p.id) ? 'Visitado' : p.id === prox?.id ? 'Próxima' : ''}</span></span><strong>${esc(p.nome)}</strong><small>${esc(p.como)}</small></span></button></li>`).join('')}</ol>
    <button class="bt c" style="width:100%" data-a="simula">Simular este dia</button><p class="nota">Um GPS de mentira anda pelas paradas. Nada fica salvo.</p></div>`);
}

function telaViagem() {
  const todas = new Set(R.dias.flatMap((d) => paradas(d).map((p) => p.id)));
  const n = [...todas].filter(feito).length, f = faltam();
  const cidade = (c, nome, cls) => { const ds = R.dias.filter((d) => d.cidade === c);
    return `<div class="faixa ${cls}"><h2>${nome}</h2><span>${dataCurta(ds[0].data)} a ${dataCurta(ds.at(-1).data)}</span></div>${ds.map((d) => { const ps = paradas(d), k = ps.filter((p) => feito(p.id)).length;
      return `<button class="item ${d.data === hoje() ? 'hoje' : ''}" data-a="vaiDia" data-id="${d.id}"><b>${d.n}</b><span>${esc(d.titulo)}</span><small>${k ? `${k} de ${ps.length}` : `${semana(d.data).slice(0, 3)} ${dataCurta(d.data)}`}</small></button>`; }).join('')}`; };
  const agora = iso(new Date());
  const res = R.reservas.map((r) => { const ok = !!S.le(`res:${r.id}`);
    const nota = ok ? 'Feito' : !r.de ? '' : agora > r.ate ? 'Prazo ideal passou' : agora >= r.de ? `Comprar até ${dataCurta(r.ate)}` : `Comprar de ${dataCurta(r.de)} a ${dataCurta(r.ate)}`;
    return `<div class="item"><button class="linha" style="align-items:center;flex:1;text-align:left;min-height:44px;font-weight:600" data-a="marca" data-k="res:${r.id}" aria-pressed="${ok}"><span class="quadro">${MARCA}</span><span>${esc(r.nome)}<small style="display:block">${nota}</small></span></button>${r.site ? `<a href="${esc(r.site)}" target="_blank" rel="noopener" style="padding:12px 0">Site</a>` : ''}</div>`; }).join('');
  const liga = (k, t, on, nota) => `<button class="item" data-a="liga" data-k="${k}" aria-pressed="${!!on}"><span class="quadro" style="flex:none">${MARCA}</span><span>${t}<small style="display:block">${nota}</small></span></button>`;
  const mapaBt = (c, nome) => `<button class="bt c" data-a="baixa" data-k="${c}" ${baixando ? 'disabled' : ''}>${baixando?.c === c ? `${Math.round(baixando.p * 100)}%` : eu[`mapa_${c}`] ? `${nome} salvo` : `Baixar ${nome}`}</button>`;
  pinta($('viagem'), `<div class="miolo" style="padding-top:calc(var(--topo) + 20px)"><h1 class="grande">${f > 0 ? `Faltam ${f} dias` : 'Boa viagem'}</h1><p class="nota">${n} de ${todas.size} paradas carimbadas</p>
    ${cidade('nyc', 'Nova York', '')}${cidade('orl', 'Orlando', 'am')}
    <section class="sec"><h2>Reservas</h2>${res}</section>
    <section class="sec"><h2>Nós dois</h2>${BANCO ? `<p class="nota" style="margin:0 0 6px">Sincronização: ${esc(statusSync || 'desligada')}</p>${liga('compartilha', 'Mostrar minha posição', eu.compartilha, 'Só enquanto o app está aberto na tela')}` : '<p>A sincronização ainda não foi ligada. Por enquanto, tudo fica só neste iPhone.</p>'}</section>
    <section class="sec"><h2>Mapa sem internet</h2><div class="linha">${mapaBt('nyc', 'Nova York')}${mapaBt('orl', 'Orlando')}</div><p class="nota">Baixe no Wi-Fi, até 50 MB por cidade.</p></section>
    <section class="sec"><h2>Ajustes</h2>${liga('acesa', 'Manter a tela acesa', eu.acesa, 'Gasta mais bateria')}<button class="item" data-a="sair"><span>Sair deste iPhone</span></button></section></div>`);
}

function telaParada() {
  const caixa = $('parada');
  caixa.hidden = !paradaAberta;
  if (!paradaAberta) return;
  const d = R.dias.find((x) => paradas(x).some((p) => p.id === paradaAberta.id)) || dia();
  const p = paradas(d).find((x) => x.id === paradaAberta.id), ok = feito(p.id);
  pinta(caixa, `<div class="miolo"><div><strong style="font-weight:600;font-size:17px">${paradaAberta.chegou ? 'Você chegou. ' : ''}Dia ${d.n}, parada ${p.n}</strong><h1>${esc(p.nome)}</h1><p style="margin-top:6px">${esc([horario(p), p.como].filter(Boolean).join('. '))}</p></div>
    ${p.dica ? `<div class="papel">${p.titulo ? `<h2>${esc(p.titulo)}</h2>` : ''}<p>${esc(p.dica)}</p>${p.site ? `<a href="${esc(p.site)}" target="_blank" rel="noopener" style="display:inline-block;padding:10px 0 0;font-weight:700">Abrir site oficial</a>` : ''}</div>` : p.site ? `<div class="papel"><a href="${esc(p.site)}" target="_blank" rel="noopener" style="font-weight:700">Abrir site oficial</a></div>` : ''}
    ${p.frase ? `<div class="frase"><span style="font-weight:600">Mostre ou toque para ouvir</span><p lang="en">${esc(p.frase[0])}</p><div><span>${esc(p.frase[1])}</span><button class="ouvir" data-a="ouvir" data-t="${esc(p.frase[0])}" aria-label="Ouvir a frase em inglês"><svg width="26" height="26" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M4 9v6h4l5 4V5L8 9zM16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11"/></svg></button></div></div>` : ''}
    ${p.missoes ? `<div><h2 style="font-size:20px">Missões daqui</h2>${p.missoes.map((m, i) => `<button class="missao" data-a="marca" data-k="ms:${p.id}:${i}" aria-pressed="${!!S.le(`ms:${p.id}:${i}`)}"><span class="quadro">${MARCA}</span>${esc(m)}</button>`).join('')}</div>` : ''}
    <div class="fim">${ok ? `<p style="font-weight:600">Carimbado por ${esc(ok.por)} às ${esc(ok.h)}</p><button class="bt v" data-a="fechaParada">${paradaAberta.chegou && proxima() ? 'Ir para a próxima' : 'Fechar'}</button><button class="bt c" data-a="descarimba" data-id="${p.id}">Desfazer carimbo</button>`
      : `<button class="bt v" data-a="cheguei" data-id="${p.id}">Carimbar parada</button><button class="bt c" data-a="fechaParada">Voltar</button>`}</div></div>`);
}

function render() {
  if (!R) return;
  pinta($('abas'), [['mapa', 'Mapa'], ['dia', 'Dia'], ['viagem', 'Viagem']].map(([k, t]) => `<button data-a="aba" data-k="${k}" ${aba === k ? 'aria-current="page"' : ''}>${t}</button>`).join(''));
  $('dia').hidden = aba !== 'dia'; $('viagem').hidden = aba !== 'viagem';
  telaMapa(); if (aba === 'dia') telaDia(); if (aba === 'viagem') telaViagem(); telaParada(); desenhaMapa();
}

let relogioAviso;
function avisa(t) { const a = $('aviso'); a.textContent = t; a.classList.add('on'); clearTimeout(relogioAviso); relogioAviso = setTimeout(() => a.classList.remove('on'), 4500); }

// ---------- levar até lá ----------
let jeito = null;
function folhaLeva() {
  const a = alvoAtual(); if (!a) return;
  jeito ||= dia().modo;
  const ll = `${a.lat},${a.lon}`, para = encodeURIComponent(a.aprox || a.dest ? a.dest : ll);
  const g = { pe: 'walking', trem: 'transit', carro: 'driving' }[jeito], ap = { pe: 'w', trem: 'r', carro: 'd' }[jeito];
  const w = a.nav ? a.nav.join(',') : ll;
  $('folha').innerHTML = `<h2>Ir para ${esc(a.nome)}</h2><div class="dupla" style="--n:3">${[['pe', 'A pé'], ['trem', 'Transporte'], ['carro', 'Carro']].map(([k, t]) => `<button data-a="jeito" data-k="${k}" aria-pressed="${jeito === k}">${t}</button>`).join('')}</div>
    <div class="pilha"><a class="bt p" href="https://www.google.com/maps/dir/?api=1&destination=${para}&travelmode=${g}" target="_blank" rel="noopener">Google Maps</a>
    <a class="bt c" href="https://maps.apple.com/?daddr=${para}&dirflg=${ap}" target="_blank" rel="noopener">Mapas da Apple</a>
    ${jeito === 'carro' ? `<a class="bt c" href="https://waze.com/ul?ll=${w}&navigate=yes" target="_blank" rel="noopener">Waze</a>` : ''}
    <button class="bt" data-a="fechaFolha">Cancelar</button></div>`;
  if (!$('folha').open) $('folha').showModal();
}

// ---------- ações ----------
const aqui = () => ({ lat: +pos.lat.toFixed(6), lon: +pos.lon.toFixed(6), por: eu.nome });
function carimba(id, chegou) {
  const m = minutosAgora();
  S.grava(`ck:${id}`, { por: eu.nome, h: `${String(Math.floor(m / 60)).padStart(2, '0')}h${String(m % 60).padStart(2, '0')}` });
  paradaAberta = { id, chegou };
}
const acoes = {
  aba: (b) => { aba = b.dataset.k; }, abre: (b) => { paradaAberta = { id: b.dataset.id }; $('parada').scrollTop = 0; },
  fechaParada: () => { if (paradaAberta.chegou) aba = 'mapa'; paradaAberta = null; }, cheguei: (b) => { carimba(b.dataset.id, true); $('parada').scrollTop = 0; },
  descarimba: (b) => { S.grava(`ck:${b.dataset.id}`, null); paradaAberta = null; },
  marca: (b) => S.grava(b.dataset.k, S.le(b.dataset.k) ? null : true),
  ritmo: (b) => S.grava('ritmo', b.dataset.k),
  passa: (b) => { if (simula) paraSimulacao(); diaId = R.dias[R.dias.indexOf(dia()) + +b.dataset.n].id; alvo = null; $('dia').scrollTop = 0; },
  vaiDia: (b) => { if (simula) paraSimulacao(); diaId = b.dataset.id; alvo = null; aba = 'dia'; $('dia').scrollTop = 0; },
  proximoDia: () => { const p = R.dias[R.dias.indexOf(dia()) + 1]; if (simula) paraSimulacao(); if (p) diaId = p.id; aba = 'dia'; },
  par: (b) => { alvo = { par: b.dataset.id }; mostraAlvo(pares[b.dataset.id]); },
  alvo: (b) => { const k = b.dataset.k, p = k === 'hotel' ? hotel(dia().cidade) : S.le(k);
    alvo = { nome: { hotel: 'Hotel', carro: 'Meu carro', encontro: 'Encontro' }[k], ...p, k, extra: p.por ? `Marcado por ${p.por}` : '' }; mostraAlvo(p); },
  largaAlvo: () => { alvo = null; }, apaga: (b) => { S.grava(b.dataset.k, null); alvo = null; },
  estaciona: () => { S.grava('carro', aqui()); avisa('Vaga salva'); },
  hotelAqui: () => { S.grava(`hotel:${dia().cidade}`, { ...aqui(), nome: 'Hotel' }); avisa('Hotel salvo'); },
  encontro: () => { S.grava('encontro', aqui()); avisa(sync?.pronto ? 'Ponto de encontro enviado' : 'Sem conexão. O ponto vai assim que a internet voltar.'); },
  leva: () => { jeito = null; folhaLeva(); }, jeito: (b) => { jeito = b.dataset.k; folhaLeva(); }, fechaFolha: () => $('folha').close(),
  centrar: () => { seguir = true; pedeBussola(); if (!pos) { ligaGPS(); avisa(erroGPS || 'Procurando sua posição'); } if (longe()) enquadra(); },
  ouvir: (b) => { const f = new SpeechSynthesisUtterance(b.dataset.t); f.lang = 'en-US'; f.rate = 0.85; speechSynthesis.cancel(); speechSynthesis.speak(f); },
  liga: (b) => { const k = b.dataset.k; eu[k] = !eu[k]; salvaEu(); if (k === 'compartilha') { ultimoEnvio = null; eu[k] ? mandaPosicao() : sync?.posicao(null); } if (k === 'acesa') telaAcesa(); },
  baixa: async (b) => { const c = b.dataset.k; baixando = { c, p: 0 };
    try { await baixaMapa([...R.dias.filter((d) => d.cidade === c).flatMap((d) => paradas(d)), hotel(c)].filter(Boolean), (p) => { baixando.p = p; if (aba === 'viagem') telaViagem(); }); eu[`mapa_${c}`] = true; salvaEu(); avisa('Mapa salvo no iPhone'); }
    catch { avisa('O download parou no meio. Toque de novo para continuar.'); } baixando = null; },
  simula: () => comecaSimulacao(dia()), parar: () => paraSimulacao(),
  sair: async () => { if (!confirm('Sair apaga deste iPhone o código, os carimbos e as posições. Continuar?')) return; await sync?.posicao(null); sync?.desliga(); localStorage.clear(); location.reload(); }
};
document.addEventListener('click', async (ev) => { const b = ev.target.closest('[data-a]'); if (!b || b.disabled) return; const r = acoes[b.dataset.a]?.(b); render(); if (r) { await r; render(); } });
function mostraAlvo(p) { seguir = false; mapa?.easeTo({ center: [p.lon, p.lat], zoom: 15, duration: 600 }); }

// ---------- GPS ----------
let vigia = null, ultimoEnvio = null;
function ligaGPS() {
  if (!navigator.geolocation) { erroGPS = 'Este aparelho não tem GPS no navegador.'; return; }
  if (vigia != null) navigator.geolocation.clearWatch(vigia);
  vigia = navigator.geolocation.watchPosition(
    ({ coords: c, timestamp }) => { if (!simula) recebeGPS({ lat: c.latitude, lon: c.longitude, acc: c.accuracy, vel: c.speed, t: timestamp }); },
    (e) => { erroGPS = e.code === 1 ? 'Localização bloqueada. No iPhone: Ajustes, Privacidade, Serviços de Localização, Sites do Safari.' : e.code === 3 ? '' : 'Sem sinal de GPS. Marque a chegada na mão.'; render(); },
    { enableHighAccuracy: true, maximumAge: 2000, timeout: 30000 });
}
function recebeGPS(g) {
  erroGPS = ''; bruto = g; pos = { ...filtro.passo(g) };
  ultimoFix = Date.now();
  veChegada(simula ? g.t : ultimoFix); mandaPosicao(); render();
}
// Parado, o iPhone quase não manda posição nova: por isso o relógio também pergunta.
let ultimoFix = 0;
function veChegada(t) {
  const d = dia();
  if (d.data !== hoje() || paradaAberta) return;
  const p = chegada.passo({ ...pos, t }, bruto.acc, paradas(d).filter((x) => !feito(x.id) && !passou(x, 60)), minutosAgora());
  if (p) { carimba(p.id, true); navigator.vibrate?.(200); }
}
function mandaPosicao() {
  if (!sync || !eu.compartilha || !pos || simula) return;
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
  addEventListener('deviceorientation', (e) => { if (e.webkitCompassHeading == null || e.webkitCompassAccuracy < 0 || Date.now() - ultimo < 200) return; ultimo = Date.now(); rumo = e.webkitCompassHeading; if (aba === 'mapa') render(); });
}
async function telaAcesa() {
  try { if (eu.acesa) tela = await navigator.wakeLock.request('screen'); else { await tela?.release(); tela = null; } } catch { /* sem suporte ou bateria baixa */ }
}

// ---------- simulação ----------
function comecaSimulacao(d) {
  const memoria = { getItem: () => JSON.stringify({ itens: { ritmo: S.itens.ritmo } }), setItem() {} };
  const ps = paradas(d), carro = d.modo === 'carro';
  simula = { dia: d, S, pos, min: ps[0].inicio ?? 600, t: 0 };
  S = new Estado(memoria); filtro.zera(); chegada = new DetectorChegada(); alvo = null; paradaAberta = null; seguir = true; aba = 'mapa';
  let p = { lat: ps[0].lat + (carro ? 0.05 : 0.006), lon: ps[0].lon - (carro ? 0.02 : 0.002) };
  const passo = () => {
    const alvoP = proxima();
    if (!alvoP) return;
    if (paradaAberta) return;
    simula.min = alvoP.inicio ?? simula.min;
    const d0 = distancia(p, alvoP), v = carro ? 25 : 1.4;
    const anda = Math.min(d0, Math.max(d0 * 0.09, carro ? 150 : 12));
    const k = d0 ? anda / d0 : 0;
    p = { lat: p.lat + (alvoP.lat - p.lat) * k, lon: p.lon + (alvoP.lon - p.lon) * k };
    simula.t += Math.max(5000, (anda / v) * 1000);
    const ruido = () => (Math.random() - 0.5) * 0.0001;
    recebeGPS({ lat: p.lat + ruido(), lon: p.lon + ruido(), acc: 12, vel: v, t: simula.t });
  };
  simula.relogio = setInterval(passo, 300);
}
function paraSimulacao() {
  clearInterval(simula.relogio); S = simula.S; const antes = simula.pos;
  simula = null; pos = antes; bruto = null; filtro.zera(); chegada = new DetectorChegada(); paradaAberta = null; alvo = null;
  if (!pos) { pinoEu?.remove(); pinoEu = null; }
  ligaGPS(); if (longe()) setTimeout(enquadra, 0);
}

// ---------- entrada ----------
function telaEntrada() {
  $('entrada').hidden = false;
  $('entrada').innerHTML = `<form class="miolo"><h1 class="grande">Rota 27</h1><p>Digite o código da viagem. Vocês dois usam o mesmo código.</p>
    <label>Código da viagem<input type="text" name="codigo" autocomplete="off" autocapitalize="characters" spellcheck="false" required></label>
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

function comeca() {
  render(); criaMapa(); ligaGPS(); telaAcesa();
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
  setInterval(() => { if (!simula && pos && Date.now() - ultimoFix < 90000) veChegada(Date.now()); render(); }, 5000);
  document.addEventListener('visibilitychange', () => { if (document.hidden) { sync?.desliga(); return; } ligaGPS(); telaAcesa(); sync?.liga(); render(); });
}

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
if (eu.bits) {
  cofre = await cofreDeBits(deB64(eu.bits));
  try { R = await cofre.abre((await (await fetch('roteiro.enc')).text()).trim(), 'roteiro'); comeca(); }
  catch { telaEntrada(); }
} else telaEntrada();
