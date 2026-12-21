// Confere o mapa de fundo sem precisar do código da viagem. ?orl mostra Orlando.
import * as maplibre from '../vendor/maplibre-gl.mjs';
const orl = location.search === '?orl', erros = [];
const m = new maplibre.Map({ container: 'mapa', style: '../mapa-estilo.json', center: orl ? [-81.46, 28.45] : [-73.982, 40.755], zoom: orl ? 11 : 15, attributionControl: { compact: true } });
m.on('error', (e) => erros.push(e.error?.message || 'erro'));
m.on('idle', () => { document.getElementById('res').textContent = `pronto, ${m.queryRenderedFeatures().length} elementos, erros: ${erros.join('; ') || 'nenhum'}`; });
