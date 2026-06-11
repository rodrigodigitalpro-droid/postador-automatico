# MELHORIAS — Postador Automático

> **Última atualização:** 2026-06-11 — criação do documento (análise completa do projeto)
> **Fontes:** 3 varreduras de código em paralelo (motor, web, infra/ops) + 3 auditorias da mesma janela de trabalho (segurança, confiabilidade, arquitetura), consolidadas e triadas (~96 achados → catálogo ativo abaixo).
> **Escopo:** este é o **backlog estratégico** do projeto. A execução detalhada de cada item vira fase no fluxo GSD (`.planning/ROADMAP.md`). Este documento diz *o quê* e *em que ordem*; o GSD diz *como*.
> **Manutenção:** ver §8 antes de editar.

---

## §1. Sumário Executivo

O produto está **em produção e validado de ponta a ponta**: estratégia de marca por IA → geração de conteúdo → curadoria com nota de qualidade → publicação automática em horário de pico → coleta de métricas → realimentação editorial → relatório semanal → respostas automáticas a comentários no tom da marca. Os pontos críticos de confiabilidade e segurança identificados em auditoria já foram corrigidos e deployados (anti-duplicação de publicação, tratamento de token expirado, rate-limits, correções de segurança no web).

**Bloqueio atual:** os créditos da API de geração (Gemini) se esgotaram — nenhum conteúdo novo é gerado até a recarga (ação do fundador, §2).

Tese dos próximos ciclos:
- **Ciclo 1 — Operar sem medo:** o sistema publica sozinho; precisa avisar sozinho quando quebra (CI, alertas, observabilidade).
- **Ciclo 2 — Qualidade do conteúdo:** vídeos com cenas reais e legendas queimadas; custo de IA sob controle.
- **Ciclo 3 — Autosserviço e retenção:** o usuário se serve sem virar ticket (configurações, recuperação de senha, avisos, conversão de trial).

Itens ativos no catálogo (§4): **54** · P0: 4 · P1: 14 · P2: 25 · P3: 11.

---

## §2. Ações do Fundador (não-código)

Estas ações **não são executáveis por sessões de IA** — dependem de painéis externos e decisões do dono.

| # | Ação | Desbloqueia | Status |
|---|------|-------------|--------|
| F-1 | **Recarregar créditos da API Gemini** (Google AI Studio → billing) | TODA a geração de conteúdo — **BLOCKER** | pendente |
| F-2 | Adicionar `RESEND_API_KEY` no ambiente de produção do motor (Trigger.dev) | Relatório semanal por e-mail | pendente |
| F-3 | Conferir `PIXABAY_API_KEY` no ambiente do motor (apenas o valor da chave, sem comentário na mesma linha) | Fotos de fundo premium no carrossel | pendente |
| F-4 | Ativar o modo **"Piloto automático com curadoria"** no card do dashboard | Publicação autônoma com gate de qualidade | pendente |
| F-5 | Adicionar a permissão `instagram_manage_comments` no app Meta (modo dev cobre a própria conta) | Respostas automáticas a comentários | pendente |
| F-6 | Submeter App Review na Meta (permissões de publicação para terceiros) | Acesso multiusuário / clientes externos | pendente |

---

## §3. Roadmap de Execução

> Ciclos são **ordinais** (sem datas). Cada ciclo puxa primeiro P0/P1 com coerência temática. Critério de pronto em 1 linha por item; detalhe vira fase GSD.

### §3.1 Ciclo 1 — "Operar sem medo"

Objetivo: nenhuma falha em produção passa despercebida; todo push é validado.

| ID | Item | Pronto quando |
|----|------|---------------|
| I-01 | CI mínimo (GitHub Actions) | Push/PR roda testes do motor + typecheck + build do web e bloqueia em falha |
| I-02 | Alertas de run FAILED no Trigger.dev | Run vermelho gera e-mail/notificação ao fundador em minutos |
| I-03 | Observabilidade central (ex.: Sentry) | Exceções de produção (web e motor) chegam num painel único com stack trace |
| I-10 | `.gitignore` para `.claude/` e `.clone/` | `git status` limpo |
| M-11 | Timeout + abort nos `fetch` de mídia externa | Nenhuma busca de foto/música pode travar uma task indefinidamente |
| I-11 | Trilha de migrations do Drizzle | Mudança de schema vira arquivo versionado, não só `push` direto |
| I-12 | Índices: `(user_id, status)` em publications; `created_at` em link_clicks | Queries do dashboard/insights cobertas por índice |

