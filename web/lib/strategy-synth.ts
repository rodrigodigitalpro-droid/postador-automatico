import { GoogleGenerativeAI } from '@google/generative-ai';
import { z } from 'zod';
// W-50 — falhas daqui são mostradas ao usuário como estão (texto já em pt-BR).
import { UserFacingError } from '@/lib/action-error';

// ============================================================
// CONTRATO DA ESTRATÉGIA — Fase 1A "Estrategista Digital"
// Este shape é consumido pelo motor de conteúdo. NÃO altere sem
// sincronizar com o motor. Validado com zod após a síntese da IA.
// ============================================================

// ── Coerção tolerante ────────────────────────────────────────────────────
// LLMs variam o TIPO dos campos entre chamadas: `ticket` ora número ora string,
// `pains`/`desires` ora string ora ARRAY de itens, números ora "70" ora 70.
// Estes helpers normalizam ANTES de validar — o tipo de SAÍDA continua o mesmo
// (string/number/string[]), então o contrato consumido pelo motor não muda.
const toStr = (v: unknown): unknown =>
  v == null
    ? v
    : Array.isArray(v)
      ? v.filter((x) => x != null).map(String).join('; ')
      : String(v);

const flexStr = z.preprocess(toStr, z.string().min(1));
const flexStrOpt = z.preprocess(
  (v: unknown) => (v == null || v === '' ? undefined : toStr(v)),
  z.string().optional(),
);
const flexNum = z.preprocess(
  (v: unknown) =>
    typeof v === 'string'
      ? Number(v.replace(/[^0-9.,-]/g, '').replace(',', '.'))
      : v,
  z.number(),
);
const flexStrArr = z.preprocess((v: unknown) => {
  if (v == null) return v;
  const arr = Array.isArray(v) ? v : [v];
  return arr.filter((x) => x != null && String(x).trim() !== '').map(String);
}, z.array(z.string().min(1)).min(1));

export const strategySchema = z.object({
  positioning: flexStr,
  objective: flexStr,
  metric: flexStr,
  // v4.1 — modelo de autoridade: 'pessoal' (especialista/creator, 1ª pessoa)
  // ou 'marca' (página temática/empresa). Classificado pela IA a partir do
  // briefing; define os ARQUÉTIPOS de conteúdo no motor. Valor inválido ou
  // ausente → undefined (motor assume 'marca' — compat. retroativa).
  brandType: z.enum(['pessoal', 'marca']).optional().catch(undefined),
  offer: z.object({
    what: flexStr,
    monetization: flexStr,
    ticket: flexStrOpt,
  }),
  // Fase 4 — URL de destino da oferta (página de vendas, lead magnet, WhatsApp,
  // link na bio). Opcional: quando presente, posts de fundo recebem um link
  // rastreável (/r/<code>) com UTMs para medir conversão. Compat. retroativa:
  // estratégias antigas sem este campo continuam válidas.
  // SEGURANÇA: só http(s) — z.url() aceita `javascript:`/`data:`, que virariam
  // destino do redirect público /r/<code>. O .catch descarta valores inválidos.
  destinationUrl: z
    .string()
    .url()
    .refine((u) => /^https?:\/\//i.test(u), 'apenas http(s)')
    .optional()
    .catch(undefined),
  icp: z.object({
    who: flexStr,
    pains: flexStr,
    desires: flexStr,
    transformation: flexStr,
  }),
  pillars: z
    .array(
      z.object({
        name: flexStr,
        description: flexStr,
      }),
    )
    .min(1),
  funnelMix: z.object({
    topo: flexNum,
    meio: flexNum,
    fundo: flexNum,
  }),
  voice: z.object({
    tone: flexStr,
    dos: flexStrArr,
    donts: flexStrArr,
  }),
  kpis: flexStrArr,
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
  "brandType": "pessoal OU marca — 'pessoal' se o briefing descreve UMA PESSOA construindo autoridade (especialista, mentor, creator que fala 'eu'); 'marca' se descreve uma página temática, empresa ou projeto sem rosto definido",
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
- Os pilares são LENTES editoriais duráveis (ângulos recorrentes), NÃO tópicos fixos — o TEMA de cada post vem da notícia/tendência do dia. Em nichos de ritmo rápido (IA, tecnologia, marketing, cripto, finanças), enquadre-os como um RADAR de novidade: ex. "o que saiu essa semana", "o que dá pra usar hoje", "o que vem por aí", "você tá usando errado". Cada pilar deve funcionar como um filtro pra ler a notícia do dia, não como um assunto isolado e atemporal.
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
const SYNTH_MAX_ATTEMPTS = 3;

export async function synthesizeStrategy(briefing: Briefing): Promise<Strategy> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new UserFacingError(
      'A geração por IA não está configurada (GEMINI_API_KEY ausente). Tente novamente mais tarde.',
    );
  }

  const genAI = new GoogleGenerativeAI(apiKey);
  const model = genAI.getGenerativeModel({
    model: 'gemini-2.5-flash',
    generationConfig: { responseMimeType: 'application/json' },
  });

  // Retry: LLMs ocasionalmente devolvem JSON malformado ou com tipos fora do
  // contrato. Tentamos até SYNTH_MAX_ATTEMPTS vezes; o schema tolerante
  // (flexStr/flexNum/flexStrArr) já absorve a maior parte das variações de tipo.
  let lastReason = 'desconhecido';
  for (let attempt = 1; attempt <= SYNTH_MAX_ATTEMPTS; attempt++) {
    let rawText: string;
    try {
      const result = await model.generateContent(buildPrompt(briefing));
      rawText = result.response.text();
    } catch {
      lastReason = 'api'; // não propaga detalhes do SDK (podem ter dados sensíveis)
      continue;
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawText);
    } catch {
      lastReason = 'json';
      continue;
    }

    const validated = strategySchema.safeParse(parsedJson);
    if (validated.success) {
      return validated.data;
    }
    lastReason = 'schema';
  }

  // Esgotou as tentativas — mensagem amigável conforme a última falha.
  if (lastReason === 'api') {
    throw new UserFacingError('Não foi possível gerar a estratégia agora. Tente novamente em instantes.');
  }
  throw new UserFacingError('A estratégia gerada está incompleta. Tente gerar novamente.');
}
