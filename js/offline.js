import { quadros } from './geo.js';

const RAIZ = 'https://tiles.openfreemap.org';
const FONTES = ['Noto Sans Regular', 'Noto Sans Bold', 'Noto Sans Italic'];
const MAX = 50e6; // limite do OpenFreeMap por download: 50 MB, 3.000 quadros, 4 pedidos juntos

export async function baixaMapa(pontos, progresso) {
  const c = await caches.open('mapa');
  const r = await fetch(`${RAIZ}/planet`);
  if (!r.ok) throw new Error('mapa');
  await c.put(`${RAIZ}/planet`, r.clone());
  const modelo = (await r.json()).tiles[0];
  const extras = ['', '@2x'].flatMap((x) => ['json', 'png'].map((t) => `${RAIZ}/sprites/ofm_f384/ofm${x}.${t}`))
    .concat(FONTES.flatMap((f) => ['0-255', '256-511', '8192-8447'].map((n) => `${RAIZ}/fonts/${encodeURIComponent(f)}/${n}.pbf`)))
    .map((u) => [u, u]);
  const lista = extras.concat(quadros(pontos).slice(0, 2900).map((q) => {
    const [z, x, y] = q.split('/');
    return [modelo.replace('{z}', z).replace('{x}', x).replace('{y}', y), `${RAIZ}/planet/_/${q}.pbf`];
  }));
  let feitos = 0, bytes = 0, falhas = 0;
  const fila = lista.values();
  const operario = async () => {
    for (const [url, chave] of fila) {
      if (bytes > MAX) return;
      if (!(await c.match(chave))) {
        try {
          const t = await fetch(url);
          if (t.ok) { const b = await t.blob(); bytes += b.size; await c.put(chave, new Response(b, { headers: { 'content-type': t.headers.get('content-type') || '' } })); }
          else if (t.status !== 404) falhas++;
        } catch { falhas++; }
      }
      progresso(++feitos / lista.length);
    }
  };
  await Promise.all([1, 2, 3, 4].map(operario));
  if (falhas || feitos < lista.length) throw new Error('incompleto');
}