### §3.2 Ciclo 2 — "Qualidade do conteúdo"

Objetivo: reels com cara de produção profissional; custo de IA por post reduzido.

| ID | Item | Pronto quando |
|----|------|---------------|
| M-01 | Cenas de b-roll por nicho (banco de vídeos royalty-free) | Reel intercala clipes reais no ritmo da narração |
| M-02 | Legendas queimadas estilo reel | Texto sincronizado palavra a palavra, legível no mudo |
| M-03 | Música de fundo com ducking | Volume da trilha cai automaticamente sob a fala |
| M-04 | Transições e movimento (ken-burns/fade) | Nenhum corte seco entre cenas |
| M-06 | Cache de respostas de IA | Repetições de contexto não pagam nova chamada; custo por post medido e reduzido |
| M-12 | Validação de imagem antes do upload à Meta | Imagem fora do limite é rejeitada localmente com erro claro, sem queimar chamada de API |
| M-16 | Unificação dos mapas de nicho | Um único módulo alimenta fotos, música, janelas de horário e paletas |
| M-05 | Decisão sobre o renderizador HTML de carrossel (desligado) | Reativado com propósito claro OU removido junto com a dependência |

> **Verificação embutida no ciclo:** medir o tempo real de geração de vídeo com b-roll e confirmar se `maxDuration` (300s) das tasks é suficiente; se não, virar item.

### §3.3 Ciclo 3 — "Autosserviço e retenção"

Objetivo: o usuário resolve sozinho; o trial converte sozinho.

| ID | Item | Pronto quando |
|----|------|---------------|
| W-01 | Página `/settings` | Nicho/tom/frequência/idioma editáveis sem refazer onboarding |
| W-02 | Recuperação de senha | Fluxo completo de e-mail de redefinição funcional |
| W-03 | Exclusão de conta e dados (LGPD) | Usuário exclui a própria conta e dados pelo painel |
| W-07 | Lembrete de fim de trial no billing | Aviso visual com chamada para upgrade nos últimos dias do trial |
| W-06 | Toasts de feedback pós-ação | Toda ação (aprovar/regenerar/reagendar) confirma ou explica o erro na tela |
| W-04 | Aviso de conexão Instagram em risco | Token expirando ou conta desativada gera aviso visível no painel |

### §3.4 Ciclo 4+ (sem compromisso de ordem)

Stories diários · Cross-post para Facebook (mesma API) · Persistência do onboarding · Gráficos nos insights · Drag-and-drop no calendário · Horário ótimo orientado por dados reais de engajamento · Experiência multi-conta completa.

---

## §4. Catálogo Completo

