# Requirements — Milestone v1.0: Pipeline Completo de Conteúdo

**Milestone goal:** Pipeline end-to-end que gera, produz e publica os 3 formatos (imagem, carrossel, vídeo) automaticamente no Instagram com agendamento inteligente — custo zero.

**Created:** 2026-04-10
**Status:** Active

---

## v1.0 Requirements

### FUNDAÇÃO

- [x] **FUND-01**: Sistema possui schema de configuração do cliente (nicho, tom de voz, idioma, frequência de publicação, modo de agendamento, credenciais do Instagram)
- [x] **FUND-02**: Trigger.dev configurado com projeto TypeScript e ambiente de produção na nuvem
- [x] **FUND-03**: Cloudflare R2 configurado com bucket público e cliente S3-compatible funcional
- [x] **FUND-04**: Variáveis de ambiente gerenciadas de forma segura (API keys, credenciais)

### GERAÇÃO

- [ ] **GER-01**: Claude API decide automaticamente o formato de cada publicação (imagem / carrossel / vídeo) com base no nicho e histórico de formatos
- [ ] **GER-02**: Claude gera roteiro ou conteúdo de slides personalizado por nicho, tom de voz e idioma
- [ ] **GER-03**: Claude gera legenda com CTA personalizado por nicho
- [ ] **GER-04**: Claude gera hashtags específicas por nicho (não genéricas)
- [ ] **GER-05**: Sistema suporta multilingual — idioma configurável por cliente

### PRODUÇÃO DE MÍDIA

- [ ] **MEDIA-01**: image-task gera imagem única com Pillow, faz upload para R2 e retorna URL pública
- [ ] **MEDIA-02**: carousel-task gera múltiplos slides com Pillow, faz upload de todos para R2 e retorna array de URLs
- [ ] **MEDIA-03**: video-task gera narração com Edge TTS, monta vídeo com FFmpeg (slideshow de imagens + áudio + texto), faz upload para R2 e retorna URL pública
- [ ] **MEDIA-04**: Vídeos gerados respeitam especificações do Instagram Reels (MP4, 9:16, 1080×1920, 5–90s, max 100MB)

### PUBLICAÇÃO

- [ ] **PUB-01**: publish-task publica imagem única no Instagram via Meta Graph API
- [ ] **PUB-02**: publish-task publica carrossel no Instagram (fluxo multi-step: upload cada imagem → container → publish)
- [ ] **PUB-03**: publish-task publica Reel no Instagram (upload container com video_url → publish)
- [ ] **PUB-04**: Sistema executa retry automático em caso de falha na API de publicação
- [ ] **PUB-05**: Sistema registra status de cada publicação (publicado / falhou / tentativa)

### ORQUESTRAÇÃO

- [ ] **ORC-01**: pipeline-run orquestra o fluxo completo: geração → produção correta → publicação
- [ ] **ORC-02**: pipeline-run roteia para a task de produção correta com base na decisão de formato do Claude

### AGENDAMENTO

- [ ] **AGEN-01**: Modo manual — usuário define horários fixos no config, Trigger.dev cria crons correspondentes
- [ ] **AGEN-02**: Modo IA sem dados — Claude sugere horários ideais com base no nicho e boas práticas
- [ ] **AGEN-03**: Modo IA com dados — Meta Insights API retorna engajamento por hora → Claude analisa → reconfigura crons via Trigger.dev API dinamicamente

---

## Future Requirements

*(Deferred from v1.0 — revisit in v1.1)*

- Interface web / dashboard para gerenciamento de clientes
- Sistema de pagamento automatizado (cobrança manual nos primeiros clientes)
- Suporte a outras redes sociais (TikTok, YouTube Shorts, Facebook)
- Análise de métricas e engajamento (dashboard completo)
- Multi-user / agência (contas separadas por cliente via UI)
- Sistema de recrutamento de influencers

---

## Out of Scope

| Item | Reason |
|------|--------|
| Aprovação manual de conteúdo | Defeats the full-autopilot value prop — qualquer gate de aprovação quebra a promessa de zero intervenção |
| ElevenLabs TTS | Free tier proíbe uso comercial — substituído por Edge TTS (gratuito, sem restrições) |
| Interface web no MVP | Reduz complexidade — valida o core (geração + publicação) antes de construir UI |
| Outras redes sociais | Meta API é a mais madura; foco em validar no Instagram primeiro |
| Analytics / métricas | Feature de retenção, não de aquisição — irrelevante até ter usuários retidos |
| Geração de imagens por IA (DALL-E/Midjourney) | Alto custo por geração; Pillow com assets curados é mais rápido e previsível |

---

## Traceability

| REQ-ID | Phase | Status |
|--------|-------|--------|
| FUND-01 | Phase 1 | Complete |
| FUND-02 | Phase 1 | Complete |
| FUND-03 | Phase 1 | Complete |
| FUND-04 | Phase 1 | Complete |
| GER-01 | Phase 2 | Pending |
| GER-02 | Phase 2 | Pending |
| GER-03 | Phase 2 | Pending |
| GER-04 | Phase 2 | Pending |
| GER-05 | Phase 2 | Pending |
| MEDIA-01 | Phase 3 | Pending |
| MEDIA-02 | Phase 3 | Pending |
| MEDIA-03 | Phase 3 | Pending |
| MEDIA-04 | Phase 3 | Pending |
| PUB-01 | Phase 4 | Pending |
| PUB-02 | Phase 4 | Pending |
| PUB-03 | Phase 4 | Pending |
| PUB-04 | Phase 4 | Pending |
| PUB-05 | Phase 4 | Pending |
| ORC-01 | Phase 5 | Pending |
| ORC-02 | Phase 5 | Pending |
| AGEN-01 | Phase 6 | Pending |
| AGEN-02 | Phase 6 | Pending |
| AGEN-03 | Phase 6 | Pending |
