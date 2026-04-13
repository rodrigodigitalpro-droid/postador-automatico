# Phase 3: Produção de Mídia — Context

**Gathered:** 2026-04-13
**Status:** Ready for planning

<domain>
## Phase Boundary

Esta phase entrega três Trigger.dev tasks independentes que produzem mídia e fazem upload para R2:

- **image-task** — recebe `script` (string) do GeneratedContent, gera imagem PNG 1080×1080 com Pillow, faz upload para R2, retorna URL pública
- **carousel-task** — recebe `slides` (string[]) do GeneratedContent, gera um PNG 1080×1080 por slide com Pillow, faz upload de todos para R2, retorna array de URLs
- **video-task** — recebe o resultado do carousel-task (array de slides já renderizados) + `script` do GeneratedContent, monta slideshow com narração Edge TTS + música de fundo + legendas, faz upload do MP4 para R2, retorna URL pública

O pipeline de vídeo depende do carousel-task: video-task usa as imagens já geradas pelo Pillow como frames do slideshow.

</domain>

<decisions>
## Implementation Decisions

### Visual das Imagens (Pillow)

- **D-01:** Fundo claro — branco, creme ou cinza claro (não fundo escuro). Tom limpo e profissional.
- **D-02:** Fonte sans-serif moderna — Poppins, Montserrat ou Inter. Leitura fácil no mobile.
- **D-03:** Pouco texto por imagem/slide — 1 frase impactante por slide. Estilo de autoridade, não de artigo.
- **D-04:** Visual profissional, que não pareça gerado por IA. Referência: conteúdo educativo de autoridade em saúde/suplementos — sem mostrar pessoas, padrão visual consistente, carrosséis educativos.
- **D-05:** Dimensões: 1080×1080 px para image-task e cada slide de carousel-task (formato quadrado Instagram). Frames de vídeo: 1080×1920 (9:16 Reels).
- **D-06:** Nicho de referência para MVP: saúde/emagrecimento. O usuário vai compartilhar referência visual detalhada — Claude usa boas práticas de design para conteúdo de saúde profissional enquanto isso.
- **D-07:** Rodapé com @handle do Instagram em TODAS as imagens e slides. Sutil, canto inferior. Lido do ClientConfig (`instagramHandle`).

### Paleta de Cores

- **D-08:** Paleta padrão por nicho. Claude define a paleta com base no `niche` do ClientConfig. Sem config extra por cliente no MVP.
  - Saúde/emagrecimento: tons verdes, brancos, neutros quentes (creme, bege)
  - Negócios/empreendedorismo: azul, preto, dourado
  - Genérico (fallback): branco com accent azul ou verde

### Estrutura do Vídeo (video-task)

- **D-09:** O vídeo é um slideshow das imagens PNG já geradas pelo carousel-task (não gera fundo próprio). video-task recebe array de buffers de imagem (ou URLs R2 dos slides) como input.
- **D-10:** Duração por slide sincronizada com a narração — Edge TTS gera áudio por slide, cada slide fica visível pelo tempo da sua narração.
- **D-11:** Transição: corte direto entre slides (sem fade). Estilo moderno e dinâmico.
- **D-12:** Música de fundo via **API do Pixabay Music** (gratuita, royalty-free). Busca por humor/gênero conforme nicho. Requer `PIXABAY_API_KEY` no ambiente Trigger.dev.
- **D-13:** Volume: narração em destaque (~80%), música de fundo em ~20-30%. FFmpeg mixa os dois tracks.
- **D-14:** Legendas sincronizadas com a narração. Texto simples centralizado na parte inferior da tela. Fonte branca com sombra/contorno escuro. Implementado via FFmpeg `drawtext` ou `subtitles` filter.
- **D-15:** Estilo do vídeo para MVP: texto na tela (legenda) + narração + música + slideshow de imagens Pillow. Motion graphics animados e cortes de embalagem de produto são futuras evoluções (deferred).

### Organização das Keys no R2

- **D-16:** Estrutura de key: `{clientId}/{date}/{uuid}.{ext}`
  - Exemplo: `rodrigo/2026-04-13/3f8a2c1b.png`, `rodrigo/2026-04-13/7d4e9a2f.mp4`
  - `date` = YYYY-MM-DD (data de geração)
  - `uuid` = `crypto.randomUUID()` (sem hífens para evitar problemas de URL)
- **D-17:** Arquivos são deletados do R2 após publicação confirmada. A limpeza é responsabilidade da Phase 4 (publish-task) — após publicação bem-sucedida, chama `deleteFromR2(key)`. Economiza o free tier de 10 GB/mês.

### Claude's Discretion

