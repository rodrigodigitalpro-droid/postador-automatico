# Referências — concorrentes e padrões de qualidade

> Memória PERMANENTE das referências que guiam a qualidade do Postador.
> Regra: toda análise de concorrente (video-watch, workflow de pesquisa) salva o
> dossiê em `dossies/` e ganha uma linha aqui — nada de análise efêmera que morre
> com a sessão. Artefatos internos (nossa própria régua) ficam em `internas/`.

## Concorrentes / criadores (padrões permanentes)

| Referência | Formato | Por que é referência |
|---|---|---|
| **@odanilogato** (Instagram) | Reels | A DOUTRINA dos nossos reels: hook vermelho 0-3s, open loop, itens de valor empilhados costurados, CTA única no fim, ritmo por beats. Origem do M-54 (tarja vermelha) e da estrutura do roteiro de vídeo (`build-prompt.ts`). |
| **@diegoalmeida.ia** (Instagram) | Reels talking-head | O ALVO de edição do talking-head (M-80, pendente): split rosto-embaixo + UI-em-cima, legenda branca na costura dos frames. Foi analisado frame a frame em sessão anterior (dossiê perdido — ver lista abaixo). |
| **@modocaverna** (Instagram) | Carrossel | Origem do template "dramatic" (capa manchete gigante + slides numerados + CTA com palavra em caixa) — o molde padrão do nosso carrossel desde o W-28/M-98. |

## Links citados nesta sessão (2026-06-30 → 07-02)

| Link | Formato | Por que é referência |
|---|---|---|
| https://youtu.be/kFMuk4o-YmI | Vídeo YouTube (workflow) | Workflow **HyperFrames** (HTML determinístico com `seek(t)` → captura de frames → MP4). Validou a arquitetura do nosso reel animado (M-95/M-102) e apontou a evolução: GSAP/Lottie/Three.js para motion profissional. Insight destilado aplicado; dossiê frame a frame perdido. |
| https://www.youtube.com/watch?v=cK61XieuOtU | Vídeo YouTube | Assistido com a skill video-watch no início da sessão (pré-compactação). **Análise perdida — não sei mais o que era.** Reenviar se ainda for relevante. |
| https://www.instagram.com/reel/DaOvGtnjC79/ | Reel Instagram | Exemplo da **voz robótica rejeitada** pelo fundador ("não gostei dessa voz, muito robótica") — motivou o M-101 (voz Charon do Gemini TTS + fallback Edge). Referência do que EVITAR. |
| `DZ5IfVOAJqY` (ID citado pelo fundador) | Post (formato incerto — ID estilo YouTube) | Citado como "o conteúdo que começou no postador, formatação boa" — a RÉGUA de formatação aprovada do carrossel que o M-98 restaurou. Conteúdo em si não recuperado. |

## Artefatos internos (nossa régua de qualidade) — `internas/`

| Arquivo | O que é | Por que guardar |
|---|---|---|
| `cerebro-viral-2026.md` | **CÉREBRO VIRAL** — pesquisa profunda multi-rede (16/07/2026): 10 regras de ouro SE...ENTÃO, 12 princípios universais, matriz O QUÊ/COMO/QUANDO por rede, regras de conta pequena (mecânica do outlier), mitos derrubados + apêndice com evidência numérica (~800 shorts medidos, algoritmos oficiais, megaestudos 2025-26) | A FONTE DE VERDADE EDITORIAL do Postador — mandato do fundador ("tudo é padrão"). O M-141 codifica isto no motor; qualquer mudança editorial futura cita ou atualiza esta base. |
| `fable5-slide1..7.png` | Carrossel "Fable 5" (post sob medida M-104b, run com stock M-105) | Prova do pipeline de imagem coerente por slide: slide 2 = screenshot real do claude.ai; slide 3 = código hacker ("por que sumiu"); slide 4 = corredor escuro ("19 dias no escuro"); slide 5 = circuito/rede ("voltou hoje"); 6-7 = texto/CTA limpos por design. Régua atual do carrossel. |
| `fable5-capa-incoerente-nasa.png` | Capa que veio ERRADA (ônibus espacial da NASA pra "IA mais poderosa") | Exemplo canônico do que o **piso de relevância** deve barrar: match fraco de 1 palavra ("technology"). Motivou a proposta de `CAROUSEL_STOCK_MIN_SCORE=2` (decisão pendente do fundador). |
| `reel-v2-icones-demo.mp4` | Demo do reel v2 com ícones Lucide por cena (M-102) | O "piso sem cota": toda cena ilustrada mesmo com Gemini em 429 — ícone com mola + glow + grão/vinheta do M-100. |
| `reel-v3-m106-demo.mp4` | Demo do reel v3 (fila M-106 executada) | Tarja vermelha no hook (M-54), legenda karaokê palavra a palavra, micro-beats 2,5s, transição whip, glow ffmpeg, fontes Inter/Archivo embutidas, CTA segurando até o último frame, ícones únicos por cena. Compare com o v2 pra ver o salto. |
| `reel-v4-m107-demo.mp4` | **Demo do reel v4 (fila M-107 executada) — régua ATUAL** | Tudo do v3 + os padrões dos 4 reels de referência: karaokê **AMARELO #FFE600** na palavra ativa, **wordmark** tipográfico da ferramenta com glow quando a cena cita marca sem imagem, **name-reveal gigante** + pill "SIGA PRA MAIS" no fim, kicker nunca duplica o título (dedupe em list/statement/stat). Frames em `dossies/frames-reel-v4/`. |

