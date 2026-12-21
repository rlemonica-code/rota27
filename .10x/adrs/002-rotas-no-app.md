# ADR-002: rotas dentro do app
**Status:** proposto. **Data:** 2026-12-21
**Contexto:** o usuário quer ser guiado sem sair do app: a pé, metrô, ônibus, carro e Uber, sem pagar.
**Decisão:** OSRM da FOSSGIS para ruas; Transitous (MOTIS) para metrô e ônibus; link universal do Uber.
**Alternativas:** Google Directions (chave e cobrança); GTFS da MTA no aparelho (funciona sem internet, mas é pesado e só cobre NYC).
**Consequências:** código precisa de licença aberta e uso não comercial (regra do Transitous); sem trânsito ao vivo; saída e destino vão para os serviços de rota; sem garantia de disponibilidade.