- Tamanho de fonte: Claude define baseado na quantidade de texto por slide (mais texto → fonte menor)
- Padding/margem interna das imagens: Claude define valores que garantam legibilidade
- Sombra/contorno no texto para contraste sobre fundo claro: implementar conforme necessário
- Localização dos scripts Python: `scripts/pillow/` na raiz do projeto
- Integração Python→Node.js: base64 via stdout (já decidido pela research)
- Número e formato de slides: determinado pelo output da Phase 2 (GeneratedContent)
- Fallback de fonte: se Poppins/Montserrat/Inter não disponíveis no container, usar DejaVu Sans (inclusa no Python)

</decisions>

<canonical_refs>
## Canonical References

**Downstream agents MUST read these before planning or implementing.**

### Schemas e Contratos de Dados
- `src/schemas/generated-content.ts` — discriminated union `GeneratedContent`: `image/video` tem `script`, `carousel` tem `slides[]`. Tasks recebem este tipo como input.
- `src/schemas/client-config.ts` — ClientConfig schema. Contém `instagramHandle`, `niche`, `language`. Lido pelas tasks para branding e paleta.

### Infraestrutura Existente
- `src/r2-client.ts` — `uploadToR2(key, body, contentType)` já funcional. Tasks chamam diretamente.

### Task Existente (referência de padrão)
- `trigger/generate-content.ts` — Padrão de implementação de task Trigger.dev neste projeto. Seguir mesma estrutura (import, retry config, AbortTaskRunError para erros não-retriáveis).

### Configuração do Projeto
- `trigger.config.ts` — Configuração do Trigger.dev. Build extensions (python, ffmpeg) devem ser adicionadas aqui.
- `.planning/phases/03-produ-o-de-m-dia/03-RESEARCH.md` — Research completo: versões de bibliotecas, padrão base64 Python→Node.js, fluent-ffmpeg, @andresaya/edge-tts, @trigger.dev/python.

### Specs Externas
- Instagram Reels specs: MP4, H.264, 9:16 (1080×1920), 5–90s, max 100MB, áudio AAC
- Pixabay Music API: `https://pixabay.com/api/` com param `key=PIXABAY_API_KEY&media_type=music`

</canonical_refs>

<code_context>
## Existing Code Insights

### Reusable Assets
- `src/r2-client.ts` → `uploadToR2(key, body, contentType)`: Upload pronto, retorna URL pública. Nenhuma modificação necessária.
- `src/schemas/generated-content.ts` → `GeneratedContent` type: Input tipado para as 3 tasks. Usar `switch(content.format)` para narrowing.
- `src/schemas/client-config.ts` → `ClientConfig` type: `instagramHandle` para rodapé, `niche` para paleta de cores, `language` para Edge TTS.

### Established Patterns
- Tasks ficam em `trigger/` (ex: `trigger/generate-content.ts`)
- Scripts Python ficam em `scripts/pillow/` (novo diretório a criar)
- Retry configurado via `retry:` dentro de `task({})` — ver `trigger/generate-content.ts`
- Erros de payload inválido → `AbortTaskRunError` (não retriáveis)
- Env vars lidas de `process.env` diretamente — nunca hardcoded

### Integration Points
- image-task e carousel-task recebem `GeneratedContent` como payload (Phase 2 produz, Phase 3 consome)
- video-task recebe o output do carousel-task (array de image buffers ou URLs R2) + script do GeneratedContent
- Phase 4 (publish-task) vai receber URLs R2 retornadas por estas tasks e será responsável pelo cleanup pós-publicação

</code_context>

<specifics>
## Specific Ideas

- Usuário quer visual que "passe autoridade sem mostrar pessoas" — conteúdo educativo, profissional, estilo marca de suplemento/saúde
- Referência visual detalhada a ser compartilhada pelo usuário — Claude usa boas práticas de design para saúde até receber a referência
- Edge TTS: narração por slide (não por roteiro inteiro). Cada slide tem seu próprio áudio para sincronizar corretamente com a imagem
- Pixabay Music: buscar faixa com humor "motivacional" ou "calmo/confiante" por default para nicho saúde
- Legendas: frase por slide (não palavra por palavra) para MVP — karaokê é deferred

</specifics>

<deferred>
## Deferred Ideas

- **Motion graphics animados** — transições animadas entre slides, texto com animação de entrada/saída
- **Cortes de embalagem de produto** — inserção de vídeo de produto/embalagem nos Reels (requer footage de vídeo)
- **Enquetes e quizzes interativos** — funcionalidade nativa do Instagram (não gerada por esta task)
- **Chamadas interativas** — elementos do Instagram Stories/Reels (stickers, etc.)
- **Paleta de cores configurável por cliente** — no MVP, paleta é definida por nicho. Futuro: ClientConfig aceita `primaryColor` e `secondaryColor`
- **Logo do cliente nas imagens** — ClientConfig aceita URL de logo para inserção nas mídias
- **Karaokê (palavra por palavra)** — legendas word-by-word sincronizadas. MVP usa frase por slide.

</deferred>

---

*Phase: 03-produ-o-de-m-dia*
*Context gathered: 2026-04-13 via /gsd-discuss-phase*
