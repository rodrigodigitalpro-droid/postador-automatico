# MELHORIAS — Postador Automático

> **Última atualização:** 2026-06-23 — M-62 (reforma do reel: planejador de conteúdo + b-roll com UI real, mata o genérico) + M-61 (anti-repetição de TÓPICO: conteúdo autoral/diverso) + M-60 (posts de texto puro nativos no Threads, gated F-21) + M-59 (imagem REAL da ferramenta nos slides: logo.dev/F-20 + screenshot Microlink/F-22) + M-57 (numeração do carrossel "dramatic": fim do "1.1") + M-58 (carrossel NATIVO no Threads + princípio de adaptação por plataforma) + fix contraste do @handle; antes: W-43 Painel Status da Automação + W-44 Feed de Atividade + M-56 E-mail ao publicar (transparência); antes: M-53 v3 (loop por emenda gramatical + flowPrompt fiel + prefixo fala exata PT-BR sem legenda); antes: M-55 (remoção de marca d'água do Flow, gated off) + M-54 SFX on; antes: W-41, W-40, W-39, M-50, W-38, M-49, M-48, M-47, W-36, M-46, W-35, W-34, M-44, M-45, W-33, W-32, W-31, W-30, W-29, M-43, W-28, W-27, M-42, I-03, M-41, W-22..W-26
> **Fontes:** 3 varreduras de código em paralelo (motor, web, infra/ops) + 3 auditorias da mesma janela de trabalho (segurança, confiabilidade, arquitetura), consolidadas e triadas (~96 achados → catálogo ativo abaixo).
> **Escopo:** este é o **backlog estratégico** do projeto. A execução detalhada de cada item vira fase no fluxo GSD (`.planning/ROADMAP.md`). Este documento diz *o quê* e *em que ordem*; o GSD diz *como*.
> **Manutenção:** ver §8 antes de editar.

---

## §1. Sumário Executivo

O produto está **em produção e validado de ponta a ponta**: estratégia de marca por IA → geração de conteúdo → curadoria com nota de qualidade → publicação automática em horário de pico → coleta de métricas → realimentação editorial → relatório semanal → respostas automáticas a comentários no tom da marca. Os pontos críticos de confiabilidade e segurança identificados em auditoria já foram corrigidos e deployados (anti-duplicação de publicação, tratamento de token expirado, rate-limits, correções de segurança no web).

**Bloqueio atual:** os créditos da API de geração (Gemini) se esgotaram — nenhum conteúdo novo é gerado até a recarga (ação do fundador, §2).

**Ciclos 1, 2 e 3: EXECUTADOS e deployados em 2026-06-11** (ver §7):
- **Ciclo 1 — Operar sem medo:** ✅ CI em todo push, watchdog de falhas + health ping com alerta por e-mail, timeouts, índices, trilha de migrations.
- **Ciclo 2 — Qualidade do conteúdo:** ✅ reels com b-roll real + ducking + fades (smoke e2e validado), perfil único de nicho, validação pré-Meta, custo de IA reduzido.
- **Ciclo 3 — Autosserviço e retenção:** ✅ /settings, recuperação de senha, exclusão LGPD, lembrete de trial, toasts, aviso de conexão em risco.

Itens ativos no catálogo (§4): **34** · P0: 0 · P1: 3 (I-06 README + W-43/W-44 transparência deployados) · P2: 20 (M-56 transparência deployado) · P3: 11.

---

## §2. Ações do Fundador (não-código)

Estas ações **não são executáveis por sessões de IA** — dependem de painéis externos e decisões do dono.

| # | Ação | Desbloqueia | Status |
|---|------|-------------|--------|
| F-1 | **Recarregar créditos da API Gemini** (Google AI Studio → billing) | TODA a geração de conteúdo — **BLOCKER** | pendente |
| F-2 | Adicionar `RESEND_API_KEY` no ambiente do **MOTOR** (Trigger.dev → Environment Variables, Production) — habilita e-mails de falha, sucesso de publicação e relatório semanal. Sem ela, o motor degrada gracioso: continua publicando normalmente, sem enviar e-mail | Relatório semanal por e-mail + e-mail ao publicar (M-56) | pendente |
| F-3 | Conferir `PIXABAY_API_KEY` no ambiente do motor (apenas o valor da chave, sem comentário na mesma linha) | Fotos de fundo premium no carrossel | pendente |
| F-4 | Ativar o modo **"Piloto automático com curadoria"** no card do dashboard | Publicação autônoma com gate de qualidade | pendente |
| F-5 | Adicionar a permissão `instagram_manage_comments` no app Meta (modo dev cobre a própria conta) | Respostas automáticas a comentários | pendente |
| F-6 | Submeter App Review na Meta (permissões de publicação para terceiros) | Acesso multiusuário / clientes externos | pendente |
| F-7 | Criar monitor de uptime externo gratuito (ex.: UptimeRobot) apontando para `/api/health` do painel | Cobertura de queda TOTAL (o watchdog interno roda dentro do próprio motor) | pendente |
| F-8 | Criar projeto no Sentry (plano gratuito) e definir `NEXT_PUBLIC_SENTRY_DSN` no env da Vercel + `SENTRY_DSN` no env do Trigger.dev — **código já integrado (I-03 concluído), só falta colar o DSN** | Observabilidade central de exceções | pendente |
| F-9 | Definir `ALERT_EMAIL` no ambiente do motor (opcional — sem ela o watchdog usa o e-mail do primeiro usuário) | Destinatário explícito dos alertas de produção | pendente |
| F-10 | Criar app no TikTok for Developers e submeter à auditoria da Content Posting API (1-2 semanas) | Cross-post TikTok (M-28) | pendente |
| F-11 | Solicitar acesso ao tier padrão da LinkedIn Community Management API (formulário + caso de uso) | Carrossel LinkedIn (M-29) | pendente |
| F-12 | No app Meta: adicionar o caso de uso **"Threads API"** e copiar `THREADS_APP_ID`/`THREADS_APP_SECRET` para o env da Vercel (+ redirect `/api/auth/threads/callback`) | Botão "Conectar Threads" funcional (M-26) | pendente |
| F-13 | No Google Cloud Console: adicionar redirect `/api/auth/youtube/callback` ao OAuth client, habilitar escopo `youtube.upload` no consent, e copiar `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` também para o env do MOTOR (Trigger.dev) | Botão "Conectar YouTube" + publicação de Shorts (M-27) | pendente |
| F-14 | Criar conta em provedor de avatar (HeyGen recomendado: API + verificação de consentimento), gravar o vídeo de consentimento com o próprio rosto, criar o avatar e fornecer `HEYGEN_API_KEY` + avatar id | Apresentador clone (M-35) | pendente |
| F-15 | No ElevenLabs: clonar a própria voz (1-2 min de áudio limpo) e fornecer `ELEVENLABS_API_KEY` + voice id no env do motor (TTS premium já suporta) | Voz do clone (M-35) + narração premium dos reels | pendente |
| F-16 | Popular a biblioteca de trilhas no R2: em `pixabay.com/music`, baixar 4-6 faixas por mood e subir no bucket nas pastas `music/energetic/`, `music/uplifting/`, `music/chill/`, `music/cinematic/`, `music/dark/`, `music/electronic/`, `music/acoustic/` (formato .mp3; licença Pixabay Content License = uso comercial OK sem atribuição). Priorize energetic/uplifting/chill/electronic (cobrem os nichos atuais) | **Música de fundo dos reels** (M-41) — sem isso os vídeos saem só com narração | pendente |
| F-17 | Definir `TRIGGER_SECRET_KEY` (a chave de PRODUÇÃO do Trigger.dev, prefixo `tr_prod_`) no env da Vercel — Settings → Environment Variables, escopo Production | **Botão "Regenerar"** (W-34) — sem ela o painel não consegue pedir um post novo ao motor (mostra erro claro) | pendente |
| F-18 | No env do **MOTOR** (Trigger.dev → Environment Variables, Production): setar `IMAGE_PROVIDER=ai-cover` | **Capa do post gerada por IA** (M-47) — reusa a `GEMINI_API_KEY` que já está lá (sem chave nova); sem isso, a capa segue foto do Pixabay | pendente |
| F-19 | No env da **Vercel** (Production): copiar as 5 chaves do R2 que já existem no motor (Trigger.dev) — `CLOUDFLARE_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`, `R2_PUBLIC_DOMAIN` | **"Enviar meu vídeo"** (W-41) — o upload do vídeo precisa do R2 no painel; sem isso o botão mostra erro claro | pendente |
| F-20 | Criar conta grátis no **logo.dev** e setar `LOGO_DEV_TOKEN` (token publicável `pk_...`, free tier) no env do **MOTOR** (Trigger.dev, Production) | **Logo real da ferramenta** nos slides do carrossel (M-59) — sem ele, os slides seguem com gradiente/IA (fallback gracioso). Config única, sem upload por post | **feito 2026-06-23** |
| F-21 | **(Agora no painel — M-60b)** A cadência do texto puro do Threads virou um seletor em **/settings → "Agenda do piloto automático" → "Threads — texto puro"** (Desligado / 1h / 2h / … / 24h), por conta e editável sem deploy. O env `THREADS_TEXT_INTERVAL_HOURS` no MOTOR continua valendo como **fallback global opcional** (a coluna do painel manda quando > 0) | **Posts de texto puro no Threads** (M-60) — liga/edita direto no painel | **feito 2026-06-23 (painel)** |
| F-22 | (Opcional, **recomendado p/ reels**) No env do MOTOR: `TOOL_SCREENSHOT=on` (e, se quiser mais limite, `MICROLINK_API_KEY`) | **UI real da ferramenta**: fundo do slide de carrossel (M-59) **E b-roll dos reels** (M-62/F2 — a ferramenta EM USO, mata o b-roll genérico de IA). Sem ele: slides usam logo+gradiente e reels usam IA. Free tier Microlink ~50/dia | feito 2026-06-23 |
| F-23 | (Opcional) No env do MOTOR: `TALKINGHEAD_SILENCE_CUT=on` | **Corte de silêncio** nos reels (M-62/F1.D — remove pausas > 0.6s, dá ritmo de short-form). Sem ele, o reel mantém as pausas. Fallback total se falhar | pendente (opcional) |
| F-24 | **(OBRIGATÓRIO ANTES do deploy do M-60b)** No **Neon → SQL Editor**, aplicar a migração `web/drizzle/0006_add_threads_text_interval_hours.sql`: `ALTER TABLE "social_accounts" ADD COLUMN "threads_text_interval_hours" integer DEFAULT 0 NOT NULL;`. Só DEPOIS dar push (Vercel auto-deploya) e fazer o deploy do MOTOR — senão o `SELECT *` do Drizzle pede a coluna inexistente e quebra /settings + o cron | **Cadência do Threads no painel** (M-60b) — pré-requisito de banco | pendente |

---

## §3. Roadmap de Execução

> Ciclos são **ordinais** (sem datas). Cada ciclo puxa primeiro P0/P1 com coerência temática. Critério de pronto em 1 linha por item; detalhe vira fase GSD.

### §3.1 Ciclo 1 — "Operar sem medo" — ✅ CONCLUÍDO (2026-06-11)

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

### §3.2 Ciclo 2 — "Qualidade do conteúdo" — ✅ CONCLUÍDO (2026-06-11)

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

> **Verificação embutida no ciclo:** ✅ RESPONDIDA — reel b-roll de 3 cenas levou 52s no smoke test local; `maxDuration` 300s tem folga ~5x.

### §3.3 Ciclo 3 — "Autosserviço e retenção" — ✅ CONCLUÍDO (2026-06-11)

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
| M-21 | Pipeline de Stories (formato 9:16 curto, validador de duração, agendamento diário) | A | G | P2 | — | pendente |
| M-24 | Movimento ken-burns em cenas estáticas (polish além do fade-in já entregue) | B | M | P3 | — | pendente |
| M-55 | **Remoção de marca d'água do Flow** — apaga o logo ✦ do Google Flow do canto inferior direito do clipe de avatar ANTES da edição (face/split/PIP herdam a fonte limpa, então cobre todos os layouts com uma passada). Filtro `delogo` do ffmpeg (CPU-only, zero dependência nova), calibrado no clipe real (frações 0.769/0.861/0.133/0.081); usa a resolução real do clipe via ffprobe. **Gated por `FLOW_WATERMARK_REMOVAL` (default OFF)** — decisão de produto: não auto-remover marca do Google pra todo usuário (risco de ToS do negócio se virar SaaS). Status: construído + calibrado, aguardando ativação | M | P | P2 | — | construído (gated off) |

**Multiplataforma** (priorizada por benchmarks de engajamento 2025/2026 — Socialinsider, Rival IQ, Buffer, SociaVault; detalhes no §5)

| ID | Item | Imp. | Esf. | Prio. | Ciclo | Status |
|----|------|------|------|-------|-------|--------|
| M-26 | Cross-post para **Threads** — publicador + OAuth + seletor PRONTOS; falta só a credencial (F-12) | A | M | P1 | — | em-andamento |
| M-27 | Cross-post para **YouTube Shorts** — publicador + OAuth + seletor PRONTOS; falta só a config Google (F-13) | A | M | P2 | — | em-andamento |
| M-31 | Renovação automática do token do Threads (th_refresh_token, ~60 dias — análogo ao refresh do Instagram) | M | P | P2 | — | pendente |
| M-28 | Cross-post para **TikTok** (3,7-4,9% eng.; Content Posting API exige auditoria de 1-2 semanas — ação F-10 do fundador) | A | G | P2 | — | pendente |
| M-29 | Carrossel para **LinkedIn** (21,8% eng. mediano em carrossel-documento — 3x vídeo; API em tier restrito, exige solicitação formal — F-11) | A | G | P2 | — | pendente |
| M-22 | Cross-post para Facebook (mesma Graph API; engajamento orgânico de só 0,15% — distribuição secundária, não crescimento) | B | M | P3 | — | pendente |

**Geração e custo de IA**

| ID | Item | Imp. | Esf. | Prio. | Ciclo | Status |
|----|------|------|------|-------|-------|--------|
| M-07 | Refino condicional: medir se o passe de auto-crítica ainda paga seu custo quando o gate de qualidade está ativo (aguarda dados de produção) | M | P | P2 | — | pendente |
| M-09 | Horário ótimo orientado por dados: refinar janelas por conta usando insights reais (módulos `suggestSchedule`/`fetchDailyInsights` já existem; falta cache por conta e integração) | M | M | P2 | — | pendente |
| M-10 | Chamada-para-ação orientada por dados: correlacionar cliques registrados com o texto usado e realimentar o prompt | M | M | P2 | — | pendente |
| M-23 | Voz premium (ElevenLabs) como caminho padrão para contas pagas (suporte por env já existe; ligar por plano) | M | P | P2 | — | pendente |
| M-25 | "Sementes de perspectiva": campo onde o dono registra opiniões/dados/casos próprios que a IA incorpora aos posts — o anti-slop que os algoritmos de 2026 exigem (LinkedIn LLM-powered pune conteúdo genérico) | A | M | P2 | — | pendente |
| M-35 | **Apresentador clone (avatar com o rosto do dono)**: pipeline roteiro → voz clonada (ElevenLabs, env já suportado) → vídeo talking-head via API de avatar (HeyGen/D-ID) → intercalado com as cenas de b-roll existentes no video-builder + legendas. Formato "talking head + b-roll" = o padrão de autoridade pessoal. Gated por F-14/F-15; SEMPRE com consentimento verificado do dono do rosto | A | G | P1 | — | pendente |
| M-36 | **Modo apresentador híbrido (ZERO ferramenta externa)**: o dono faz upload de ~10 clipes-base de si mesmo (gravados 1x/mês no celular); o video-builder os intercala como abertura/costura/fechamento dos reels com voiceover + b-roll + legendas. Rosto REAL sem assinatura nem GPU; trade-off: sem lipsync (voiceover). Upload no painel (R2) + prioridade no compositor. **DECISÃO (pesquisa 2026-06-18, reproduzir @odanilogato): este é o Caminho A RECOMENDADO** — talking-head com voz REAL do dono reusa ~80% do `video-builder.ts` (legenda karaokê + manchete + música/ducking + b-roll JÁ prontos); a lacuna é só ingerir o clipe do rosto + trocar o TTS pelo áudio real + alinhar a legenda à fala (Whisper). Avatar pago (M-35/HeyGen/Argil) fica só **Fase 2** (US$40-150/mês + rótulo de "mídia de IA" obrigatório que mata a confiança da marca pessoal). Veo/Flow descartado pra apresentador (rosto drifta entre vídeos). Entregar como flag `VIDEO_STYLE=talkinghead` sem quebrar o reel TTS atual. Aguarda clipe de teste do fundador antes de codar. | A | M | P1 | — | pendente |
| M-38 | **Voz própria narrada (identidade sem clone)**: fila de roteiros no painel onde o dono grava a narração no celular (~15 min/semana); o motor monta o vídeo com a voz REAL dele em vez de TTS. Autenticidade máxima a custo zero; semi-automático por natureza | A | M | P2 | — | pendente |
| M-51 | **Auto-divulgação "feito com IA" por post (compliance Meta 2026)**: quando a mídia do post for gerada por IA — capa Gemini (M-47) ou reel com narração TTS — o motor anexa uma linha discreta de divulgação na legenda (ex.: "🤖 narração feita com IA", "🎨 imagem criada com IA"). Cobre a política da Meta no nível CERTO (rótulo "Informações de IA" por-post; voz/vídeo de IA = categoria mais vigiada, risco de até ~80% de queda de alcance se for tratado como enganoso). **NÃO** ativar o toggle de perfil "Criador de conteúdo de IA" (opcional, sem penalidade por deixar off, e carimba a CONTA TODA — inclusive reels de rosto/voz reais do M-36 — como IA, matando a autenticidade). Posts de texto puro + reels com rosto+voz reais (M-36) NÃO recebem a linha (não são mídia de IA). Anúncios pagos exigem divulgação obrigatória — fora do escopo orgânico atual. Flag `AI_DISCLOSURE` (default on). Dúvida do fundador no teste (print do "Editar perfil") | A | P | P1 | — | pendente |
| M-53 | **Roteirista credit-aware (gerador de roteiros de vídeo de avatar)**: módulo `src/generation/script-writer.ts` + task `video-script-task` + página `/roteiros` no painel. **Tabela de créditos** do Omni Flash 9:16 (`CREDIT_COST = {4:7, 6:10, 8:12, 10:15}`); **planejador** (`planScenes`) que dimensiona a DURAÇÃO e o nº de cenas (6-8) pelos créditos restantes do mês (default 1000/mês, ~10 vídeos), preferindo cenas LONGAS (mais conteúdo) e reduzindo só quando o orçamento aperta. **Contabilidade**: `remaining = monthlyCreditBudget − Σ(creditsEstimated dos roteiros do mês civil)`; `perVideoBudget = max(60, floor(remaining / max(1, videosPerMonth − scriptsFeitosNoMes)))`. **Copy** clonada dos FRAMEWORKS PÚBLICOS de Hormozi/Schwartz/Halbert/Ogilvy SEM impersonar nem citar esses copywriters no conteúdo — só as técnicas, na VOZ do dono (@handle da conta). **Estrutura** gancho → 3 IAs reais nomeadas (1 cena cada, com diferencial + b-roll) → payoff → CTA (comentar PALAVRA-CHAVE pelos links + follow); identidade visual TRAVADA entre cenas; cada cena traz fala+cenário+câmera+roupa+iluminação+mic+broll+"prompt pronto pro Flow". Pesquisa de tendência real via Gemini com **google_search grounding** (2 chamadas: 1 grounded p/ tema+3 ferramentas, 1 JSON p/ estruturar — grounding não combina com JSON forçado). **Cadência alvo**: ~2-3 reels de avatar/semana + imagens/carrosséis nos demais dias. Hoje **on-demand** (botão "Gerar roteiro agora"); fiação na agenda do autopilot (M-33, "dias de avatar") documentada em `trigger/video-script-task.ts` mas ainda não ligada. DB: tabela `video_scripts` + colunas nullable `monthly_credit_budget`/`videos_per_month` em `social_accounts` (migração `0003_add_video_scripts_and_credit_budget`). Referência: protótipos aprovados em `Desktop/reel-teste/roteirista_proto.py` + `roteiro_exemplo.md`. **v2 (deployada vouefql5)**: (1) formato VARIÁVEL por rotação determinística — ferramentas/tutorial/erro/mito/notícia (`ScriptFormat`/`SCRIPT_FORMATS`), pra não repetir; (2) b-roll concreto por cena (nunca "none"); (3) gancho afiado (HOOK TEST na cena 1); (4) contador esperto — `creditsEstimated` só desconta de roteiros `used=true` (botão "Marcar como usado" + colunas `format`/`used`/`usedAt`, migração 0005). **CTA = só engajamento** (save/share/follow/opinião) — NUNCA promete enviar guia/link/material (correção crítica: não havia entrega nem material). **DEPLOYADO** (motor + painel; migrações 0003+0005 no Neon; geração v2 validada em runtime nos formatos erro/notícia). PENDENTE: ligar na agenda do autopilot (dias de avatar) pra virar automático | A | M | P1 | — | deployado (on-demand) |

> **Correção do modelo de crédito do Flow — 2026-06-21**
>
> Custo real do Flow corrigido: cena encadeada por referência (consistência do avatar) = 20 créditos FLAT, independente da duração. A DURAÇÃO da cena encadeada é HERDADA da Cena 1 ("com base no elemento"): se a Cena 1 tem 10s, TODAS as cenas saem com 10s (não há 8s fixo). `creditsEstimated` e `planScenes` calculam `custoBase(cena1) + (N-1)×20`; o modelo antigo subestimava ~23%. Ex.: 6 cenas = 115 cr, 8 cenas = 155 cr. Duração total = `sceneCount × sceneDurationS`. Default `sceneDurationS = 10` (mais conteúdo por cena pelo mesmo custo flat). `flowPrompt`: completo só na Cena 1; nas Cenas 2..N é só a fala (geradas referenciando a cena anterior + colando a fala). Painel `/roteiros` em 2 blocos. Corrigido em `src/generation/script-writer.ts` + `web/components/script-list.tsx`.

> **Roteirista v3 — 2026-06-21**
>
> **Opção "Roteiro em loop"** (toggle no `/roteiros`, default off): loop perfeito por EMENDA GRAMATICAL — a última fala termina numa oração aberta que emenda diretamente na primeira frase no replay automático, sem repetição de conteúdo. A CTA única continua posicionada no fim, antes do gancho de emenda (nunca no meio do vídeo). Implementada como flag `loop: boolean` em `ScriptRequest`, propagada por `video-script-task` → `script-writer` → UI (`generate-script-button` / `script-list`).
>
> **flowPrompt fiel ao fluxo do Flow**: prompt COMPLETO (cenário + câmera + roupa + iluminação + mic + b-roll + fala) apenas na Cena 1; Cenas 2-N enviam ao Flow SOMENTE a fala (produzidas referenciando a cena anterior via "com base no elemento"), reduzindo tokens e evitando conflito de instruções visuais entre cenas.
>
> **Prefixo obrigatório na fala**: `"FALA EXATA EM PORTUGUÊS DO BRASIL E SEM LEGENDA"` antes de cada fala gerada. Garante dois contratos: (1) o Flow não altera o idioma nem mistura palavras em inglês; (2) o Flow não queima legenda embutida no vídeo, o que colidiria com a legenda amarela karaokê do Postador (M-54) e ocultaria os créditos do fundador. Removida qualquer instrução de legenda dos prompts do Flow.

| M-54 | **Doutrina @odanilogato (aproximar os reels do padrão aprovado pelo fundador)**: 5 melhorias no motor de vídeo a partir da análise dos 7 reels do @odanilogato (882K seguidores). (1) **LEGENDA AMARELA UNIVERSAL** — os reels automáticos (`buildVideo`/`buildBrollVideo` via `buildSubtitleFilters`) trocam a legenda BRANCA-com-caixa pelo MESMO estilo karaokê do talking-head: amarela `0xFFE500`, CAIXA ALTA, `fontsize=56`, `borderw=6` preto + sombra, SEM box, y≈80%; sincronia proporcional por palavras preservada. (2) **HOOK VERMELHO 0-3s** — `buildRedHookFilters(hookFrase)` desenha uma TARJA vermelha (`box=1 boxcolor=red@0.9 boxborderw=22`) com texto BRANCO CAIXA ALTA bold (Inter-Bold) no terço superior, `between(0.2,3.0)`, substituindo a manchete branca M-37 nos reels; fallback p/ 1ª frase do roteiro se `hookFrase` vier vazio (nunca fica sem hook). **Bug corrigido**: no concat demuxer cada still é 1 frame só (PTS no início do slot), então o `enable=between(t,0.2,3)` nunca disparava — `fps=30` ANTES dos drawtext em `buildVideo` expande o still e o `t` passa a avançar (afeta tb a manchete M-37 legada). (3) **CONTEÚDO DOUTRINA** — schema `generated-content.ts` ganha `hookFrase?` no formato "video"; `build-prompt.ts`+`gemini-client.ts` (formato video) e `script-writer.ts` (Roteirista) instruem a IA a produzir a frase-âncora (5-9 palavras, caixa alta) + a estrutura: loop aberto, credencial + FOLLOW PRECOCE (~15-25s antes do payoff), empilhamento 6-12 itens com prova (lista salvável), comando de interação (salva/pausa/compartilha) e CTA DUPLO honesto (seguir + link na bio); regra de integridade mantida (link-na-bio OK, NUNCA prometer envio por DM/comentário). (4) **QC GATE DE REEL** — `quality-gate.ts` injeta o CHECKLIST da doutrina só p/ video (hook nos 3s, legenda o vídeo todo, ≥5 itens, follow precoce, interação, CTA final, 60-150s, newsjacking); alimenta o refino M-42. (5) **SFX SINTÉTICOS** — `applyReelSfx` gera via ffmpeg (sem assets) impacto no hook + whoosh nas trocas de cena + riser antes do CTA, mixados em volume baixo (0.18) sobre o áudio; LIGADO por padrão (default "on") com fallback gracioso (falhou → reel sai sem SFX, nunca quebra); desliga com `REEL_SFX=off` se algum render soar carregado. **CONTRATO `hookFrase`**: gerado em `gemini-client`/`script-writer`, plumbado por `produce-media.ts` → `video-task.ts` → builders. Validado por render local (frames `reel-teste/doutrina_check_hook.png` + `doutrina_check_legenda.png`). Verde: typecheck raiz + web tsc + `next build` + vitest generation/media (135 pass). **DEPLOYADO** (motor w5b1n9b1 + painel); geração validada em runtime (hookFrase "PARE DE PERDER HORAS FAZENDO ISTO" + loop aberto + follow precoce + comando salva + CTA duplo honesto). SFX sintéticos aprovados pelo fundador e ativados em produção (default on, 2026-06-21) | A | M | P1 | — | deployado (SFX on) |

> **Reforços da doutrina M-54 — 2026-06-21**
>
> **CTA honesta v2**: proibido prometer "link na bio" / "no perfil" e entrega por DM ou comentário — essas promessas nunca se cumprem e corroem a confiança. O caminho honesto é listar os links REAIS diretamente na LEGENDA do post e a CTA deve apontar para a legenda ("links na descrição"). Detector programático adicionado ao quality-gate (`detectCtaViolations` — regex PT cobrindo "link na bio", "no perfil", "me envia DM", "comenta aqui", "nos comentários"); violações reprovam o conteúdo ANTES de chegar à IA, eliminando o problema na raiz. Testes positivos e negativos incluídos em `quality-gate.test.ts`.
>
> **Coerência narrativa**: o roteiro de vídeo agora é UM vídeo coeso, não "posts colados". Estrutura obrigatória: **hook** (0-3s) → **body de puro valor** (falas conectadas em progressão lógica, SEM CTA no meio) → **CTA única só na cena final**. Removidos o "follow precoce" (~15-25s no meio do vídeo) e os comandos de interação no corpo (save/pausa/compartilha dentro do fluxo de conteúdo) — ajuste da doutrina @odanilogato por feedback direto do fundador. A instrução atualiza `build-prompt.ts`, `gemini-client.ts` (formato video) e `script-writer.ts`.

**Robustez**

| ID | Item | Imp. | Esf. | Prio. | Ciclo | Status |
|----|------|------|------|-------|-------|--------|
| M-56 | **E-mail ao dono quando publica** (`publish-approved.ts`): após confirmação de publicação bem-sucedida em qualquer rede, o motor envia um e-mail de confirmação ao dono reusando o cliente Resend existente (mesmo cliente do relatório semanal e dos alertas do watchdog). Gated por `RESEND_API_KEY` no env do motor (F-2) — sem ela o motor degrada gracioso: publica normalmente, sem e-mail. **DEPLOYADO** 2026-06-21 | M | P | P2 | — | deployado |
| M-13 | Telemetria de fallbacks: contar quando foto/música/b-roll/gate caem para o caminho degradado (hoje só log) | B | P | P3 | — | pendente |
| M-14 | Retry leve para falhas transientes do banco de imagens (HTTP 429) | B | P | P3 | — | pendente |

**Qualidade de código e testes**

| ID | Item | Imp. | Esf. | Prio. | Ciclo | Status |
|----|------|------|------|-------|-------|--------|
| M-17 | Testes de integração do pipeline (geração → mídia → inserção, com mocks de borda) | M | G | P2 | — | pendente |
| M-18 | Polimentos de carona do motor: números mágicos → constantes nomeadas; catches silenciosos com log; padronização de logs (executar ao tocar nos arquivos) | B | P | P3 | — | pendente |
| M-19 | Corrigir erros de typecheck pré-existentes nos arquivos de teste (tipagem de mocks) | B | P | P3 | — | pendente |
| M-20 | Estabilizar o teste de TTS sensível a ambiente (timeout em rede lenta) | B | P | P3 | — | pendente |

### §4.2 Web (W-xx)

**Páginas e fluxos ausentes**

| ID | Item | Imp. | Esf. | Prio. | Ciclo | Status |
|----|------|------|------|-------|-------|--------|
| W-05 | Experiência multi-conta: fase 1 — dashboard filtra pela conta ativa; fase 2 — seletor de contas no cabeçalho | M | M | P2 | — | pendente |
| W-20 | Página `/notifications` (central de avisos; rota já prevista no middleware — o aviso de conexão em risco já existe no dashboard) | M | M | P2 | — | pendente |
| W-37 | **"Comentário → DM automática"** (estilo ManyChat, lead-magnet): pessoa comenta uma palavra-chave num post → webhook `comments` → o app envia DM via Private Reply (`POST /{ig}/messages`) com link/material; opcional responder o comentário publicamente ("te mandei na DM"). Cresce engajamento + captura lead. Reusa webhook + Graph API + ideia de auto-resposta a comentários. Regras: só posts próprios, janela de 7 dias, 1 DM/comentário, rate ~750/h. **DEPENDE de App Review da Meta (F-6) + permissões `instagram_*_manage_comments`/`manage_messages` + app em Live.** Follow→DM é IMPOSSÍVEL (Instagram não tem evento de "seguiu" nem permite DM não solicitada — só bot, que arrisca ban). Usar CTA natural ("comenta sua dúvida") em vez de palavra-chave seca (anti engagement-bait). | A | M | P2 | — | pendente |
| W-42 | **Perfil do usuário + painel Admin (read-only, RBAC por `ADMIN_EMAILS`)**. Perfil (`/perfil`): nome + foto editáveis (foto via presign de avatar no R2 → `avatars/{userId}/{uuid}`, tipo só-imagem + ≤5MB assinados no servidor; `updateProfile` valida a URL estritamente, mesmo endurecimento do `createVideoPost`); e-mail e plano/status só-leitura. Admin (`/admin`): allowlist de e-mails em env `ADMIN_EMAILS` checada SÓ no servidor (`lib/admin.ts` → `isAdminEmail`/`requireAdmin` que redireciona não-admin sem revelar a rota), tabela de usuários (nome/e-mail/plano/status/datas) + busca ILIKE + paginação limit/offset + contadores; sem IDs do Stripe na UI, sem ações de escrita. Índice `users_created_at_idx` p/ a ordenação (migração 0004, não aplicada). Link "Admin" no sidebar é cosmético — a trava real é `requireAdmin()`. **Security-review: SEGURO** (0 crítico/alto; RBAC fail-closed, IDOR/SSRF bloqueados, sem PII de pagamento na UI); 2 mediums corrigidos (escape de ILIKE + erro de banco genérico). **DEPLOYADO** (painel; migração 0004 aplicada no Neon). PENDENTE do fundador: setar `ADMIN_EMAILS` na Vercel. Follow-up LOW (backlog): headers de CSP/X-Frame no `next.config.ts`. | A | M | P1 | — | deployado |

**UX e conversão**

| ID | Item | Imp. | Esf. | Prio. | Ciclo | Status |
|----|------|------|------|-------|-------|--------|
| W-43 | **Painel "Status da Automação"** (`ReadyStatusPanel` expandido): selo honesto LIGADA/pausada + o que falta para ativar, horários reais de pico do nicho (via `niche-windows.ts`), próxima e última publicação, redes conectadas — transparência do que o Postador está fazendo agora. **DEPLOYADO** 2026-06-21 | A | M | P1 | — | deployado |
| W-44 | **Feed "O que o Postador fez"** (`ActivityFeed`): lista das últimas operações do motor visível no dashboard (publicou/agendado/falhou) — o dono sabe o que aconteceu sem entrar no Trigger.dev. **DEPLOYADO** 2026-06-21 | A | M | P1 | — | deployado |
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
| I-05 | Checklist/automação do deploy do motor (hoje comando manual, fácil de esquecer após merge) | M | P | P2 | — | pendente |
| I-15 | Monitor de uptime EXTERNO no `/api/health` (o watchdog interno já pinga; cobertura externa exige serviço de fora — ação F-7) | M | P | P2 | — | pendente |

**Documentação**

| ID | Item | Imp. | Esf. | Prio. | Ciclo | Status |
|----|------|------|------|-------|-------|--------|
| I-06 | README raiz + README do web (setup local, arquitetura, comandos, mapa de env vars por NOME) | M | M | P1 | — | pendente |
| I-08 | Runbook de operação: o que fazer quando publicação falha / token morre / run fica vermelho | M | M | P2 | — | pendente |
| I-09 | Documentar custo por chamada de IA e limites das APIs externas | B | P | P3 | — | pendente |

**Banco e deploy**

| ID | Item | Imp. | Esf. | Prio. | Ciclo | Status |
|----|------|------|------|-------|-------|--------|
| I-13 | Dependabot/Renovate para atualizações de segurança de dependências | B | P | P3 | — | pendente |
| I-14 | Documentar estratégia de backup/restore do banco (recursos nativos do provedor) | M | P | P2 | — | pendente |

---

## §5. Horizonte de Produto (apostas grandes, sem ciclo)

**Fundamentos da expansão multiplataforma (pesquisa 2025/2026, fontes: Socialinsider, Rival IQ, Buffer 52M posts, SociaVault, Metricool):**
- Engajamento médio por plataforma: LinkedIn carrossel 21,8% · Shorts 5,91% · TikTok 3,7-4,9% · Threads 4,51% · IG carrossel 0,52-0,55% / Reels 0,50% · Facebook 0,15% · X 0,12% (API paga — fora do plano).
- Conteúdo FACELESS é mainstream: 38% dos novos criadores monetizados em 2025 (vs 12% em 2022); os formatos campeões (howto/lista, mito vs verdade, dado surpreendente, narração POV, antes/depois) são exatamente os que o motor produz.
- Calibragens aplicadas ao gerador: ≤7 palavras por slide, carrossel 6-9 slides, reel 60-90s.
- Anti-slop: algoritmos 2026 (LinkedIn LLM-powered, Meta) não punem IA — punem GENERICIDADE. O diferencial é perspectiva própria (→ M-25) + consistência de voz (já coberta pela estratégia).

Apostas:
- **Ordem das redes (por dados):** Threads (M-26) → YouTube Shorts (M-27) → TikTok (M-28) → LinkedIn (M-29) → Facebook como distribuição secundária (M-22). X fica fora (API de escrita paga, 0,12% eng.).
- **Multiusuário pleno:** depende do App Review da Meta (F-6) + billing endurecido.
- **Experimentação de variações de abertura:** gerar duas variações da primeira linha do conteúdo da marca, medir engajamento orgânico e realimentar o gerador.
- **Biblioteca de templates visuais por nicho:** ampliar o renderizador de imagem com famílias de layout selecionáveis pela estratégia.
- **Formato "reel sem narração surfando som em alta":** a única forma de usar o áudio viral REAL — reel voiceless (cards de texto + b-roll) finalizado MANUALMENTE no app com o trend do momento (a API só entrega catálogo autorizado, não os hits). Contraria a doutrina narração-first; experimento pontual, não esteira automática.
- **Upload múltiplo de clipes do Flow:** o Postador recebe os clipes separados, remove o ✦ de cada um (M-55) e junta sozinho — elimina o stitching manual e garante a remoção mesmo com framing/resolução variável entre clipes.

## §6. Itens Descartados ou Consolidados

| Item original | Decisão |
|---|---|
| "Seletor multi-conta" + "dashboard sem filtro por conta" | Consolidados em **W-05** (1 item, 2 fases) |
| Números mágicos, debounce do briefing, split de componentes grandes, ARIA pontual | Agregados em **M-18** / **W-19** ("polimentos de carona") |
| "`maxDuration` 300s pode ser curto para vídeo" | **RESOLVIDO 2026-06-21** — `video-talkinghead-task` e `video-task` receberam `maxDuration: 900` + `machine: "large-1x"` como override por-task; global de 300s mantido para tasks leves. Raiz do reel travado em produção (TIMED_OUT → retenta → nunca atualiza banco → post preso em `pending`). |
| Caminho de fundo por IA generativa (`IMAGE_PROVIDER=ai`) | Mantido como está: infraestrutura pronta e desligada; sem demanda atual |
| Streaming de TTS | Sem dor concreta observada; descartado |
| Pooling explícito de conexões de banco no motor | O driver serverless do provedor já cobre; descartado |
| Rotação explícita de sessão na autenticação | A biblioteca de auth cobre o ciclo de vida; sem sintoma; descartado |
| "Framework completo de logs estruturados" | Coberto por **I-03** (observabilidade central); não duplicar |
| "Cobertura de testes do web" genérica | Substituída por item fechável **W-17** (smoke E2E em 3 rotas) |
| **M-06** Cache de chamadas de IA (geração/refino) | Descartado: variedade do conteúdo é FEATURE (temperatura alta intencional) — cachear geração tornaria os posts repetitivos. Custo atacado por M-08 (modelo barato no pulso de mercado, feito) + cache diário do market-intel (já existia) |
| **M-04 (parte ken-burns)** | Fade-in por cena entregue; ken-burns em stills movido para **M-24** (P3, polish) |
| Coluna `frequencia` (posts/semana) | Substituída pela agenda do piloto automático (dias + posts/dia — M-33); coluna mantida por compatibilidade, sem UI |
| Clone local (lipsync/avatar open-source na máquina do fundador) | Descartado por evidência de hardware: GPU do PC do fundador (GeForce 710M, 2013) não roda os modelos; nuvem do motor não tem GPU. Rotas de identidade: M-35 (API paga), M-36/M-38 (zero custo) |
| Anexar o ÁUDIO "em alta" das plataformas ao post via API | **Revisto jun/2026 (pesquisa + verificação adversarial).** A Meta lançou a Instagram Audio API (01/06/2026): dá pra anexar áudio a **Reels** na criação (`audio_configuration`/`audio_id` + `GET /ig_audio`) — mas só um **catálogo autorizado** (Meta Sound Collection royalty-free + áudio original), **não os hits virais**, e **só Reels** (imagem/carrossel seguem sem API; TikTok idem — `auto_add_music` só deixa a própria TikTok escolher). Descoberta de trending não tem API limpa (Creative Center sem API; `instagram-private-api` = violação de ToS + risco de ban — proibido). **NÃO adotado:** nossos reels são narração-first com mixagem fechada (voz + M-41 com ducking + SFX) — áudio nativo por cima = lama sonora; áudio em alta só serve em reel SEM narração. **M-41** continua sendo a versão honesta e automatizável ("estilo em alta" royalty-free, por baixo da voz). O áudio viral real (reel sem voz + finalização manual no app) virou aposta em §5 |
| Busca de música na API do Pixabay (`media_type=music`) | O endpoint nunca existiu — a API oficial cobre só imagens e vídeos (bug latente: a busca falhava em silêncio e os reels saíam SEM música). Substituída pela biblioteca de trilhas no R2 (M-41 + F-16) |

## §7. Histórico de Concluídos (append-only)

| ID | Item | Concluído em | Ciclo |
|----|------|--------------|-------|
| I-07 | CLAUDE.md do projeto na raiz (visão, mapa do monorepo, ponteiros) | 2026-06-11 | — |
| I-01 | CI mínimo (GitHub Actions): testes+typecheck do motor, lint+build do web em todo push/PR | 2026-06-11 | C1 |
| I-02 | Watchdog de runs com falha (30min) → e-mail imediato ao operador | 2026-06-11 | C1 |
| I-04 | Ping de saúde do painel embutido no watchdog (cobertura interna; externa = F-7) | 2026-06-11 | C1 |
| I-10 | `.gitignore` para `.claude/` e `.clone/` | 2026-06-11 | C1 |
| I-11 | Trilha de migrations do Drizzle (baseline versionada em `web/drizzle/`) | 2026-06-11 | C1 |
| I-12 | Índices `(user_id,status)` em publications e `created_at` em link_clicks — aplicados | 2026-06-11 | C1 |
| M-11 | Timeout em todo fetch de mídia externa (AbortSignal.timeout) | 2026-06-11 | C1 |
| M-01 | B-roll por nicho (Pixabay Videos) + montagem sincronizada — smoke e2e validado (reel 4.9MB/52s) | 2026-06-11 | C2 |
| M-02 | Legendas queimadas estilo reel sincronizadas palavra a palavra (karaokê premium reutilizado no caminho b-roll) | 2026-06-11 | C2 |
| M-03 | Ducking da música sob a narração (sidechaincompress) | 2026-06-11 | C2 |
| M-04 | Fade-in de 0.3s por cena (sem corte seco); ken-burns → M-24 | 2026-06-11 | C2 |
| M-05 | Renderizador HTML de carrossel removido + playwright fora das deps | 2026-06-11 | C2 |
| M-08 | Pulso de mercado em modelo mais barato (flash-lite) por padrão | 2026-06-11 | C2 |
| M-12 | Validação local de imagem pré-Meta (8MB) em image/carousel-task | 2026-06-11 | C2 |
| M-16 | Perfil único de nicho (`src/niches/niche-profile.ts`) — fotos/b-roll/música/janelas | 2026-06-11 | C2 |
| W-01 | `/settings` com nicho/tom/idioma/frequência editáveis | 2026-06-11 | C3 |
| W-02 | Recuperação de senha completa (forgot + reset por e-mail) | 2026-06-11 | C3 |
| W-03 | Exclusão de conta e dados (LGPD) com cancelamento Stripe best-effort | 2026-06-11 | C3 |
| W-04 | Aviso de conexão em risco no dashboard (conta desativada / token expirando) | 2026-06-11 | C3 |
| W-06 | Toasts de feedback (sonner) nas ações do painel | 2026-06-11 | C3 |
| W-07 | Lembrete de fim de trial no billing com urgência | 2026-06-11 | C3 |
| M-30 | Máquina de arquétipos v4.1: modos 'pessoal'/'marca' (brandType classificado pela síntese) + 11 arquétipos de engajamento comprovado no prompt + calibragens 2026 (≤7 palavras/slide, 6-9 slides, reel 60-90s) | 2026-06-11 | — |
| M-32 | Arquitetura multiplataforma v4.2: tabela publication_targets (status/erro POR rede), fan-out no publish-approved (falha numa rede não derruba as outras), seletor de redes na aprovação, card de Conexões no /settings, publicadores Threads+YouTube completos, registro com TikTok/LinkedIn (gated) e Kwai (sem API oficial) | 2026-06-11 | — |
| M-33 | Agenda do piloto automático v4.3: dias da semana + horários FIXOS do usuário OU picos automáticos do nicho (1-3 posts/dia) + redes-padrão por conta — card em /settings, planejador puro testado (corrigiu bug da janela matinal inviável) | 2026-06-11 | — |
| M-34 | Buscador de tendências em TEMPO REAL: pulso de mercado com Google Search grounding — ângulos vêm de lançamentos/notícias reais dos últimos 7 dias (essencial p/ nichos rápidos como IA); fallback gracioso sem grounding; toggle MARKET_INTEL_GROUNDING; nicho "inteligência artificial" adicionado ao perfil único | 2026-06-11 | — |
| M-37 | Abertura com manchete (formato "notícia de IA" do benchmark): 1ª frase do roteiro vira title card editorial 0.2-3s nos dois compositores + HEADLINE RULE no prompt + arquétipo HOT NEWS plugado nos ângulos do M-34 — validado visualmente na demo | 2026-06-11 | — |
| M-39 | Memória anti-repetição de cenas: tabela media_usage registra cada foto/clipe usado e o exclui por 45 dias; pool de seleção aprofundado de 30→80 resultados com espalhamento total — o perfil não recicla as mesmas cenas (fallback gracioso: pool esgotado → repete em vez de não publicar; banco indisponível → seleção segue) | 2026-06-11 | — |
| M-40 | Ciclo de estrategista completo: snapshots diários de seguidores (follower_snapshots via collect-insights) + "Novos seguidores"/total no relatório semanal + <performance_pulse> no prompt (ranking real de engajamento por formato/pilar da conta guia a geração; só com sinal ≥5 posts) | 2026-06-11 | — |
| W-21 | Design "Creator Studio" no painel: sidebar-console petróleo sempre-escura com lime spark (tokens --sidebar-* redefinidos), navegação iconada em 3 seções, headers com eyebrow iris + font-heading nas 7 páginas (PageHeader), card-herói do autopilot com glow de marca | 2026-06-11 | — |
| I-03 | Observabilidade central (Sentry) integrada nos dois lados, ativação 100% por env var (sem DSN = comportamento idêntico): web com @sentry/nextjs (instrumentation + onRequestError + global-error + withSentryConfig sem sourcemaps) e motor com @sentry/node (trigger/init.ts + tasks.onFailure global com flush). Falta apenas o DSN (F-8) | 2026-06-12 | — |
| M-41 | Trilha sonora sintonizada com tendências: pulso de mercado agora detecta o ESTILO de trilha em alta no nicho (grounding; lista fechada de 7 moods; proibido citar faixas com copyright) → mood cacheado por dia → biblioteca royalty-free no R2 (`music/<mood>/`) com anti-repetição (media_usage) e fallback gracioso (tendência → mood do nicho → qualquer mood → sem música). De quebra corrigiu bug latente: a fonte antiga de música (endpoint Pixabay inexistente) nunca tocou — aguarda F-16 (popular a biblioteca) | 2026-06-12 | — |
| W-22 | LP atualizada para o produto real (modo Aprimorar com contrato de preservação — CTAs/âncoras/planos/vídeo intactos): redes corrigidas (sai Kwai/Telegram — nunca implementados; entram Threads, YouTube Shorts e LinkedIn com logos oficiais), features/steps/bento/FAQ reescritos com radar de tendências, curadoria por nota, agenda v4.3, multiplataforma v4.2, reels nível estúdio com trilha em alta e ciclo de estrategista; meta description atualizada | 2026-06-12 | — |
| W-23 | Redesign premium da LP ("estrategista digital automatizado"): tema dark "Nebula" ciano+violeta escopado em `.lp-premium` (não toca no painel logado — lime/pergaminho intacto), fontes Space Grotesk + Inter só na LP, hero com console CSS (mockup de central de estratégia, sem vídeo → melhor LCP), copy persuasiva nas 13 seções, planos em escada com Reels explícito no Agency, faixa de confiança (conexão oficial/sem senha) e schema JSON-LD FAQPage. DEPOIMENTOS FICTÍCIOS REMOVIDOS (nome/foto/métricas inventados — risco de política de anúncios + pedido do fundador) → prova de valor factual. Contraste AAA verificado; contrato de preservação (CTAs/âncoras/planos/rotas) intacto; review independente aprovado | 2026-06-12 | — |
| W-24 | Camada de movimento da LP (Framer Motion 12 — lib única, LazyMotion+domAnimation+`m`, ~38kb na rota): hero com entrada escalonada (headline transform-only p/ proteger LCP) + sheen único; ProductConsole = demo-loop de 7 estágios (briefing→análise→tendências→geração→agendamento→publicação→métricas) com pausa offscreen/aba-inativa/reduced-motion; "como funciona" sticky no desktop (mockup que se transforma por scroll, sem hijack) e lista vertical no mobile; seção nova de modos de operação com abas animadas; antes/depois interativo (toggle); scrollspy + menu mobile no header; reveals com variedade de direção (CSS); microinterações (CTA respiração, underline animado, FAQ). Só transform/opacity; rota / segue prerenderizada estática; contrato de preservação intacto; review independente aprovado | 2026-06-12 | — |
| W-26 | Paywall por assinatura (motor + painel): acesso ao Postador exige plano `active` OU `trialing` válido (regra pura `hasActiveAccess`, espelhada nos dois lados + testada). Motor: enqueue não gera para não-elegíveis (skippedNoPlan); publish-approved pausa e PRESERVA itens já aprovados ('publishing'→'approved', pausedNoPlan). Painel: gates em regeneração e em ligar autopilot, bloqueio de conexão de conta (redirect /billing) e banner "assine para reativar". Pausar-e-preservar: contas/conteúdo intactos, retomam ao assinar. Auth por URL já era bloqueado (middleware + layout); o que faltava era o gate de ASSINATURA — fechado | 2026-06-12 | — |
| W-25 | Identidade "Nebula" unificada em TODO o produto (decisão revisada do fundador: incongruência LP-dark × painel-claro): tokens Nebula (ciano `--brand` + violeta `--iris`) promovidos a `:root`/`.dark` globais — painel (W-21 Creator Studio), auth e onboarding acompanham via tokens, sem reescrever tela por tela; sidebar/charts no ramp Nebula; fontes Space Grotesk + Inter globais (substituem Fraunces/Geist); `forcedTheme="dark"` (produto dark-only) + ThemeToggle removido; `.lp-premium` reduzido a escopo dos utilitários da LP. Supersede o escopo "só na LP" de W-23. Build limpo; sem cores claras hardcoded (grep) | 2026-06-12 | — |
| M-42 | Otimizador iterativo de conteúdo (padrão "nota → crítica → reescrita", inspirado na skill plan-optimizer): a geração pontua o rascunho no quality-gate, reescreve guiada pela crítica (nota mais fraca primeiro) e mantém SEMPRE a melhor versão até a nota estabilizar (plateau via `patience`) ou esgotar o teto de rounds; margem anti-ruído (`shouldReplace`), backoff de quota em cada reescrita, degradação graciosa total (gate indisponível → 1 refino simples; erro → melhor conteúdo). Configurável por env (CONTENT_OPTIMIZE_ROUNDS/MARGIN/PATIENCE). Supersede o passe único de refino; M-07 (medir custo/benefício do refino) segue válido com mais dados. 10 testes unitários do loop + suíte 405 verde; review independente endereçado | 2026-06-14 | — |
| W-27 | Faixa de redes da LP: esteira (marquee) infinita preenchendo a largura inteira — corrigido o vão em telas largas repetindo a lista 4× por cópia (1 cópia > viewport), loop sem emenda mantido (CSS desloca -50% sobre 2 cópias); acessibilidade preservada (só a 1ª ocorrência de cada rede é anunciada a leitores de tela) | 2026-06-14 | — |
| W-28 | Carrossel formato "fio" (card estilo print de tweet): novo molde no renderizador Pillow (card claro com avatar + nome em Bold + @handle Regular + texto do tweet + foto embutida com cantos arredondados; Inter variável embutida com pesos explícitos → idêntico em dev e produção). A IA escolhe o template "thread" quando o tema combina e escreve os slides como tweets curtos em 1ª pessoa (NUNCA impersonando terceiros). carousel-task busca nome+foto de perfil do IG 1× por carrossel (fallback monograma); avatar temp limpo no finally. Degradação graciosa total; caminho de carrossel default intacto; refino (M-42) preserva o template | 2026-06-15 | — |
| M-43 | Seleção de paleta de nicho insensível a acentos e caixa (`select_palette` extraída e testável): "Inteligência Artificial" e outros nichos acentuados passam a casar a paleta correta — antes caíam na default porque o nicho tinha acento e a chave não. Garante que o auto-conteúdo saia na COR da marca | 2026-06-16 | — |
| W-29 | Correção do login social (Google): a tabela `account` não tinha a coluna `id_token` que o Better Auth grava no OAuth → o INSERT da conta falhava deixando usuário órfão e erro "unable_to_create_user". Coluna adicionada (schema + migração 0001 + ALTER aplicado em produção); diagnóstico via consulta read-only ao banco; usuário órfão removido | 2026-06-17 | — |
| W-30 | Nicho "Inteligência Artificial" adicionado ao onboarding (a lista não o tinha, apesar de ser um nicho central): o valor "inteligência artificial" casa a paleta ciano (via M-43) e gera conteúdo focado em IA — não o "Tecnologia" genérico. Settings usa outra fonte de nicho (verificar paridade depois) | 2026-06-17 | — |
| W-31 | Painel de status + tutorial na Fila de Conteúdo (`ReadyStatusPanel`): fecha o "vão pós-onboarding" (fila vazia parecia "quebrado/incompleto"). Mostra autopilot ATIVO, modo, frequência, QUANDO o conteúdo é gerado (~6h Brasília) e "como funciona em 3 passos"; explica a fila vazia. Pedido do fundador (usuário se sentia perdido sem saber se estava configurado/rodando) | 2026-06-17 | — |
| W-32 | Botão "Desconectar" por rede em Configurações (`ConnectionsCard` + action `disconnectSocialAccount`): o usuário não tinha como desconectar/trocar a conta pela UI (ficava preso à conexão atual). Confirmação em 2 cliques; remove a conexão (cascade) e o "Conectar" reaparece. Pedido do fundador (conectou a conta errada e não conseguia trocar) | 2026-06-18 | — |
| W-33 | Fila de Conteúdo atualiza em tempo quase real (`AutoRefresh`): chama `router.refresh()` a cada ~20s (pausa com aba oculta, re-busca ao focar) — o post gerado pelo motor aparece sozinho, sem o usuário dar F5. Pedido do fundador | 2026-06-18 | — |
| M-44 | Copy reposicionada de venda/direct-response para CRESCIMENTO de audiência: HOOK TEST (≥2 de 4: número/coisa nomeada/tensão/detalhe do nicho), especificidade obrigatória (1 artefato concreto por post) e CTA de save/share/comment/follow (venda só em fundo de funil) — no prompt de geração, no de refino e na régua do gate, cujo `notes` virou acionável e alimenta a reescrita do M-42. Queixa do fundador (copy fraca) | 2026-06-18 | — |
| M-45 | Fotos de fundo relevantes ao tema (não mais genéricas): nichos IA/tech buscam pessoas usando tecnologia (não robôs/futurista) e a IA emite um `imageQuery` por post, encadeado até o Pixabay (fallback p/ a query do nicho; preservado no refino) — a foto passa a conversar com o conteúdo do post. Queixa do fundador (imagens de robôs/genéricas) | 2026-06-18 | — |
| W-34 | Botão "Regenerar" passa a CRIAR um post novo de verdade (web→Trigger.dev): nova task `regenerate-for-account` monta o ClientConfig motor-side (reusa `accountToClientConfig` do cron) e dispara `enqueue-content`; a action `requestRegeneration` chama a REST API do Trigger (helper `web/lib/trigger.ts`, `server-only`), com rollback do contador se o disparo falhar. Mantém o post antigo (des-aprovado) — nunca perde conteúdo. Ativa quando o fundador definir `TRIGGER_SECRET_KEY` no Vercel (F-17). Queixa do fundador | 2026-06-18 | — |
| M-46 | Conselho de Especialistas: lentes destiladas de frameworks PÚBLICOS dos maiores nomes de copy (Ogilvy, Schwartz, Sugarman, Bencivenga), storytelling (Story Circle, StoryBrand, Kindra Hall), marca (Byron Sharp, Ries, Sinek) e crescimento (Ellis, Ganz, Sivers, Spinks). Módulo `expert-lenses.ts` (kill-switch env `CONTENT_LENSES`, default on) injeta um bloco enxuto na GERAÇÃO e um painel multi-perspectiva na CRÍTICA — 1 única chamada que alimenta o `notes` que orienta o refino (M-42); lente selecionada por formato. Complementa o M-44 sem duplicar. Inspirado no conceito Xquads, com frameworks próprios (sem copiar IP nem citar endosso). Pedido do fundador | 2026-06-18 | — |
| W-35 | Seção "Conselho de Especialistas" na LP (copy SEGURA, sem citar nomes — "métodos das maiores mentes", pra não implicar endosso): 4 disciplinas + selo "escreve → critica → reescreve sozinho", no padrão premium da landing. Subiu junto com o M-46 (a afirmação só é verdadeira com o motor no ar). Pedido do fundador | 2026-06-18 | — |
| W-36 | Regenerar IN-PLACE com placeholder durável: ao clicar Regenerar, o post vira "Gerando..." (`status='regenerating'`, vindo do servidor → sobrevive a F5, botões travados) e o motor REESCREVE a MESMA linha (`replacePublicationId` no enqueue-content, preserva id/posição na fila) em vez de criar outra. Idempotente (clique duplo não gera 2 nem queima 2 créditos), reverte em falha (action + motor) e guarda de timeout de 25min destrava post preso. Corrige a falha de UX do W-34 (sem feedback + dava pra clicar várias vezes). Pedido do fundador | 2026-06-18 | — |
| M-47 | Capa do post gerada por IA (referência @renatoasse): modo `IMAGE_PROVIDER=ai-cover` gera o fundo do slide 1 / imagem única via Gemini (modelo de imagem `gemini-2.5-flash-image`, REUSA a `GEMINI_API_KEY` — sem chave nova), com fallback gracioso pro Pixabay; demais slides seguem Pixabay (~1 imagem por post, controla custo). Prompt de capa "para o scroll", on-topic, sem texto, com espaço pro título. Provedor próprio opcional via `AI_IMAGE_API_URL`. Ativa com F-18. Pedido do fundador | 2026-06-18 | — |
| M-48 | Geração mais rápida: default de rounds de auto-crítica (M-42) de 3 → 1 (env `CONTENT_OPTIMIZE_ROUNDS`). No plano grátis do Trigger, 3 rounds deixavam ~8 min/post; 1 round ainda passa pelo conselho uma vez. Subir o env quando qualidade > velocidade. Atrito do fundador no teste | 2026-06-18 | — |
| M-49 | Regeneração SEMPRE volta como 'pending' (`replacePublicationId` pula o autopilot): no modo gate, um post regenerado bom era auto-aprovado e saía da aba Pendentes (parecia "excluído" e podia publicar sozinho). Agora o usuário sempre revisa o que regenerou; de quebra economiza a chamada do gate. Bug reportado pelo fundador | 2026-06-18 | — |
| W-38 | Botão "Excluir" no card de conteúdo (`deletePublication` + confirmação inline em 2 cliques): o usuário não tinha como apagar um post da fila. Valida posse + filtra por userId; FKs filhas com cascade. Disponível em pendente/rascunho/aprovado/falhou (não durante geração/publicação/publicado). Pedido do fundador | 2026-06-18 | — |
| M-50 | Correções visuais do card "fio"/tweet (reportadas no teste): (a) prompt proíbe markdown + limpa `*asteriscos*` no render do card e na legenda publicada (o IG mostrava os símbolos literais); (b) corpo do tweet em fonte REGULAR de sistema — o `set_variation_by_axes` do Inter não aplicava peso 400 no runtime do Trigger, saía em negrito; (c) avatar usa a FOTO real do perfil: token vem do banco decriptado (`decryptToken`), não do env var (vazio no SaaS, por isso caía sempre no monograma). Pedido do fundador | 2026-06-18 | — |
| W-39 | Botão "Gerar conteúdo agora" na fila (`generateNow` + `GenerateNowButton`): cria 1 post sob demanda — sem esperar a geração automática diária e sem precisar de um post existente pra Regenerar (resolve a "fila vazia, nada pra fazer"). SEMPRE volta como 'pending' pra revisão (`forcePending`, nunca auto-publica). Reusa a cota de regeneração + o disparo web→Trigger (regenerate-for-account). Pedido do fundador | 2026-06-18 | — |
| W-40 | Lightbox na imagem ÚNICA (`ImagePreview`): clicar no thumbnail abre a imagem em tela cheia pra revisar antes de aprovar — o carrossel já tinha (via `CarouselImagePreview`), a imagem única ficou sem. Pedido do fundador (thumbnail pequeno demais) | 2026-06-18 | — |
| W-41 | **"Enviar meu vídeo" (traga seu rosto)**: o usuário sobe um vídeo próprio (clone do Google Flow / gravação) DIRETO pro R2 via URL pré-assinada (limite de 200MB assinado server-side via ContentLength) → a IA escreve legenda + hashtags no estilo da marca (Gemini no painel, com cota e proteção anti-injeção) → entra na fila como reel ('pending') pra revisão → publica como reel (reusa publish-approved). Fecha a "presença humana": IA = copy/distribuição; dono = rosto. Ativa com F-19 (chaves R2 no Vercel). Revisado (corrigido limite de tamanho, cota, validação de URL). TODO: limpeza de uploads órfãos no R2 (lifecycle/cron). Pedido do fundador | 2026-06-18 | — |
| M-52 | **Carrossel "dramatic" (estilo editorial de alto impacto, ref. @modocaverna)**: `render_dramatic` no generate_image.py — capa com manchete Archivo Black caixa-alta sobre imagem IA + gradiente; slides numerados `Título::Subtítulo` sobre gradiente; slide de texto fundo branco; CTA com palavra-destaque ("Comente X"). Fonte Archivo Black empacotada; enum `template:"dramatic"` + formato posicional `::` na geração (build-prompt/gemini-client); fiado ponta a ponta (produce-media→carousel-task→image-generator→Python). Aprovado pelo fundador em teste visual. **DEPLOYADO** (motor v20260619.6 + painel) | 2026-06-19 | M-47 |
| M-36 | **Modo talking-head IMPLEMENTADO** (`buildTalkingHeadVideo`): ingere o vídeo do rosto enviado (W-41) → transcrição por palavra via Gemini áudio (`transcribeAudioWithTimestamps`, sem GPU/Whisper) → b-roll IA por tópico (Gemini image) → EDL **face/split/full/PIP** + Ken Burns + **legenda karaokê AMARELA caixa-alta com RODÍZIO por estrutura** (face/full→rodapé, split→centro, pip→topo; nunca tapa o rosto/cena) + **capa/thumbnail dramática** (Gemini headline+bg → render dramatic cover → `publications.coverUrl` → `cover_url` no publishReel) → R2 → atualiza a publication. Disparado por `createVideoPost` (gated `VIDEO_TALKINGHEAD`/`TALKINGHEAD_COVER`). Aprovado em teste (reel-final-v5 + 4 clipes por estrutura). **DEPLOYADO** (motor v20260619.6 + painel; migração coverUrl aplicada). FALTA teste e2e na nuvem (precisão da transcrição Gemini real + cover_url na Graph API) | 2026-06-19 | W-41 |
| M-57 | **Correção da numeração do carrossel "dramatic"** (bug do fundador: a capa marcava "1.1"): o slide numerado mostrava o número do renderer (`sn-1`) JUNTO com o "N." que a IA às vezes inclui no título → numeração DUPLA ("1  1. CHATGPT", lido como "1.1"), divergindo da legenda plana (1-5). Fix em `render_dramatic`/generate_image.py: `_strip_leading_number` remove enumerador inicial ("1. "/"2) ") do título (preserva "1.5x"/"5 ferramentas" — exige separador + espaço); o `sn-1` está CERTO (capa=slide 1 → 1ª ferramenta exibe 1, batendo com a legenda) e foi mantido. Prompt reforçado (build-prompt.ts) como cinto-e-suspensório (o renderer é a defesa real, pois LLM é inconsistente). "X.Y" só faria sentido com subtópicos reais (inexistentes hoje). Provado por render real (slide sai "1 CHATGPT / GEMINI"). | 2026-06-23 | M-52 |
| M-58 | **Carrossel NATIVO no Threads + princípio de adaptação por plataforma** (bug do fundador: no Threads ia só a CAPA do carrossel + legenda truncada, conteúdo incompreensível): a API do Threads suporta carrossel nativo (item-containers `is_carousel_item=true` → container `CAROUSEL` com `children` → publish; 2-20 itens; legenda ≤500). Implementado `ThreadsApiClient.publishCarousel` e roteado no `multi-publisher` (degrada gracioso: 1 img→publishImage; JSON inválido→publishText). Carrossel limitado a **7 imagens** (`THREADS_CAROUSEL_MAX`): a API aceita 20, mas acima de ~7 alguns apps do Threads cortam o carrossel (observação do fundador). Threads é TEXT-FIRST: **legenda ENXUTA implementada** (`buildThreadsCaption` — hook + CTA, sem o bloco de hashtags do IG, preserva links reais, ≤500). Revisão adversarial de 3 dimensões endereçada (strip robusto p/ "1)X" sem espaço; cobertura de testes IG/YouTube/reel/image/null; warn ao truncar). **Follow-up (opção do fundador):** posts de TEXTO PURO nativos pro Threads (frases de impacto), que exige novo formato "text" na geração/schema/fan-out. Reforça o PRINCÍPIO de produção: **cada rede adapta formato+legenda às suas regras** — o fan-out (`publish-approved`) já PULA formato não suportado (carrossel no YouTube/TikTok/Kwai = `skipped`, não falha; Shorts = reel-only + título derivado de `buildShortTitle`). 10 testes novos (carrossel Threads 3 passos + roteamento do dispatcher). FALTA teste e2e na nuvem (publicar carrossel real no Threads conectado). | 2026-06-23 | M-32 |

| M-59 | **Logo real da ferramenta nos slides (logo.dev)**: slide "dramatic" sobre ferramenta nomeada exibe o LOGO REAL como selo branco no terço superior — valida coerência e qualidade (pedido do fundador). Cadeia 100% AUTOMÁTICA (sem upload manual): logo.dev por DOMÍNIO (`tool-image-fetcher`, gated por `LOGO_DEV_TOKEN`, `fallback=404`→sem logo) → IA/Pixabay/gradiente. A geração emite `slideDomains` (domínio oficial por slide, alinhado a `slides`); fiado produce-media→carousel-task→image-generator→generate_image.py (`_dramatic_logo_badge`). Screenshot da homepage + acervo R2 ficam FORA da sequência padrão (opcionais), por decisão do fundador (processo automático não fica refém de envios). Estética verificada em render de amostra; 11 testes. Ativa com F-20. 2a fonte AUTOMÁTICA: **screenshot real da homepage** (Microlink, gated TOOL_SCREENSHOT/F-22) como FUNDO do slide (UI real "em uso") + logo por cima — validado em render real do Canva. Acervo R2 (arquivos do fundador) = opcional/ÚLTIMO, FORA da cadeia padrão (não vira dependência — o processo é 100% automático). | 2026-06-23 | M-52 |
| M-62 | **Reforma do editor de reel talking-head (Fase 1 + F2)** — "pensa antes de cortar". F1.A timeline contínua (mata o drift acumulado da legenda); F1.B Ken Burns sutil + hook vermelho + SFX (corrige o amix que abaixava a voz ~5 dB); F1.C planejador de conteúdo por trecho via LLM (hook/intro/CTA = avatar DIRETO pra câmera; explicação/demo = b-roll; `edlFromContentPlan` com fallback heurístico `planTalkingHeadEdl`); F2 b-roll com **UI REAL** da ferramenta (screenshot mobile Microlink → IA fallback, mata o b-roll genérico). Tudo PROVADO por render real (harness: drift 0, hook=rosto cheio, explicação=split com b-roll, sync ok). F1.D corte de silêncio (trim+concat reescreve o clipe base removendo pausas > 0.6s + remapeia words E plano; A/V em sync por construção; verificado 30s→21s; gated `TALKINGHEAD_SILENCE_CUT`/F-23, fallback total). UI real ativa com F-22, corte de silêncio com F-23. Pendente (opcional): refinos F2 (footage de vídeo yt-dlp, logo-card 2ª opção) + render E2E real na nuvem. | 2026-06-23 | M-36 |
| M-61 | **Anti-repetição de TÓPICO** (conteúdo autoral/diverso — pedido do fundador): fecha a lacuna que só cobria MÍDIA (M-39, 45 dias) e FORMATO (recentFormats). O gerador recebe os ganchos/temas/pilares dos ~10 posts RECENTES da conta (`loadRecentContent` + `summarizeRecentContentForPrompt` → bloco `<recent_content>` no systemPrompt) com instrução DURA de NÃO repetir tema/gancho/ferramenta. Cobre TODO o conteúdo: imagem/carrossel/reel/vídeo (generate-content) E texto puro do Threads (enqueue-threads-text — essencial na cadência alta). Degradação graciosa (banco off → []; "" no prompt). 3 testes. | 2026-06-23 | M-30 |
| M-60 | **Posts de TEXTO PURO nativos no Threads (opção 2)**: Threads é text-first → o Postador gera frases de impacto curtas (format "text", sem mídia, só no Threads). `generateThreadsTextPost` (1 call Gemini, baixo custo, tom de marca + regras de CTA honesta) + cron `enqueue-threads-text` (GATED por THREADS_TEXT_INTERVAL_HOURS; cadência alta configurável 1/2/4h, controle fino via timestamp do último post; elegibilidade = IG ativo + plano + Threads conectado; status segue autoPublishMode) + curadoria no painel (card "Texto · Threads", limite 500, edição). `format` é TEXT livre → sem migração. typecheck + suíte (599) verdes; foundation+gerador+cron+painel commitados. Ativa com F-21. | 2026-06-23 | M-58 |
| M-63 | **Linha de conteúdo PASSADO·PRESENTE·FUTURO no dashboard** (pedido do fundador: o feed "O que o Postador fez" precisava mostrar o que JÁ saiu, o que está saindo e os PRÓXIMOS passos, com edição antecipada): `PublicationTimeline` (server component) substitui ActivityFeed + ContentQueue por 3 seções — **Próximos** (agendados/aguardando OK, ordenados pelo horário; reusa o `PublicationCard` → editar legenda E cancelar ANTES de publicar), **Agora** (publicando / próximo ciclo) e **Já publicado** (recentes + link pro /history). Bucketing por status + scheduledFor/publishedAt. Liberada a EDIÇÃO de legenda de posts `approved`-ainda-não-publicados no card (o servidor `updateCaption`/`deletePublication` já só checava posse). Horário do agendamento com hora (`formatScheduled`, BRT). Web-only; `next build` verde. | 2026-06-23 | M-32 |
| M-64 | **Agendamento unificado num lugar só** (achado no M-63: o seletor "Modo de agendamento" Manual/IA-sem-dados/IA-com-dados do /calendar NÃO estava ligado ao motor — `setup-schedule.ts` é o único consumidor de `modo_agendamento` e NENHUM código de produção o dispara; o autopilot real usa `scheduleTimes`/picos do nicho de /settings). Removido o seletor + `ScheduleModeSelector` + action `updateScheduleMode`; /calendar agora aponta pra Configurações → Agenda do piloto automático (fonte única que funciona). Coluna `modo_agendamento` mantida (inócua, sem migração de remoção). Comentário stale em `enqueue-for-active-accounts.ts` corrigido (o autopilot JÁ grava `scheduledFor`). **Pendente (registrado):** se quiser os modos de horário por IA de verdade, ligar `setup-schedule.ts` no fluxo vivo (nota: Meta Insights só dá dado por DIA, não por hora) — decisão adiada. | 2026-06-23 | M-33 |
| M-65 | **Bateria de validação (auditoria multiagente de TODAS as funcionalidades) + correções dos achados críticos** (pedido do fundador: "testar todas as funcionalidades"). 7 áreas auditadas com verificação adversarial; 627 testes do motor + `next build` verdes; maioria WIRED. **Corrigido:** (1) 🔴 ALTA — duplicação no fan-out: `publish-approved` republicava num alvo (Threads/YouTube) que JÁ saiu quando o IG deferia por rate-limit depois dele → post duplicado público; guarda de idempotência por alvo (`buildAlreadyPublishedMap` + skip de targets 'published', preserva platformMediaId do IG; 5 testes); resolve também a re-publicação na recuperação de claim órfão reaprovado. (2) loop do onboarding: cookieCache de 5 min fazia o /dashboard ver onboardingCompleted=false após concluir → refresh forçado (`getSession disableCookieCache`) no `completeOnboarding`. (3) copy stale do `ReadyStatusPanel` ("feed abaixo/fila") → "linha de conteúdo" (regressão do M-63). **Validação ao vivo:** post de TEXTO PURO do Threads publicado de verdade (cron M-60 confirmado em produção). **2ª leva — TODOS corrigidos (pedido "corrija todos"):** #3 slideDomains alinhado por índice (`normalizeSlideDomains` pad/truncate na produce-media + preservado no `refineContent`); #4 b-roll do talking-head exclui FACE_ONLY_TIPOS (filtro idêntico ao `edlFromContentPlan` → índices casam); #5 quality-gate roda 1× (a nota do otimizador é devolvida por `generateContent` `{content,quality}` e reaproveitada no gate do `enqueue-content`; fallback re-avalia se ausente); #7 timeouts `AbortSignal.timeout(15s)` nos 2 fetches da Meta (post-insights + refresh-token-core); #8 código morto legado REMOVIDO (deletados setup-schedule, pipeline-scheduler, pipeline-run, publish-task, build-schedule-prompt, meta-insights, schedule-schema, hours-to-crons + 7 testes; `pickOptimalPublishTime` removido do optimal-time — `windowsForNiche` preservado). Mantidos de propósito: coluna inerte `modo_agendamento` (sem migração) e o teste de integração do `publish-approved` (backlog P3). typecheck + suíte + build verdes. **Falsos alarmes (refutados):** requireEmailVerification (OK em prod/preview Vercel); monitor de uptime = ação F-7, não código morto. | 2026-06-23 | M-32 |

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
| 2026-06-11 | Ciclos 1-3 EXECUTADOS e deployados: 21 itens → §7; M-06 descartado (→§6); novos: M-24, W-20, I-15, F-7/F-8/F-9; 32 itens ativos restantes |
| 2026-06-11 | Varredura de redes 2025/2026 (2 pesquisas): máquina de arquétipos pessoal/marca implantada (M-30 →§7); multiplataforma re-priorizada por dados (M-26 Threads P1, M-27/M-28/M-29 P2, M-22 Facebook rebaixado a P3); novos M-25, F-10, F-11; fundamentos no §5 |
| 2026-06-11 | v4.2 multiplataforma implantada (M-32 →§7): seleção de redes POR POST na aprovação; M-26/M-27 em-andamento (código pronto, aguardam F-12/F-13); novos M-31, F-12, F-13 |
| 2026-06-11 | v4.3 agenda do piloto automático implantada (M-33 →§7): dias/horários/redes configuráveis por conta; `frequencia` aposentada (→§6) |
| 2026-06-11 | v4.4: buscador de tendências em tempo real implantado (M-34 →§7, Google Search grounding); apresentador clone projetado (M-35 P1, gated F-14/F-15) |
| 2026-06-12 | Blindagem: I-03 (Sentry web+motor) implantado →§7; F-8 reescrito (só colar DSN); env examples documentam SENTRY_DSN/NEXT_PUBLIC_SENTRY_DSN/ALERT_EMAIL por nome |
| 2026-06-12 | M-41 (trilha em alta) implantado →§7; descoberto e corrigido bug latente da música (endpoint Pixabay inexistente →§6); decisão de plataforma sobre áudio licenciado documentada (→§6); nova ação F-16 (popular biblioteca de trilhas no R2) |
| 2026-06-12 | W-22 (LP fiel ao produto) implantado →§7: a LP anunciava Kwai/Telegram (nunca implementados) e nenhum diferencial novo — corrigido com contrato de preservação (zero mudança em CTAs/âncoras/planos) |
| 2026-06-12 | W-23 (redesign premium da LP) implantado →§7: tema dark Nebula ciano+violeta escopado (decisão do fundador: identidade premium só na LP, painel intacto), copy estratégica, mockup CSS no hero, schema FAQ; depoimentos fictícios removidos (honestidade + política de anúncios). Pesquisa de referências + paleta + crítica + copy via workflow de 6 agentes; review independente aprovado |
| 2026-06-12 | W-24 (camada de movimento da LP) implantado →§7: Framer Motion 12 como lib única (LazyMotion); demo-loop de 7 estágios no hero, narrativa sticky no "como funciona", abas de modo, antes/depois interativo, scrollspy + menu mobile, microinterações; só transform/opacity, pausa offscreen/aba-inativa, reduced-motion. Pesquisa de padrões de movimento + receitas Framer/Next 15 via workflow; review independente aprovado |
| 2026-06-23 | M-57 + M-58 implantados →§7 (bugs reportados pelo fundador a partir de posts reais): numeração dupla "1.1" no carrossel (strip do "N." no render) e Threads recebendo só a capa do carrossel + legenda truncada (carrossel nativo via API). Investigação por workflow de 6 agentes (3 leitores + 3 verificadores adversariais). Em seguida: teto de 7 no carrossel do Threads + legenda enxuta text-first (`buildThreadsCaption`). **Follow-ups deferidos (candidatos a §4):** (a) camada centralizada de capacidades por plataforma (`PLATFORM_CAPABILITIES`: supportsCarousel, captionMaxLen, mediaTypes) unificando limites hoje espalhados (Threads 500 / YouTube 4900 / IG 2200) + resolver mismatch latente LinkedIn (PLATFORM_FORMATS aceita carousel, multi-publisher lança unavailable); (b) posts de TEXTO PURO nativos no Threads (novo formato "text" na geração/schema/fan-out); (c) **IMAGEM REAL DA FERRAMENTA nos slides** quando o post cita ferramentas nomeadas (cadeia acervo R2 → screenshot Microlink → logo.dev → IA/gradiente; mesma doutrina de footage real da Fase 2 do reel; vale p/ vídeo/gif via b-roll). Adiados por escopo; fixes cirúrgicos priorizados |
| 2026-06-12 | W-25 (identidade Nebula unificada) implantado →§7: o fundador apontou incongruência entre a LP dark premium e o painel claro; tema Nebula promovido a global (tokens :root/.dark), fontes Space Grotesk+Inter globais, produto dark-only (forcedTheme), ThemeToggle removido. Reverte a decisão "só na LP" de W-23 — agora LP e painel compartilham uma identidade única |
| 2026-06-12 | W-26 (paywall por assinatura) implantado →§7: pergunta do fundador ("quem descobre a URL acessa?") revelou que o produto era só auth-gated, sem gate de ASSINATURA — motor publicava de graça pós-trial. Gate active/trialing no motor (enqueue+publish-approved, pausar-e-preservar) e no painel (geração, autopilot, conexão, banner). 395 testes verdes |
| 2026-06-14 | M-42 (otimizador iterativo de conteúdo) implantado →§7: a pedido do fundador (qualidade dos posts melhorando "no automático"), o refino de 1 passe virou loop "nota→crítica→reescrita" (quality-gate pontua, reescrita corrige a fraqueza apontada, mantém a melhor versão até plateau). Skill `plan-optimizer` instalada (global). Review independente endereçado: backoff de quota no refino, validação de env contra NaN, break em no-op e logs de diagnóstico |
| 2026-06-14 | W-27 (esteira de logos da LP) implantado →§7: o fundador apontou um vão vazio na faixa de redes; a causa era cada cópia do marquee ser mais estreita que a tela — repetida 4× por cópia, a faixa preenche qualquer largura sem vão, animando ou congelada |
| 2026-06-15 | W-28 (carrossel formato "fio"/card de tweet) implantado →§7: pedido do fundador (carrossel estilo print de tweet com storytelling + imagem). Novo molde "thread" no renderizador Pillow (Inter variável embutida, pesos explícitos), modo de escrita em fio no prompt e fiação schema→IA→produce-media→carousel-task→Python; foto de perfil real do IG com fallback monograma. Decisão de segurança: SEMPRE a voz da própria conta, nunca impersonar terceiros. Ajuste de fonte após feedback (corpo Regular, nome Bold); visual validado por preview |
| 2026-06-16 | M-43 (paleta insensível a acentos) implantado →§7: ao alinhar a marca do fundador (@inteligenciafelix) à paleta de IA do Postador, descobri que "inteligência artificial" (com acento) não casava a chave sem acento e caía na cor errada. Normalização de acentos no match (`select_palette`) — o auto-conteúdo agora sai na identidade certa. Nicho recomendado p/ o ciano de IA: "inteligência artificial" |
| 2026-06-17 | W-29 (login Google) implantado →§7: o fundador travou no login social com "unable_to_create_user"; diagnóstico read-only no banco revelou `account` SEM a coluna `id_token` (Better Auth grava o id_token do Google) → INSERT da conta falhava e deixava usuário órfão. Coluna adicionada (schema + migração + ALTER em prod), órfão removido. Antes disso, o `redirect_uri` no Google Console também foi corrigido (config do fundador) |
| 2026-06-12 | BILL-04: ciclo de receita fechado no código — Stripe Customer Portal (autogerenciar/trocar/cancelar) via createBillingPortalSession + botão "Gerenciar assinatura" no /billing (só quem tem stripeCustomerId); aviso no /billing?upgrade=connect (gate de conexão). Restante do Stripe é config do fundador (produtos/preços + STRIPE_SECRET_KEY/WEBHOOK_SECRET/PRICE_* + registrar webhook) |
| 2026-06-21 | Pacote de transparência deployado: W-43 (Painel Status da Automação — selo honesto LIGADA/pausada + horários reais de pico do nicho + próxima/última publicação + redes), W-44 (Feed de Atividade no dashboard — publicou/agendou/falhou), M-56 (e-mail ao dono quando publica — reusa cliente Resend, gated por RESEND_API_KEY, degrada gracioso). F-2 reescrita para deixar claro que a chave vai no MOTOR (Trigger.dev). Automação que trabalha sozinha precisa reportar — transparência = confiança |
