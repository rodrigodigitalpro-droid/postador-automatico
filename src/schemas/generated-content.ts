import { z } from "zod";

/**
 * Discriminated union on `format`.
 * - image/video: has `script` (string), no `slides`
 * - carousel:    has `slides` (string[]), no `script`
 * Downstream tasks (Phase 3) can narrow with switch(content.format) for full type safety.
 *
 * hashtags min(3): o prompt pede 3-5 específicas (M-125 — antes pedia 15-25 e
 * um post real saiu com ~20 genéricas). min(5) rejeitaria uma saída legítima de
 * 3-4 tags e derrubaria a geração inteira. max(30) fica: excesso NÃO derruba —
 * o teto duro (M-233: 5, regra do Instagram) é aplicado depois,
 * deterministicamente (sanitizeHashtags e buildFullCaption).
 */
export const GeneratedContentSchema = z.discriminatedUnion("format", [
  z.object({
    format: z.literal("image"),
    script: z.string().min(1, "script é obrigatório para image"),
    caption: z.string().min(1, "caption é obrigatório"),
    hashtags: z.array(z.string().min(1)).min(3).max(30),
    // M-45 — palavras-chave (EN, 2-4) do TEMA do post para buscar a foto de
    // fundo no Pixabay. Opcional; ausente → cai para a query do nicho.
    imageQuery: z.string().max(120).optional(),
  }),
  z.object({
    format: z.literal("carousel"),
    slides: z.array(z.string().min(1)).min(2).max(10),
    caption: z.string().min(1, "caption é obrigatório"),
    hashtags: z.array(z.string().min(1)).min(3).max(30),
    // W-28 — molde visual do carrossel: "default" (texto sobre foto),
    // "thread" (card estilo tweet, formato fio) ou "dramatic" (estilo
    // @modocaverna: capa com manchete gigante, slides numerados, CTA com
    // palavra-chave em caixa). Ausente = "default".
    template: z.enum(["default", "thread", "dramatic"]).optional(),
    // M-45 — palavras-chave do tema p/ a foto de fundo (ver variant image).
    imageQuery: z.string().max(120).optional(),
    // Logo real da ferramenta nos slides (template "dramatic"): domínio OFICIAL
    // por slide, ALINHADO por índice com `slides` (ex.: slides[1]="Canva::..."
    // -> slideDomains[1]="canva.com"). "" nos slides sem ferramenta (capa, texto,
    // CTA). Opcional; ausente -> nenhum logo (comportamento atual). O domínio é o
    // caminho CONFIÁVEL p/ o logo.dev (por nome traria marca errada).
    slideDomains: z.array(z.string()).optional(),
    // M-103 — query de IMAGEM DE FUNDO por slide (EN, 2-4 palavras), ALINHADA por
    // índice com `slides`, casada com o TEXTO DAQUELE slide (não o tema geral do
    // post). "" na capa (reusa imageQuery), no slide de texto e no CTA (ficam no
    // gradiente limpo). Espelha slideDomains/brollQueries. Ausente → cai no
    // imageQuery global (comportamento pré-M-103). Corrige a raiz da incoerência:
    // antes UMA query servia todos os slides → foto do tema, não do slide.
    slideQueries: z.array(z.string().max(120)).optional(),
    // M-110 #prova-documental — REFERÊNCIA de fonte externa (só carrossel dramatic
    // de NOTÍCIA). A IA NÃO escreve URL em conteúdo (toda URL da IA é presumida
    // inventada); aqui ela só emite uma REFERÊNCIA estruturada copiando FIELMENTE
    // publisher/headline/url do <market_pulse> real. O MOTOR (generate-content)
    // cross-checa a url contra o brief usado — reprovou → descarta o campo com log
    // (o post segue sem o slide, nunca bloqueia). O RENDERER desenha a URL de forma
    // determinística a partir do dado JÁ VALIDADO — a IA nunca "escreve URL solta".
    // Opcional: payloads antigos seguem válidos; sem fonte no brief → a IA omite.
    sourceProof: z
      .object({
        publisher: z.string().min(1).max(60),
        headline: z.string().min(1).max(200),
        // Data ISO (YYYY-MM-DD) da notícia, quando o brief a trouxer. Opcional.
        dateISO: z.string().max(20).optional(),
        url: z
          .string()
          .max(300)
          // Defesa em profundidade (review M-110): o cross-check contra o brief
          // já barraria lixo, mas href/render nunca deve ver javascript:/data:.
          .refine((u) => /^https?:\/\//i.test(u), "sourceProof.url deve ser http(s)"),
      })
      .optional(),
  }),
  z.object({
    format: z.literal("video"),
    script: z.string().min(1, "script é obrigatório para video"),
    caption: z.string().min(1, "caption é obrigatório"),
    hashtags: z.array(z.string().min(1)).min(3).max(30),
    // M-45 — palavras-chave do tema p/ a foto de fundo (ver variant image).
    imageQuery: z.string().max(120).optional(),
    // M-54 — doutrina @odanilogato: frase-âncora do HOOK (5-9 palavras, caixa
    // alta) renderizada como TARJA VERMELHA nos 0-3s do reel. Opcional —
    // ausente → o builder cai na 1ª frase do roteiro (fallback, nunca vazio).
    hookFrase: z.string().max(120).optional(),
    // M-66 — mood da TRILHA DE FUNDO que combina com o TOM deste vídeo (a mesma
    // IA que escreveu o roteiro escolhe). Deve ser um dos 7 moods da biblioteca;
    // normalizado depois (normalizeMood). Ausente/inválido → cai na tendência do
    // nicho (comportamento atual) — degradação graciosa.
    musicMood: z.string().max(40).optional(),
    // M-75 — B-ROLL POR CENA: a IA emite uma query EN concreta (2-5 palavras) do
    // QUE mostrar para CADA FRASE do roteiro, NA MESMA ORDEM (espelha brollQuery
    // do talking-head). produce-media alinha ao nº de cenas pós-scriptToSlides.
    // Ausente → b-roll cai na query genérica do nicho (comportamento atual).
    brollQueries: z.array(z.string().max(120)).optional(),
    // M-75 — domínio OFICIAL por cena quando a frase cita uma ferramenta nomeada
    // (ex.: "canva.com"), p/ a UI REAL (screenshot via Microlink, gated F-22).
    // "" nas cenas sem ferramenta. Espelha slideDomains do carrossel.
    brollDomains: z.array(z.string()).optional(),
    // M-112 #rótulos-dinâmicos — RÓTULO por cena (kicker do reel V5), alinhado por
    // índice às frases do script (espelha brollQueries): 2-4 palavras em CAPS
    // ESPECÍFICAS do conteúdo daquela frase (ex.: "VAZAMENTO NA ANTHROPIC",
    // "3 FERRAMENTAS GRÁTIS"). "" quando não houver rótulo bom (a cena vai SEM
    // pill — proibido rótulo genérico tipo "O PROBLEMA"). O planner ainda aplica
    // uma denylist local (defesa em profundidade). Ausente → todas sem rótulo.
    sceneLabels: z.array(z.string().max(60)).optional(),
  }),
  z.object({
    // Post de TEXTO PURO nativo do Threads (text-first): UMA frase/ideia curta de
    // impacto. SEM mídia, script ou slides — o corpo do post É a `caption`. Vai
    // só pra redes que aceitam texto (Threads); IG/Shorts pulam (platformsupports
    // não inclui "text"). Cadência alta (ver agendador de texto).
    format: z.literal("text"),
    caption: z.string().min(1, "caption é obrigatório").max(500),
    // Threads usa poucas/nenhuma hashtag (buildThreadsCaption descarta o bloco) —
    // opcional aqui.
    hashtags: z.array(z.string().min(1)).max(30).optional(),
  }),
]);

export type GeneratedContent = z.infer<typeof GeneratedContentSchema>;
