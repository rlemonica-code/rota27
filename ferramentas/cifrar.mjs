// Fecha:  node ferramentas/cifrar.mjs fecha ../roteiro/roteiro.mjs CODIGO
// Abre:   node ferramentas/cifrar.mjs abre CODIGO > roteiro.json
import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { abreCofre } from '../js/cripto.js';
const [acao, a, b] = process.argv.slice(2);
const enc = new URL('../roteiro.enc', import.meta.url);
if (acao === 'fecha') {
  const dados = a.endsWith('.mjs') ? (await import(pathToFileURL(a))).default : JSON.parse(await readFile(a, 'utf8'));
  await writeFile(enc, await (await abreCofre(b)).fecha(dados, 'roteiro'));
} else console.log(JSON.stringify(await (await abreCofre(a)).abre((await readFile(enc, 'utf8')).trim(), 'roteiro'), null, 2));
