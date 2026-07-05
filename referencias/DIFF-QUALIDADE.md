# DIFF DE QUALIDADE — outputs reais × régua (2026-07-03)

> Análise multi-agente sobre os ARQUIVOS REAIS em disco (cada imagem/frame foi
> aberto e olhado) + código do pipeline. Régua = doutrina documentada
> (@odanilogato reels / @modocaverna carrossel / anti-"cara de IA").
> Os 11 posts de referência do IG seguem pendentes de captura (ver INDICE.md).

## Inventário analisado

| Lado | Material | Estado |
|---|---|---|
| Output atual — carrossel | `internas/fable5-slide1..7.png` + capa NASA | ✅ visto slide a slide |
| Output atual — reel v2 | 19 frames fps=1 (`dossies/frames-reel-v2/`) do demo 18,5s | ✅ visto frame a frame |
| Output legado — reel | 3 frames do `samples/demo-m36.mp4` (11/jun) | ✅ visto (baseline de evolução) |
| Output — imagem única | Sem amostra recente em disco → diff DE CÓDIGO | ⚠️ 2 bugs achados no caminho |
| Referência — 11 posts IG | Links no INDICE.md | ❌ IG bloqueou captura (pendente) |
| Vault Obsidian | `Projetos/Postador-SaaS.md` | ❌ não existe no vault |

## Notas honestas

- **Carrossel: 6,5/10** — esqueleto @modocaverna INTEIRO (capa/numerados/reflexivo/CTA, contraste de texto impecável, grão, logo real da Anthropic); o slide 4 (corredor escuro) é **nível agência**. Seguram a nota: foto de outro assunto ainda passando, cores sem grade de marca, numeral fantasma sumido.
- **Reel v2: 5,5/10** — fundação certa (hook instantâneo, costura, CTA, ducking real, loudnorm, grão, zero clichê); faltam os 3 pilares de RETENÇÃO (beats 2,5s, karaokê, transições) + textos cortados no meio.
- **Reel legado (11/jun): 2/10** — o v2 é um salto enorme; nada regrediu EXCETO a legenda (o legado tinha legenda queimada; o v2 não tem nenhuma).
- **Imagem única: sem nota visual** — mas o CÓDIGO revela que ela ficou **fora do M-105** (ainda Pixabay por popularidade, sem denylist/ranking/piso = o caminho "mesa pra geladeira" segue VIVO neste formato).

## FILA PRIORIZADA (regra: fix que conserta 2+ formatos sobe)

| # | Fix | Formatos | Causa | Esforço |
|---|---|---|---|---|
| **1** | **Coerência de foto em TODO formato de imagem**: piso de relevância 2 (default) + exigir ≥1 palavra do TÍTULO do slide + **rotear a imagem única pelo stock ranqueado do M-105** (hoje usa `fetchPixabayPhoto` por popularidade!) + estender `STOCK_DENY` com clichês (matrix/binary/code rain) | carrossel + imagem | `image-generator.ts:154` (piso=1), `:227-234/383-396` (imagem única fora do M-105), `image-relevance.ts:21-30` | baixo-médio |
| **2** | **Grade de cor da marca em toda foto**: desaturar ~40% + multiply/soft-light com o gradiente da paleta em `_dramatic_base` — mata o "cada slide de uma cor" (verde-limão, matrix, videogame) e unifica os 3 degraus de fonte numa identidade | carrossel + imagem | `generate_image.py:805-814` (compõe foto crua) | baixo (~10 linhas Pillow) |
| **3** | **Nunca cortar frase no meio**: `distillHeadline` corta duro em N palavras ("esse e me segue que todo dia eu" no CTA!) — recuar até palavra de conteúdo, nunca terminar em stopword; CTA corta em fronteira de cláusula | reel (todas as cenas) | `anim-scene-planner.ts:151-152, 250-253` | baixo |
| **4** | **Pacote polish barato** (4 fixes): fontes Inter/Archivo no reel via @font-face (hoje renderiza Segoe UI!); numeral fantasma com contraste por luminância (helper já existe no arquivo); última cena SEM fade-out (fim preto de ~1s); ícones sem repetição no mesmo reel + regra própria pro CTA | reel + carrossel | `reel-template.ts:70, 176-177`, `generate_image.py:882`, `reel-icons.ts:40,48` | baixo |
| **5** | **Retenção do reel — M-100 L2 + M-102 ranks**: legenda karaokê word-by-word (edge-tts `getWordBoundaries` já disponível), micro-beats a cada ~2,5s dentro da cena (nada parado >4s), transições whip/wipe, parallax, glow | reel | planejado-não-implementado (MELHORIAS M-100 L2 / M-102 ranks 3-9) | médio-alto |
| **6** | **Copy/layout do carrossel**: CTA com palavra de comando destacada (reativar `Pergunta::PALAVRA` — a caixa violeta `_dramatic_cta` existe e é código morto!); teto de 3 linhas no subtítulo (fonte 39→34 antes de truncar); handle da capa pro topo | carrossel | `build-prompt.ts:259`, `generate_image.py:892-897, 832, 946-983` | baixo |
| **7** | **Decisões do fundador**: (a) hook do reel animado: tarja VERMELHA da doutrina M-54 ou o violeta atual vira o padrão? (b) imagem única com screenshot real (passar `template`+`logoDomain` no image-task — hoje o gate é inalcançável) | reel / imagem | `video-task.ts:242-243`, `image-generator.ts:214-222` + `image-task.ts:57-64` | baixo |

## Pontos fortes confirmados (não mexer)
Contraste texto×foto (gradiente de rodapé) impecável nos 8 slides; estrutura dramatic completa e na ordem; logo real via logo.dev; tipografia Archivo consistente no carrossel; grão em tudo; CTA honesta em todos os artefatos; hook do reel 100% visível em t=0; ducking/loudnorm reais; loop invisível.

## O que faltou pra completar o diff
1. **Os 11 posts de referência do IG** — captura bloqueada (login-wall). Destrava: extensão Claude in Chrome conectada OU exports/prints do fundador.
2. **Histórico publicado real** (o que saiu no feed) — depende de aprovação explícita de leitura do banco de produção ("pode ler as publicações do banco").
3. **Talking-head** — sem amostra em disco (M-80 segue pendente).
