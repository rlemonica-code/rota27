# ADR-001: PWA estática com sala cifrada no Firebase
**Status:** aceito. **Data:** 2026-12-21
**Contexto:** app para dois iPhones, sem Mac, com GPS, uso sem internet e hospedagem gratuita em repositório público.
**Decisão:** PWA sem etapa de build; MapLibre + OpenFreeMap; roteiro cifrado (AES-GCM, chave PBKDF2 do código da viagem); sincronização por REST/EventSource no Firebase Realtime Database, com vence-a-mais-nova.
**Alternativas:** app Swift (GPS em segundo plano, mas exige Mac e conta paga); Supabase (pausa projeto gratuito parado); Google Maps SDK (chave e cobrança).
**Consequências:** posição só com o app aberto na tela; quem tem o código vê tudo; perder o código exige gerar outro.
