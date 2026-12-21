# Rota 27
App de viagem instalável no iPhone. Os dados ficam em `roteiro.enc`, que só abre com o código da viagem. **Nunca coloque o código neste repositório.**

## Publicar
GitHub: Settings > Pages > Deploy from a branch > `main` / root.

## Ligar a sincronização
1. Em console.firebase.google.com, crie um projeto (plano gratuito) e um **Realtime Database**.
2. Em Regras, cole `firebase-regras.json` e publique.
3. Copie o endereço do banco para `config.js`.

## Instalar
No Safari, abra o endereço, toque em Compartilhar e em **Adicionar à Tela de Início**.

Testes: `npm test`. Mapa: OpenFreeMap, © OpenMapTiles, dados do OpenStreetMap. Fonte Overpass (OFL). MapLibre GL JS (BSD-3).
