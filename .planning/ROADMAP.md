# Roadmap — Milestone v1.0: Pipeline Completo de Conteúdo

**Milestone goal:** Pipeline end-to-end que gera, produz e publica os 3 formatos (imagem, carrossel, vídeo) automaticamente no Instagram com agendamento inteligente — custo zero.

**Created:** 2026-04-10
**Granularity:** Fine
**Coverage:** 23/23 requirements mapped

---

## Phases

- [ ] **Phase 1: Fundação** — Trigger.dev + R2 configurados, schema de config do cliente operacional com secrets seguros
- [ ] **Phase 2: Geração** — Claude decide formato e gera roteiro, legenda e hashtags personalizados por nicho e idioma
- [ ] **Phase 3: Produção de Mídia** — image-task, carousel-task e video-task produzem mídia e fazem upload para R2
- [ ] **Phase 4: Publicação** — publish-task publica cada formato no Instagram com retry automático e rastreamento de status
- [ ] **Phase 4.5: Correções Críticas de Interface** — fix do model string do Gemini (runtime blocker) e contratos de interface para o pipeline-run
- [ ] **Phase 5: Orquestração** — pipeline-run coordena o fluxo completo de geração → produção → publicação
- [ ] **Phase 6: Agendamento** — três modos de agendamento (manual, IA sem dados, IA com dados) configuram crons no Trigger.dev

---

## Phase Details

### Phase 1: Fundação
**Goal**: Infraestrutura de base operacional — qualquer tarefa do pipeline consegue rodar na nuvem, acessar storage e ler a configuração do cliente de forma segura
**Depends on**: Nothing (first phase)
**Requirements**: FUND-01, FUND-02, FUND-03, FUND-04
**Success Criteria** (what must be TRUE):
  1. Um Trigger.dev task de teste pode ser disparado e executado na nuvem (ambiente de produção) sem máquina local ligada
  2. Um arquivo de teste pode ser carregado para o bucket R2 via código TypeScript e a URL pública resultante retorna o arquivo via HTTPS
  3. Um objeto de config de cliente (com nicho, tom, idioma, frequência, modo de agendamento e credenciais do Instagram) passa por parse e validação sem erros em TypeScript
  4. Nenhuma API key ou credencial sensível aparece em código ou arquivos versionados — todas lidas de Trigger.dev environment variables
**Plans**: TBD

### Phase 2: Geração
**Goal**: Claude API produz todas as decisões e textos necessários para uma publicação — formato, roteiro/slides, legenda com CTA e hashtags — personalizados pelo perfil do cliente
**Depends on**: Phase 1
**Requirements**: GER-01, GER-02, GER-03, GER-04, GER-05
**Success Criteria** (what must be TRUE):
  1. Dado o config de um cliente de nicho saúde, a generate-content task retorna um JSON com `format` (imagem / carrossel / vídeo), `script` ou `slides`, `caption` e `hashtags`
  2. O formato decidido pelo Claude varia entre execuções consecutivas (não fixa sempre o mesmo formato), refletindo lógica de diversificação
  3. A legenda gerada contém um CTA identificável e as hashtags são específicas do nicho — não tags genéricas como `#motivation`
  4. Executando a task com config em inglês, o conteúdo gerado (script, legenda, hashtags) é produzido integralmente em inglês
**Plans**: 1 plan
Plans:
- [ ] 02-01-PLAN.md — Install SDK + canary test, implement GeneratedContent schema/prompt builder/Claude client/generate-content task, unit tests
**UI hint**: no

### Phase 3: Produção de Mídia
**Goal**: Cada formato tem uma task dedicada que produz o arquivo de mídia correspondente, faz upload para R2 e retorna URL pública pronta para publicação
**Depends on**: Phase 2
**Requirements**: MEDIA-01, MEDIA-02, MEDIA-03, MEDIA-04
**Success Criteria** (what must be TRUE):
  1. image-task recebe um texto e retorna URL R2 de uma imagem PNG/JPG gerada com Pillow, acessível publicamente via HTTPS
  2. carousel-task recebe um array de slides e retorna um array de URLs R2, uma URL por slide, todas acessíveis
  3. video-task recebe um script de texto e retorna URL R2 de um arquivo MP4 que: tem narração em voz gerada por Edge TTS, está no formato 9:16 (1080×1920), dura entre 5 e 90 segundos e pesa menos de 100 MB
  4. O MP4 gerado pela video-task pode ser reproduzido normalmente — sem corrupção de arquivo
