import { GoogleGenerativeAI } from '@google/generative-ai';
import { z } from 'zod';

// ============================================================
// CONTRATO DA ESTRATÉGIA — Fase 1A "Estrategista Digital"
// Este shape é consumido pelo motor de conteúdo. NÃO altere sem
// sincronizar com o motor. Validado com zod após a síntese da IA.
// ============================================================

export const strategySchema = z.object({
  positioning: z.string().min(1),
  objective: z.string().min(1),
  metric: z.string().min(1),
  offer: z.object({
    what: z.string().min(1),
    monetization: z.string().min(1),
    ticket: z.string().optional(),
  }),
  // Fase 4 — URL de destino da oferta (página de vendas, lead magnet, WhatsApp,
  // link na bio). Opcional: quando presente, posts de fundo recebem um link
  // rastreável (/r/<code>) com UTMs para medir conversão. Compat. retroativa:
  // estratégias antigas sem este campo continuam válidas.
  destinationUrl: z.string().url().optional().catch(undefined),
  icp: z.object({
    who: z.string().min(1),
    pains: z.string().min(1),
    desires: z.string().min(1),
    transformation: z.string().min(1),
  }),
  pillars: z
    .array(
      z.object({
        name: z.string().min(1),
        description: z.string().min(1),
      }),
    )
    .min(1),
  funnelMix: z.object({
    topo: z.number(),
    meio: z.number(),
    fundo: z.number(),
  }),
  voice: z.object({
    tone: z.string().min(1),
    dos: z.array(z.string().min(1)).min(1),
    donts: z.array(z.string().min(1)).min(1),
  }),
  kpis: z.array(z.string().min(1)).min(1),
});

export type Strategy = z.infer<typeof strategySchema>;

// ============================================================
// BRIEFING — 7 blocos de texto livre respondidos pelo usuário.
// ============================================================

export const briefingSchema = z.object({
  objetivoMeta: z.string(),
  ofertaMonetizacao: z.string(),
  publicoICP: z.string(),
  posicionamento: z.string(),
  mensagemVoz: z.string(),
  conteudo: z.string(),
  restricoes: z.string(),
});

export type Briefing = z.infer<typeof briefingSchema>;

// ============================================================
// PROMPT — Estrategista Digital Sênior (PT-BR)
// ============================================================

function buildPrompt(briefing: Briefing): string {
  return `Você é um ESTRATEGISTA DIGITAL SÊNIOR especializado em marcas pessoais e negócios digitais no Instagram. Sua tarefa é transformar o briefing bruto abaixo em uma estratégia de marca clara, acionável e coerente.

Analise as respostas, conecte os pontos, preencha lacunas com inferências razoáveis e produza uma estratégia profissional. Seja específico e concreto — evite frases genéricas. Escreva tudo em português do Brasil.

BRIEFING DO USUÁRIO:
[1] Objetivo e meta: ${briefing.objetivoMeta || '(não informado)'}
[2] Oferta e monetização: ${briefing.ofertaMonetizacao || '(não informado)'}
[3] Público / ICP: ${briefing.publicoICP || '(não informado)'}
[4] Posicionamento: ${briefing.posicionamento || '(não informado)'}
[5] Mensagem e voz: ${briefing.mensagemVoz || '(não informado)'}
[6] Conteúdo: ${briefing.conteudo || '(não informado)'}
[7] Restrições: ${briefing.restricoes || '(não informado)'}

Responda APENAS com um objeto JSON válido (sem markdown, sem comentários) seguindo EXATAMENTE este formato:
{
  "positioning": "frase única e memorável de posicionamento da marca",
  "objective": "objetivo principal do negócio/perfil",
  "metric": "meta concreta e mensurável",
  "offer": { "what": "o que é vendido/entregue", "monetization": "como gera receita", "ticket": "faixa de ticket (opcional)" },
  "destinationUrl": "URL de destino da oferta SE o usuário informou um link (página de vendas, WhatsApp, lead magnet); omita o campo se não houver link claro",
  "icp": { "who": "quem é o cliente ideal", "pains": "principais dores", "desires": "principais desejos", "transformation": "transformação prometida" },
  "pillars": [ { "name": "nome do pilar de conteúdo", "description": "do que trata" } ],
  "funnelMix": { "topo": 70, "meio": 20, "fundo": 10 },
  "voice": { "tone": "tom de voz da marca", "dos": ["o que fazer"], "donts": ["o que evitar"] },
  "kpis": ["indicador 1", "indicador 2"]
}

Regras:
- Gere de 3 a 5 pilares de conteúdo.
- funnelMix: os três valores (topo + meio + fundo) devem somar 100, ajustados ao objetivo.
- "dos" e "donts": ao menos 3 itens cada.
- "kpis": ao menos 3 indicadores relevantes ao objetivo.
- Não inclua nenhum texto fora do objeto JSON.`;
}

// ============================================================
// SÍNTESE — chama o Gemini e valida o retorno com zod.
// ============================================================

/**
 * Sintetiza uma estratégia de marca a partir do briefing usando o Gemini.
 * Lê GEMINI_API_KEY do ambiente. NÃO loga a chave.
 * Lança Error com mensagem amigável se a chave estiver ausente ou o
 * JSON retornado não obedecer ao contrato.
 */
export async function synthesizeStrategy(briefing: Briefing): Promise<Strategy> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      'A geração por IA não está configurada (GEMINI_API_KEY ausente). Tente novamente mais tarde.',
    );
  }

  const genAI = new GoogleGenerativeAI(apiKey);
  const model = genAI.getGenerativeModel({
    model: 'gemini-2.5-flash',
    generationConfig: { responseMimeType: 'application/json' },
  });

  let rawText: string;
  try {
    const result = await model.generateContent(buildPrompt(briefing));
    rawText = result.response.text();
  } catch {
    // Não propaga detalhes do SDK (podem conter dados sensíveis).
    throw new Error('Não foi possível gerar a estratégia agora. Tente novamente em instantes.');
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawText);
  } catch {
    throw new Error('A IA retornou um formato inesperado. Tente gerar novamente.');
  }

  const validated = strategySchema.safeParse(parsedJson);
  if (!validated.success) {
    throw new Error('A estratégia gerada está incompleta. Tente gerar novamente.');
  }

  return validated.data;
}