## ❌ NÃO recuperado (perdido na compactação da sessão) — reenviar se quiser preservar

1. **Dossiês do video-watch** (frames + transcrição) dos 2 vídeos do YouTube: `kFMuk4o-YmI` (HyperFrames — o insight sobreviveu, os frames não) e `cK61XieuOtU` (**nem sei mais o tema** — este é o mais importante de reenviar).
2. **Screenshot do grid do Instagram** que você mandou reclamando do padrão visual ("não tem um padrão visual e não respeita as fontes/paleta") — evidência do problema que gerou o M-98.
3. **O conteúdo real do reel da voz robótica** (`DaOvGtnjC79`) — só o link sobrou; se quiser o dossiê (o que exatamente soa robótico), reenvia que eu assisto com o video-watch e salvo em `dossies/`.
4. **O post `DZ5IfVOAJqY`** ("formatação boa") — só o ID sobrou; não sei se era YouTube ou IG. Reenvia o link completo que eu documento a régua de formatação.
5. **O reel publicado ruim de 12:05** (faceless "90% preto, b-roll cobrindo slides bons") — citado na memória do M-89; o vídeo em si não está em lugar nenhum acessível.
6. **O reel talking-head `e0b4b84…mp4`** analisado frame a frame pro diagnóstico do M-80 (legenda com drift acumulado) — os frames da análise se foram; o diagnóstico sobreviveu no plano do M-80.
7. **Análises/prints do @diegoalmeida.ia** (o padrão split que queremos copiar no M-80) — só a descrição textual sobreviveu na memória; um dossiê visual dos reels dele aceleraria o M-80.

> Como reenviar: manda o link (eu assisto com o video-watch e salvo o dossiê em
> `dossies/`) ou o print/arquivo (eu salvo direto em `internas/` ou `dossies/`).

## 🎯 Régua "marca/autoridade 100% IA" — 11 posts (enviados 2026-07-03)

Enviados pelo fundador como o MODELO do que o Postador deve produzir: mesmo um
perfil de MARCA ou de AUTORIDADE fazendo conteúdo altamente relevante 100% com IA.
**✅ TODOS BAIXADOS E ANALISADOS (2026-07-05)** — via skill video-watch com cookies
do fundador + gallery-dl (7 carrosséis/imagens = 32 slides; 4 reels = 57 frames +
transcrição). Mídia em `dossies/ig-<code>/`; análises brutas em
`dossies/analises-11-referencias.json`; **régua consolidada + diff + fila M-107 em
[REGUA-CONCORRENTES.md](REGUA-CONCORRENTES.md)**.

| # | Link | img_index (carrossel?) |
|---|---|---|
| 1 | https://www.instagram.com/p/DXMmE1Wkf3B/ | sim (carrossel) |
| 2 | https://www.instagram.com/p/DaVwsHOB_b_/ | — |
| 3 | https://www.instagram.com/p/DaTL7hABhtF/ | — |
| 4 | https://www.instagram.com/p/DaRClUohZRT/ | — |
| 5 | https://www.instagram.com/p/DaQSdChEfxX/ | sim (carrossel) |
| 6 | https://www.instagram.com/p/DZxVBX4xZWY/ | — |
| 7 | https://www.instagram.com/p/DZAhjbzEVLH/ | sim (carrossel) |
| 8 | https://www.instagram.com/p/DXiFEzQkQYp/ | — |
| 9 | https://www.instagram.com/p/DXM9N08EaGZ/ | sim (carrossel) |
| 10 | https://www.instagram.com/p/DWmuPQPhT5Y/ | — |
| 11 | https://www.instagram.com/p/DWZGNIdEZVN/ | sim (carrossel) |

**Como capturar a mídia (escolha 1):**
- **A — Claude no Chrome (melhor):** com a extensão "Claude in Chrome" conectada e
  você logado no IG no navegador, eu abro cada post na SUA sessão e faço o
  screenshot (é navegação assistida no seu login, não roubo de cookie). Depois
  analiso e salvo os dossiês.
- **B — Você exporta:** salva/print de cada post e joga em `referencias/dossies/`
  (ou cola pra mim aqui), que eu analiso.
- **C — Reels:** se algum for reel (vídeo), o link direto do reel permite o
  video-watch em alguns casos; mas posts `/p/` de imagem/carrossel dependem de A ou B.