**Plans**: 3 plans
Plans:
- [ ] 03-01-PLAN.md — Infraestrutura de mídia (dependências, build extensions, script Python Pillow, helpers)
- [ ] 03-02-PLAN.md — image-task e carousel-task (geração de imagens e carrosseis com upload R2)
- [ ] 03-03-PLAN.md — video-task (slideshow com narração Edge TTS, música Pixabay, legendas FFmpeg)
**UI hint**: no

### Phase 4: Publicação
**Goal**: Cada formato pode ser publicado no Instagram de forma confiável — com retry automático em falhas e registro do status final de cada tentativa
**Depends on**: Phase 3
**Requirements**: PUB-01, PUB-02, PUB-03, PUB-04, PUB-05
**Success Criteria** (what must be TRUE):
  1. Uma imagem gerada em Phase 3 aparece publicada no Instagram do cliente via Meta Graph API — verificável acessando o perfil
  2. Um carrossel de múltiplos slides aparece publicado no Instagram (todos os slides visíveis no post)
  3. Um Reel gerado em Phase 3 aparece publicado no Instagram como Reel (aba Reels visível)
  4. Se a chamada à Meta API retornar erro 5xx ou timeout, a task tenta novamente automaticamente — o post é publicado na tentativa seguinte sem intervenção manual
  5. Após cada tentativa de publicação (sucesso ou falha), um registro com status `publicado` / `falhou` / `tentativa` é gravado e consultável nos logs do Trigger.dev
**Plans**: 1 plan
Plans:
- [x] 04-01-PLAN.md — publish-task: Meta Graph API para imagem/carrossel/reel com retry automático e logging de status
**UI hint**: no

### Phase 4.5: Correções Críticas de Interface
**Goal**: Eliminar o bug de model string do Gemini que derruba Phase 2 em runtime e documentar os contratos de interface que pipeline-run deve implementar — gate de qualidade obrigatório antes da orquestração
**Depends on**: Phase 4
**Requirements**: nenhum novo — gap closure de MISSING-02 (INT-01) e documentação de MISSING-03, MISSING-04, MISMATCH-01
**Gap Closure**: Fecha INT-01 (Gemini model string), documenta contratos para INT-03, INT-04, INT-05
**Success Criteria** (what must be TRUE):
  1. `src/generation/gemini-client.ts` usa `"gemini-2.0-flash-lite"` — o model string correto — e os testes de integração passam sem erro de modelo não encontrado
  2. `docs/interface-contracts.md` especifica as 3 traduções obrigatórias que pipeline-run deve implementar: `"video"→"reel"`, `script:string→slides:string[]`, `url→mediaUrl / urls→mediaUrls`
**Plans**: 2 plans
Plans:
- [x] 04.5-01-PLAN.md — Fix do model string do Gemini + smoke test Vitest
- [x] 04.5-02-PLAN.md — Documentação dos 4 contratos de interface para pipeline-run
**UI hint**: no

### Phase 5: Orquestração
**Goal**: Um único pipeline-run coordena o fluxo completo — lê o config do cliente, chama geração, roteia para a task de produção correta baseada na decisão de formato, e publica — tudo sem intervenção manual
**Depends on**: Phase 4
**Requirements**: ORC-01, ORC-02
**Success Criteria** (what must be TRUE):
  1. Disparar pipeline-run com um `client_id` produz um post publicado no Instagram ao final — sem nenhuma chamada manual intermediária
  2. Quando Claude decide `format: "carousel"`, pipeline-run chama carousel-task (não image-task nem video-task); quando decide `"video"`, chama video-task — o roteamento é correto para cada um dos 3 formatos
  3. Se qualquer step do pipeline falhar (geração, produção ou publicação), o erro é capturado e reportado nos logs — o pipeline não silencia falhas
**Plans**: 1 plan
Plans:
- [ ] 05-01-PLAN.md — pipeline-run: orquestracao completa geracao → producao → publicacao com roteamento por formato e contratos de interface
**UI hint**: no

