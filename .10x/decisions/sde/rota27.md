Feito: mapa, dia, viagem, parada, simulação, encontro, vaga, hotel, reservas, offline. Fora: tempo de fila dos parques, trânsito, avisos com o app fechado.
A cada publicação: trocar VERSAO em sw.js.

2026-12-21, iPhone:
- Faixas vazias em cima/embaixo no app da Tela de Início: bug do iOS 26 (WebKit 301108/301994). Correção: html/body em 100vh só em display-mode standalone; html com a cor do papel; #aviso escondido com visibility (antes aparecia embaixo das abas).
- "Me leva" abria o Google Maps web num navegador por cima: agora abre o app (comgooglemaps://, maps://, waze://) com o destino em coordenadas; se o app não abrir em 1,5 s, cai na versão web. linksRota em geo.js, com teste.
- Caminho pelas ruas no mapa (linha azul) até a próxima parada, do servidor público routing.openstreetmap.de (a pé ou de carro), com distância e tempo reais na placa; o mapa enquadra você e o destino. Sem internet ou na simulação: volta à linha reta. Manda a posição (5 casas) a esse servidor.
- sw.js VERSAO app-3.
