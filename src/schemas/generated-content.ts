import { z } from "zod";

/**
 * Discriminated union on `format`.
 * - image/video: has `script` (string), no `slides`
 * - carousel:    has `slides` (string[]), no `script`
 * Downstream tasks (Phase 3) can narrow with switch(content.format) for full type safety.
 */
export const GeneratedContentSchema = z.discriminatedUnion("format", [
  z.object({
    format: z.literal("image"),
    script: z.string().min(1, "script é obrigatório para image"),
    caption: z.string().min(1, "caption é obrigatório"),
    hashtags: z.array(z.string().min(1)).min(5).max(30),
    // M-45 — palavras-chave (EN, 2-4) do TEMA do post para buscar a foto de
    // fundo no Pixabay. Opcional; ausente → cai para a query do nicho.
    imageQuery: z.string().max(120).optional(),
  }),
  z.object({
    format: z.literal("carousel"),
    slides: z.array(z.string().min(1)).min(2).max(10),
    caption: z.string().min(1, "caption é obrigatório"),
    hashtags: z.array(z.string().min(1)).min(5).max(30),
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
  }),
  z.object({
    format: z.literal("video"),
    script: z.string().min(1, "script é obrigatório para video"),
    caption: z.string().min(1, "caption é obrigatório"),
    hashtags: z.array(z.string().min(1)).min(5).max(30),
    // M-45 — palavras-chave do tema p/ a foto de fundo (ver variant image).
    imageQuery: z.string().max(120).optional(),
    // M-54 — doutrina @odanilogato: frase-âncora do HOOK (5-9 palavras, caixa
    // alta) renderizada como TARJA VERMELHA nos 0-3s do reel. Opcional —
    // ausente → o builder cai na 1ª frase do roteiro (fallback, nunca vazio).
    hookFrase: z.string().max(120).optional(),
  }),
]);

export type GeneratedContent = z.infer<typeof GeneratedContentSchema>;