### Phase 6: Agendamento
**Goal**: O pipeline dispara automaticamente nos horários certos sem ninguém apertar nada — suportando horários fixos, sugestão por IA e otimização por dados reais de engajamento
**Depends on**: Phase 5
**Requirements**: AGEN-01, AGEN-02, AGEN-03
**Success Criteria** (what must be TRUE):
  1. Com modo `manual` no config do cliente, o Trigger.dev cria crons nos horários exatos definidos e o pipeline dispara automaticamente nesses horários
  2. Com modo `ia-sem-dados`, Gemini retorna uma sugestão de horários com justificativa baseada no nicho — e esses horários são usados para configurar os crons
  3. Com modo `ia-com-dados`, o sistema busca dados diários de engajamento (reach/interactions dos últimos 30 dias) via Meta Insights API, passa para Gemini analisar, e reconfigura os crons via Trigger.dev Management API com os novos horários — sem intervenção manual
  4. Após configuração completa do agendamento, o pipeline roda de ponta a ponta (geração → produção → publicação) sem nenhuma ação manual — zero intervenção
**Plans**: 2 plans
Plans:
- [ ] 06-01-PLAN.md — Infraestrutura de agendamento + modo manual (hoursToCrons, pipeline-scheduler, setup-schedule)
- [ ] 06-02-PLAN.md — Modos IA (suggestSchedule Gemini + fetchDailyInsights Meta + integracao no setup-schedule)
**UI hint**: no

---

## Progress Table

| Phase | Plans Complete | Status | Completed |
|-------|----------------|--------|-----------|
| 1. Fundação | 1/2 | In Progress|  |
| 2. Geração | 0/1 | Planned | - |
| 3. Produção de Mídia | 0/3 | Planned | - |
| 4. Publicação | 1/1 | Complete | - |
| 4.5. Correções de Interface | 0/2 | Planned | - |
| 5. Orquestração | 0/1 | Planned | - |
| 6. Agendamento | 0/2 | Planned | - |

---

## Coverage Map

| REQ-ID | Phase | Requirement |
|--------|-------|-------------|
| FUND-01 | Phase 1 | Schema de configuração do cliente |
| FUND-02 | Phase 1 | Trigger.dev configurado com TypeScript e ambiente de produção |
| FUND-03 | Phase 1 | Cloudflare R2 com bucket público e cliente S3-compatible |
| FUND-04 | Phase 1 | Variáveis de ambiente para secrets |
| GER-01 | Phase 2 | Claude decide formato por publicação |
| GER-02 | Phase 2 | Claude gera roteiro/slides personalizado |
| GER-03 | Phase 2 | Claude gera legenda com CTA |
| GER-04 | Phase 2 | Claude gera hashtags por nicho |
| GER-05 | Phase 2 | Suporte multilingual por config |
| MEDIA-01 | Phase 3 | image-task (Pillow → R2 → URL) |
| MEDIA-02 | Phase 3 | carousel-task (Pillow multi-slide → R2 → URLs) |
| MEDIA-03 | Phase 3 | video-task (Edge TTS + FFmpeg → R2 → URL) |
| MEDIA-04 | Phase 3 | Specs do Instagram Reels respeitadas |
| PUB-01 | Phase 4 | publish-task para imagem única |
| PUB-02 | Phase 4 | publish-task para carrossel (multi-step) |
| PUB-03 | Phase 4 | publish-task para Reel |
| PUB-04 | Phase 4 | Retry automático em falha de API |
| PUB-05 | Phase 4 | Registro de status por publicação |
| ORC-01 | Phase 5 | pipeline-run orquestra fluxo completo |
| ORC-02 | Phase 5 | pipeline-run roteia para task de produção correta |
| AGEN-01 | Phase 6 | Modo manual — horários fixos via cron |
| AGEN-02 | Phase 6 | Modo IA sem dados — Gemini sugere horários |
| AGEN-03 | Phase 6 | Modo IA com dados — Meta Insights + reconfigura crons |

---

## Architecture Notes

**Stack:** TypeScript / Node.js na Trigger.dev cloud. Media production usa Pillow (Python) e FFmpeg via chamadas de processo do Node.js — o Trigger.dev build extension inclui FFmpeg automaticamente na imagem de deploy.

**Edge TTS:** Narração de vídeo usa Edge TTS (gratuito, sem restrições comerciais). ElevenLabs está fora de escopo — free tier proíbe uso comercial.

**R2 + AWS SDK v3:** `@aws-sdk/client-s3` com endpoint customizado `https://<ACCOUNT_ID>.r2.cloudflarestorage.com`. Egress é gratuito — crítico porque Meta API busca o vídeo diretamente da URL pública.

**Modelo Claude para MVP:** `claude-3-5-haiku-20241022` — mais barato e suficiente para geração de conteúdo estruturado curto.

**Limite free tier Trigger.dev:** 10 schedules. Suficiente para MVP (Rodrigo + 2-3 clientes iniciais).