> Colunas: Impacto **A**lto/**M**édio/**B**aixo · Esforço **P**equeno/**M**édio/**G**rande · Prioridade P0–P3 (definições no §8) · Ciclo C1/C2/C3/— · Status (enum no §8).

### §4.1 Motor (M-xx)

**Pipeline de vídeo e mídia**

| ID | Item | Imp. | Esf. | Prio. | Ciclo | Status |
|----|------|------|------|-------|-------|--------|
| M-01 | B-roll por nicho: buscador de clipes verticais royalty-free + montagem no ritmo da narração (`src/media/video-builder.ts`) | A | G | P1 | C2 | pendente |
| M-02 | Legendas queimadas estilo reel (upgrade do drawtext atual para sincronização palavra a palavra com estilo) | A | M | P1 | C2 | pendente |
| M-03 | Ducking da música de fundo sob a narração (filtro de áudio FFmpeg) | M | M | P1 | C2 | pendente |
| M-04 | Transições (fade/wipe) e movimento ken-burns nas cenas | M | M | P2 | C2 | pendente |
| M-05 | Decidir destino do renderizador HTML de carrossel desligado (`src/media/carousel-renderer.ts` + dependência de navegador headless): reativar ou remover | M | M | P2 | C2 | pendente |
| M-21 | Pipeline de Stories (formato 9:16 curto, validador de duração, agendamento diário) | A | G | P2 | — | pendente |
| M-22 | Cross-post para Facebook (Página vinculada; mesma Graph API do Instagram) | A | M | P2 | — | pendente |

**Geração e custo de IA**

| ID | Item | Imp. | Esf. | Prio. | Ciclo | Status |
|----|------|------|------|-------|-------|--------|
| M-06 | Cache de chamadas de IA (geração/refino) por chave de contexto — reduz as 2-3 chamadas por post | M | G | P1 | C2 | pendente |
| M-07 | Refino condicional: medir se o passe de auto-crítica ainda paga seu custo quando o gate de qualidade está ativo | M | P | P2 | C2 | pendente |
| M-08 | Modelo mais barato para tarefas não-críticas (pulso de mercado, scheduling) via env var | M | P | P2 | — | pendente |
| M-09 | Horário ótimo orientado por dados: refinar janelas por conta usando insights reais (módulos `suggestSchedule`/`fetchDailyInsights` já existem; falta cache por conta e integração) | M | M | P2 | — | pendente |
| M-10 | Chamada-para-ação orientada por dados: correlacionar cliques registrados com o texto usado e realimentar o prompt | M | M | P2 | — | pendente |
| M-23 | Voz premium (ElevenLabs) como caminho padrão para contas pagas (suporte por env já existe; ligar por plano) | M | P | P2 | — | pendente |

**Robustez**

| ID | Item | Imp. | Esf. | Prio. | Ciclo | Status |
|----|------|------|------|-------|-------|--------|
| M-11 | Timeout + AbortController em todo `fetch` de mídia externa (`image-fetcher`, `music-fetcher`, futuro b-roll) | M | P | P0 | C1 | pendente |
| M-12 | Validar tamanho/formato da imagem ANTES do upload à Meta (limite de 8 MB; falha local clara) | M | P | P1 | C2 | pendente |
| M-13 | Telemetria de fallbacks: contar quando foto/música/gate caem para o caminho degradado (hoje só log) | B | P | P3 | — | pendente |
| M-14 | Retry leve para falhas transientes do banco de imagens (HTTP 429) | B | P | P3 | — | pendente |

**Qualidade de código e testes**

| ID | Item | Imp. | Esf. | Prio. | Ciclo | Status |
|----|------|------|------|-------|-------|--------|
| M-16 | Unificar os 4 mapas de nicho hoje duplicados e inconsistentes (fotos, música, janelas de horário, paletas do gerador de imagem) num módulo único compartilhado | M | M | P1 | C2 | pendente |
| M-17 | Testes de integração do pipeline (geração → mídia → inserção, com mocks de borda) | M | G | P2 | — | pendente |
| M-18 | Polimentos de carona do motor: números mágicos → constantes nomeadas; catches silenciosos com log; padronização de logs (executar ao tocar nos arquivos) | B | P | P3 | — | pendente |
| M-19 | Corrigir erros de typecheck pré-existentes nos arquivos de teste (tipagem de mocks) | B | P | P3 | — | pendente |
| M-20 | Estabilizar o teste de TTS sensível a ambiente (timeout em rede lenta) | B | P | P3 | — | pendente |

### §4.2 Web (W-xx)

**Páginas e fluxos ausentes**

| ID | Item | Imp. | Esf. | Prio. | Ciclo | Status |
|----|------|------|------|-------|-------|--------|
| W-01 | `/settings`: editar nicho/tom/frequência/idioma pós-onboarding | A | M | P1 | C3 | pendente |
| W-02 | `/forgot-password`: fluxo de recuperação de senha (a biblioteca de auth suporta) | A | M | P1 | C3 | pendente |
| W-03 | Exclusão de conta e dados pelo painel (conformidade LGPD, art. 18) | A | M | P1 | C3 | pendente |
| W-04 | Aviso proativo de conexão em risco: token expirando / conta social desativada, visível no painel (+ futura página `/notifications` já prevista no middleware) | M | M | P2 | C3 | pendente |
| W-05 | Experiência multi-conta: fase 1 — dashboard filtra pela conta ativa; fase 2 — seletor de contas no cabeçalho | M | M | P2 | — | pendente |

**UX e conversão**

| ID | Item | Imp. | Esf. | Prio. | Ciclo | Status |
|----|------|------|------|-------|-------|--------|
| W-06 | Toasts de feedback em todas as ações (aprovar, regenerar, reagendar, salvar) | M | P | P1 | C3 | pendente |
| W-07 | Lembrete visual de fim de trial no billing com chamada de upgrade | M | P | P1 | C3 | pendente |
| W-08 | Persistir progresso do onboarding (rascunho em banco/sessão) — hoje fechar o navegador perde tudo | M | M | P2 | — | pendente |
| W-09 | Drag-and-drop no calendário para reagendar (biblioteca já instalada, não integrada) | M | G | P2 | — | pendente |
| W-10 | Gráficos nos insights (funil visual, evolução do engajamento) | M | M | P2 | — | pendente |
| W-11 | Expor no painel a nota de qualidade dos posts e as respostas automáticas a comentários | M | P | P2 | — | pendente |
| W-12 | Filtros (status/formato/período) + paginação no histórico | M | M | P2 | — | pendente |
| W-13 | Empty states e skeletons consistentes (dashboard sem posts; insights com Suspense) | M | P | P2 | — | pendente |
| W-14 | Billing: mensagem clara quando o usuário já está no plano máximo | B | P | P3 | — | pendente |
| W-15 | Metadata (title/description) por página do painel | B | P | P3 | — | pendente |

**Dados, qualidade e testes**

| ID | Item | Imp. | Esf. | Prio. | Ciclo | Status |
|----|------|------|------|-------|-------|--------|
| W-16 | Verificação de e-mail sempre ativa (mock do provedor de e-mail em dev/teste) | M | P | P2 | — | pendente |
| W-17 | Smoke tests E2E nas 3 rotas críticas (login, onboarding, billing) — hoje o web não tem nenhum teste | M | M | P2 | — | pendente |
| W-18 | Validação zod nos parâmetros das rotas de API que ainda validam manualmente | B | P | P3 | — | pendente |
| W-19 | Polimentos de carona do web: debounce no briefing; dividir componente de estratégia (~500 linhas); `aria-describedby` em formulários; centralizar badges de status (executar ao tocar nos arquivos) | B | M | P3 | — | pendente |

### §4.3 Infra / Operação (I-xx)

**CI e observabilidade**

| ID | Item | Imp. | Esf. | Prio. | Ciclo | Status |
|----|------|------|------|-------|-------|--------|
| I-01 | CI mínimo (GitHub Actions): testes do motor + typecheck + lint/build do web em todo push/PR | A | M | P0 | C1 | pendente |
| I-02 | Alertas de run FAILED no painel do orquestrador → e-mail/notificação | A | P | P0 | C1 | pendente |
| I-03 | Observabilidade central (ex.: Sentry) no web e no motor | A | M | P1 | C1 | pendente |
| I-04 | Healthcheck externo apontando para `/api/health` (monitor de uptime) | M | P | P2 | C1 | pendente |
| I-05 | Checklist/automação do deploy do motor (hoje comando manual, fácil de esquecer após merge) | M | P | P2 | — | pendente |

**Documentação**

| ID | Item | Imp. | Esf. | Prio. | Ciclo | Status |
|----|------|------|------|-------|-------|--------|
| I-06 | README raiz + README do web (setup local, arquitetura, comandos, mapa de env vars por NOME) | M | M | P1 | — | pendente |
| I-08 | Runbook de operação: o que fazer quando publicação falha / token morre / run fica vermelho | M | M | P2 | — | pendente |
| I-09 | Documentar custo por chamada de IA e limites das APIs externas | B | P | P3 | — | pendente |

**Banco e deploy**

| ID | Item | Imp. | Esf. | Prio. | Ciclo | Status |
|----|------|------|------|-------|-------|--------|
| I-10 | `.gitignore` para `.claude/` e `.clone/` (hoje untracked poluindo o status) | M | P | P0 | C1 | pendente |
| I-11 | Trilha de migrations do Drizzle (hoje só `push` direto, sem histórico de schema) | M | P | P1 | C1 | pendente |
| I-12 | Índices: composto `(user_id, status)` em publications; `created_at` em link_clicks | B | P | P2 | C1 | pendente |
| I-13 | Dependabot/Renovate para atualizações de segurança de dependências | B | P | P3 | — | pendente |
| I-14 | Documentar estratégia de backup/restore do banco (recursos nativos do provedor) | M | P | P2 | — | pendente |

---

## §5. Horizonte de Produto (apostas grandes, sem ciclo)

- **Novas redes:** Threads (API pública disponível) e TikTok — depois que o Instagram estiver multi-conta e estável.
- **Multiusuário pleno:** depende do App Review da Meta (F-6) + billing endurecido.
- **Experimentação de variações de abertura:** gerar duas variações da primeira linha do conteúdo da marca, medir engajamento orgânico e realimentar o gerador — extensão natural do ciclo de métricas existente.
- **Biblioteca de templates visuais por nicho:** ampliar o renderizador de imagem com famílias de layout selecionáveis pela estratégia.

## §6. Itens Descartados ou Consolidados

| Item original | Decisão |
|---|---|
| "Seletor multi-conta" + "dashboard sem filtro por conta" | Consolidados em **W-05** (1 item, 2 fases) |
| Números mágicos, debounce do briefing, split de componentes grandes, ARIA pontual | Agregados em **M-18** / **W-19** ("polimentos de carona") |
| "`maxDuration` 300s pode ser curto para vídeo" | Virou **verificação embutida no Ciclo 2** (§3.2), não pendência eterna |
| Caminho de fundo por IA generativa (`IMAGE_PROVIDER=ai`) | Mantido como está: infraestrutura pronta e desligada; sem demanda atual |
| Streaming de TTS | Sem dor concreta observada; descartado |
| Pooling explícito de conexões de banco no motor | O driver serverless do provedor já cobre; descartado |
| Rotação explícita de sessão na autenticação | A biblioteca de auth cobre o ciclo de vida; sem sintoma; descartado |
| "Framework completo de logs estruturados" | Coberto por **I-03** (observabilidade central); não duplicar |
| "Cobertura de testes do web" genérica | Substituída por item fechável **W-17** (smoke E2E em 3 rotas) |

## §7. Histórico de Concluídos (append-only)

| ID | Item | Concluído em | Ciclo |
|----|------|--------------|-------|
| I-07 | CLAUDE.md do projeto na raiz (visão, mapa do monorepo, ponteiros para este documento e para o ROADMAP do GSD) | 2026-06-11 | — |

> Os Sprints 1-3 (confiabilidade, segurança, autopilot com curadoria, horário ótimo, relatório semanal, respostas a comentários, funil de conversão) foram concluídos **antes** da criação deste documento e vivem no histórico do git e em `.planning/` — não são listados aqui.

## §8. Convenções de Manutenção

**Prioridades:**
- **P0** — falha silenciosa, perda de dados, obrigação legal ou bloqueio de operação confiável
- **P1** — impacto direto em receita, retenção ou qualidade percebida nas próximas semanas
- **P2** — melhoria relevante sem urgência; entra quando tangencia um ciclo temático
- **P3** — oportunista; executar apenas "de carona" ao tocar no arquivo

**Status (enum fixo):** `pendente` | `em-andamento` | `concluído:AAAA-MM-DD` | `descartado:motivo-curto`

**Regras para sessões de IA:**
1. Ler §1–§3 **antes** de propor qualquer trabalho novo.
2. Achado novo de auditoria → entra no §4 com o **próximo ID livre** do domínio (IDs são imutáveis; nunca renumerar nem reaproveitar). **Nunca criar documento paralelo de melhorias.**
3. Item concluído → atualizar status, **mover a linha do §4 para o §7** e atualizar a data do cabeçalho — na mesma sessão.
4. Descarte → mover para o §6 com motivo de 1 linha. Decisões do §6 não se reabrem sem fato novo.
5. Re-priorização → permitida, com nota no histórico de revisões abaixo.
6. Uma linha por item — detalhe de implementação pertence à fase GSD (`.planning/`), não a este documento.
7. **Conteúdo proibido neste arquivo:** valores de segredos/chaves/tokens (apenas NOMES de env vars), dados pessoais de usuários, métricas de contas específicas.
8. Teto de ~80 itens ativos: passou disso, a regra é triagem (descartar P3 antigos via §6), não crescimento.

**Histórico de revisões:**

| Data | Mudança |
|------|---------|
| 2026-06-11 | Criação — análise completa consolidada (3 varreduras + 3 auditorias), 54 itens ativos, ciclos 1-3 definidos |
