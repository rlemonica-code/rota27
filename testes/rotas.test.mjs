import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { decodifica, instrucao, naLinha, acompanha, deOSRM, deMOTIS, linkUber } from '../js/rotas.js';
const le = (n) => readFile(`/home/claude/e2e/${n}`, 'utf8').then(JSON.parse).catch(() => null);
const p = (type, modifier, name = '', x = {}) => ({ name, maneuver: { type, modifier, ...x } });

test('linha codificada', () => assert.deepEqual(decodifica('_p~iF~ps|U_ulLnnqC_mqNvxq`@').map((a) => [a.lat, a.lon]), [[38.5, -120.2], [40.7, -120.95], [43.252, -126.453]]));
test('instruções em português', () => {
  assert.equal(instrucao(p('turn', 'left', 'Broadway')), 'Vire à esquerda em Broadway');
  assert.equal(instrucao(p('fork', 'slight right')), 'Mantenha-se à direita');
  assert.equal(instrucao(p('roundabout', 'right', 'Carrier Drive', { exit: 2 })), 'Na rotatória, pegue a 2ª saída, Carrier Drive');
  assert.equal(instrucao(p('arrive')), 'Você chegou');
});
test('posição na linha', () => {
  const l = naLinha({ lat: 0.0001, lon: 0.005 }, [{ lat: 0, lon: 0 }, { lat: 0, lon: 0.01 }]);
  assert.ok(Math.abs(l.fora - 11) < 1 && Math.abs(l.feito / l.total - 0.5) < 0.01);
});
test('Uber recebe o destino', () => assert.deepEqual(JSON.parse(new URL(linkUber({ lat: 1, lon: 2, nome: "Katz's & Cia", dest: 'X' })).searchParams.get('drop[0]')), { latitude: 1, longitude: 2, addressLine1: "Katz's & Cia", addressLine2: 'X' }));
test('respostas reais: ruas', async (c) => {
  for (const [n, m] of [['osrm.json', 'pe'], ['osrm-car.json', 'carro']]) {
    const j = await le(n); if (!j) return c.skip('sem amostra');
    const r = deOSRM(j, m), t = r.trechos[0]; console.log(m, t.passos.map((x) => `${x.texto} (${Math.round(x.dist)} m)`).join(' | '));
    assert.ok(Math.abs(naLinha(t.pontos[0], t.pontos).total / r.dist - 1) < 0.02);
    const meio = acompanha(r, 0, t.pontos[Math.floor(t.pontos.length / 2)]); assert.ok(meio.fora < 2 && !meio.acabou && meio.passo > 0);
    assert.ok(acompanha(r, 0, t.pontos.at(-1)).acabou);
  }
});
test('respostas reais: metrô', async (c) => {
  for (const n of ['motis.json', 'motis-orl.json', 'edge.json', 'jam.json']) {
    const j = await le(n); if (!j) return c.skip('sem amostra');
    const rs = deMOTIS(j); for (const r of rs) console.log(Math.round(r.dur / 60), 'min', r.trechos.map((t) => (t.tipo === 'pe' ? 'a pé' : `${t.tipo} ${t.linha} (${t.paradas})`)).join(' > '));
    assert.ok(rs.length); assert.ok(rs[0].trechos.every((t) => t.dur > 0));
  }
});
