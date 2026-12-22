// Desenho das telas de rota: escolher como ir e ser guiado. Só devolve HTML.
import { textoDistancia } from './geo.js';
import { linkUber, appUber, nomeTipo } from './rotas.js';

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
let relogio, zona = 0;
export function fuso(tz) { if (tz !== zona) { zona = tz; relogio = new Intl.DateTimeFormat('pt-BR', { timeZone: tz, hour: '2-digit', minute: '2-digit' }); } }
fuso('America/New_York');
export const horaNY = (t) => relogio.format(t).replace(':', 'h');
export const tempo = (s) => { const m = Math.max(1, Math.round(s / 60)); return m < 60 ? `${m} min` : `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}`; };
const milhas = (m) => `${(m / 1609.34).toFixed(1).replace('.', ',')} mi`;
const ICO = {
  pe: '<circle cx="13" cy="4.5" r="1.8"/><path d="M13 8l-2 6 3 3 1 5M11 14l-3 7M8 12l1.5-3.5L13 8l2.5 3.5L18 12.5"/>',
  trem: '<rect x="6" y="3" width="12" height="14" rx="3"/><path d="M6 11h12M9 21l1.500-4M15 21l-1.500-4M9 14h.01M15 14h.01"/>',
  carro: '<path d="M4 16v-4l2-5h12l2 5v4zM4 12h16M6 16v2.500M18 16v2.500"/>',
  uber: '<path d="M12 21s-7-6.200-7-11.500a7 7 0 0 1 14 0C19 14.800 12 21 12 21z"/><path d="M9 9.500h6M12.5 7l2.500 2.500-2.500 2.500"/>'
};
const ico = (k) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICO[k]}</svg>`;
export const placaLinha = (t) => (t.tipo === 'pe' ? `<span class="anda">${ico('pe')}${Math.max(1, Math.round(t.dur / 60))}</span>`
  : `<span class="linhaT ${t.tipo === 'metro' && t.linha.length < 3 ? 'bola' : ''}" style="background:${t.cor};color:${t.tinta}">${esc(t.linha)}</span>`);

const ERRO = { rede: 'Sem internet para calcular a rota. A seta da placa continua apontando o caminho.', vazio: 'Não há metrô nem ônibus bom para este trecho. Vá de carro ou Uber.' };

export function placaPlano(T) {
  return `<div class="guia">Como ir</div><div class="chapa"><div><div style="flex:1;min-width:0"><h1>${esc(T.para.nome)}</h1><p>Saindo de: ${esc(T.de.nome)}</p></div><button class="fecha" data-a="encerra" aria-label="Fechar rota">×</button></div></div>`;
}

export function painelPlano(T) {
  const t = (k) => (T.op[k] ? tempo((k === 'trem' ? T.op.trem[0] : T.op[k]).dur) : T.erro[k] || (k === 'pe' && T.longeAPe) ? '—' : k === 'uber' ? 'Abrir' : '...');
  const abas = `<div class="modos" role="group" aria-label="Como ir">${[['pe', 'A pé'], ['trem', 'Metrô'], ['carro', 'Carro'], ['uber', 'Uber']].map(([k, n]) => `<button data-a="modo" data-k="${k}" aria-pressed="${T.modo === k}">${ico(k)}<span>${k === 'trem' && T.cidade !== 'nyc' ? 'Ônibus' : n}</span><b>${t(k)}</b></button>`).join('')}</div>`;
  const botoes = T.de.real ? '<div class="linha"><button class="bt p" data-a="comeca">Começar</button><button class="bt c" data-a="passos">Ver passos</button></div>'
    : '<div class="linha"><button class="bt p" data-a="passos">Ver passos</button></div><p class="nota">Você está longe daqui. O guia por GPS liga quando chegar na cidade. Para usar agora, feche e busque um lugar perto de você.</p>';
  let c;
  if (T.modo === 'uber') {
    c = `<p class="ende">${esc(T.para.dest || `${T.para.lat}, ${T.para.lon}`)}</p><div class="linha"><a class="bt p" href="${esc(appUber(T.carroPara))}" data-web="${esc(linkUber(T.carroPara))}">Abrir no Uber</a><button class="bt c" data-a="copia" data-t="${esc(T.para.dest || `${T.para.lat}, ${T.para.lon}`)}">Copiar endereço</button></div><p class="nota">O Uber abre com o destino pronto e mostra o preço antes de você confirmar.</p>${T.para.dest ? '<button class="rota" data-a="taxista"><u>Mostrar endereço ao taxista</u></button>' : ''}`;
  } else if (T.modo === 'pe' && T.longeAPe) c = `<p>São ${textoDistancia(T.reta)} em linha reta. Longe demais para ir a pé.</p>`;
  else if (T.erro[T.modo]) c = `<p>${ERRO[T.erro[T.modo]]}</p><div class="linha"><button class="bt c" data-a="refaz">Tentar de novo</button></div>`;
  else if (!T.op[T.modo]) c = '<p role="status">Calculando a rota...</p>';
  else if (T.modo === 'trem') {
    c = `<div class="opcoes">${T.op.trem.map((r, i) => { const n = r.trechos.filter((x) => x.tipo !== 'pe').length; return `<button data-a="opcao" data-n="${i}" aria-pressed="${T.i === i}"><span class="cadeia">${r.trechos.map(placaLinha).join('<i>›</i>')}</span><strong>${tempo(r.dur)}</strong><small>Sai ${horaNY(r.sai)}, chega ${horaNY(r.chega)}. ${n > 1 ? `${n - 1} ${n > 2 ? 'baldeações' : 'baldeação'}` : 'Direto'}</small></button>`; }).join('')}</div>
      ${botoes}`;
  } else {
    const r = T.op[T.modo];
    c = `<div class="entre"><strong>${tempo(r.dur)}</strong><span>${textoDistancia(r.dist)}${T.modo === 'carro' ? ` (${milhas(r.dist)})` : ''}</span></div>${T.modo === 'carro' ? '<p>Tempo sem trânsito. Quem dirige não mexe no celular.</p>' : '<p>Pelas ruas, com indicação de cada curva.</p>'}
      ${botoes}`;
  }
  const rodape = `<div class="linha" style="justify-content:space-between">${T.modo === 'trem' ? `<button class="rota" style="width:auto;text-align:left" data-a="soOnibus" aria-pressed="${T.soOnibus}"><u>${T.soOnibus ? 'Incluir metrô' : 'Evitar escadas: só ônibus'}</u></button>` : '<span></span>'}<button class="rota" style="width:auto" data-a="outroApp"><u>${T.modo === 'carro' ? 'Ver trânsito no Waze' : 'Outro app'}</u></button></div>`;
  return `${abas}${T.previa && T.modo === 'trem' ? '<p class="nota" style="margin:0 0 8px">Horários de amanhã às 11h, como exemplo.</p>' : ''}${c}${rodape}`;
}

const seta = (g) => `<svg width="42" height="50" viewBox="0 0 46 54" aria-hidden="true" style="transform:rotate(${Math.round(g)}deg)"><path d="M23 52V10M6 26L23 7l17 19" fill="none" stroke="#fff" stroke-width="8"/></svg>`;

// O que dizer agora: título, detalhe e seta.
export function agora(T) {
  const t = T.rota.trechos[T.trecho], prox = T.rota.trechos[T.trecho + 1], a = T.a || {};
  if (t.tipo === 'pe' || t.tipo === 'carro') {
    if (t.passos) {
      const p = t.passos[a.passo ?? Math.min(1, t.passos.length - 1)];
      return { titulo: p.fim ? `Chegando: ${T.para.nome}` : p.texto, detalhe: a.ate != null ? `em ${textoDistancia(a.ate)}` : '', giro: p.fim ? 0 : p.giro };
    }
    const fim = prox ? (prox.tipo === 'metro' ? `a estação ${t.para}` : prox.tipo === 'onibus' ? `o ponto ${t.para}` : t.para) : T.para.nome;
    return { titulo: `Ande até ${fim}`, detalhe: a.resta ? textoDistancia(a.resta) : tempo(t.dur), giro: T.giro };
  }
  return { titulo: `${t.tipo === 'metro' ? 'Metrô' : t.tipo === 'onibus' ? 'Ônibus' : 'Trem'} ${t.linha}, sentido ${t.sentido}`, detalhe: `Desça em ${t.para}, ${t.final ? 'parada final' : t.paradas === 1 ? 'próxima parada' : `${t.paradas}ª parada`}`, linha: t };
}

export function placaGuia(T) {
  const g = agora(T);
  return `<div class="guia">${T.recalculando ? 'Recalculando' : T.rota.trechos.length > 1 ? `Etapa ${T.trecho + 1} de ${T.rota.trechos.length}` : 'Rota'}</div><div class="chapa"><div aria-live="polite">${g.linha ? placaLinha(g.linha) : g.giro == null ? '' : seta(g.giro)}<div style="flex:1;min-width:0"><h1>${esc(g.titulo)}</h1><p>${esc(g.detalhe)}</p></div></div></div>`;
}

export function painelGuia(T, voz) {
  const r = T.rota, t = r.trechos[T.trecho], prox = r.trechos[T.trecho + 1];
  const chega = r.modo === 'trem' ? r.chega : Date.now() + (T.a?.total ? r.dur * (T.a.resta / T.a.total) : r.dur) * 1000;
  let extra = '';
  if (t.tipo !== 'pe' && t.tipo !== 'carro') extra = t.aviso || `Sai às ${horaNY(t.sai)}, de ${t.de}. ${t.tipo === 'metro' && T.cidade === 'nyc' ? 'Pague encostando o cartão ou o celular na catraca.' : ''}`;
  else if (prox) extra = `Depois: ${nomeTipo[prox.tipo] || ''} ${prox.linha} às ${horaNY(prox.sai)}, sentido ${prox.sentido}`;
  const passa = r.modo !== 'trem' ? '' : `<button class="bt p" data-a="avanca">${!prox ? 'Cheguei' : t.tipo === 'pe' ? 'Já embarquei' : 'Já desci'}</button>`;
  return `<div class="entre"><strong>Chega às ${horaNY(chega)}</strong><span>${esc(T.para.nome)}</span></div><p>${esc(extra)}</p>
    <div class="linha">${passa}<button class="bt c" data-a="passos">Passos</button><button class="bt c" data-a="voz" aria-pressed="${voz}">${voz ? 'Voz ligada' : 'Voz desligada'}</button></div>
    <button class="rota" data-a="encerra"><u>Encerrar rota</u></button>`;
}

export function listaPassos(rota, para) {
  const li = rota.trechos.flatMap((t) => {
    if (t.passos) return t.passos.map((p) => `<li>${esc(p.texto)}${p.dist > 20 ? `<small>${textoDistancia(p.dist)}</small>` : ''}</li>`);
    if (t.tipo === 'pe') return [`<li>Ande até ${esc(t.para === 'END' ? para.nome : t.para)}<small>${tempo(t.dur)}</small></li>`];
    return [`<li><span class="cadeia">${placaLinha(t)} <b>${horaNY(t.sai)}, ${esc(t.de)}</b></span>Sentido ${esc(t.sentido)}<small>Desça em ${esc(t.para)} às ${horaNY(t.chega)}, ${t.final ? 'parada final' : t.paradas === 1 ? '1 parada' : `${t.paradas} paradas`}</small></li>`];
  });
  return `<h2>Passos até ${esc(para.nome)}</h2><ol class="passos">${li.join('')}</ol><div class="pilha"><button class="bt c" data-a="fechaFolha">Fechar</button></div>`;
}
