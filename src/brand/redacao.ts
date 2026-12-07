/**
 * redacao — P-0009/T-02 (Playbook §8.18.6, §4.3, §2.6, GA1 a GA6, §8.8): o
 * texto do post, em 1 chamada ao Gemini no plano grátis, com um prompt curto
 * feito das regras. Sem juiz de IA: quem decide é a conferência determinística.
 * No máximo 1 reescrita, com o motivo da conferência.
 *
 * O texto da página oficial lida no dia vai no prompt: o modelo só pode usar
 * número e plano que estejam lá (RB04, RB47).
 */
import { REGRAS_ANTI_IA_PROMPT } from "./vicios-ia.js";
import { GoogleGenerativeAI } from "@google/generative-ai";
import { withModelFallback, GEMINI_PRIMARY_MODEL, GEMINI_FALLBACK_MODEL } from "../generation/model-fallback.js";
import type { Pauta } from "./pautas.js";

export interface Redacao {
  corpo: string;
  fecho: string;
}

const MOLDES: Record<string, string> = {
  "G-Resultado": "resultado + ferramenta + custo real (o que a página mostra)",
  "G-Pergunta": "pergunta com o nome da ferramenta",
  "G-Limite": "o que a página oficial mostra sobre o limite do uso grátis",
  "G-Lista": "número + o que é + para quem",
};

/** O prompt da redação do Threads Demo. PURO. */
export function promptThreadsDemo(input: {
  pauta: Pauta;
  textoDaPagina: string;
  urlFonte: string;
  motivoReescrita?: string | null;
}): string {
  const p = input.pauta;
  const molde = MOLDES[p.molde ?? ""] ?? MOLDES["G-Resultado"];
  const pagina = input.textoDaPagina.replace(/\s+/g, " ").slice(0, 6000);
  return [
    "Você escreve UM texto curto para o Threads do perfil @inteligenciafelix (IA para quem cria conteúdo).",
    "Português do Brasil, frases curtas, tom direto e honesto, sem exagero.",
    `Pauta: ${p.gancho ?? p.id}. Ferramenta: ${p.ferramenta ?? "(a da página)"}.`,
    `Molde do gancho: ${molde}.`,
    p.textoThreads ? `Referência de formato (não copie; use só o que a página confirma): ${p.textoThreads}` : "",
    `Página oficial lida hoje (${input.urlFonte}):`,
    `"""${pagina}"""`,
    "Regras:",
    "- corpo com UMA ideia, menos de 180 caracteres, terminando em pergunta (ponto de interrogação no fim);",
    "- primeiro uma frase com um fato concreto da página (número, limite ou o que a ferramenta faz); a pergunta do fim vem depois e puxa a experiência de quem lê; nunca um corpo que é só pergunta, nem pergunta que não informa nada (ex. ruim: 'é liberado para quem tem assinatura na página oficial?');",
    "- todo número e todo nome de plano TEM de estar escrito na página acima; sem número na página, não use número;",
    "- milhar sempre com 'mil': '10 mil', '30 mil'; nunca '10k', '10K', '10.000' ou '10,000';",
    "- nome de plano só como a página escreve; se a página não chama de 'plano grátis' ou 'free plan', escreva 'o uso grátis' ou 'sem assinatura', nunca 'plano grátis';",
    `- fale só de ${p.ferramenta ?? "a ferramenta desta página"}; não cite outra ferramenta nem número de outra página;`,
    "- diga 'segundo a página' ou 'pela página oficial' quando citar o que a ferramenta oferece;",
    "- nunca 'testei', 'não testei', 'usei', 'na minha experiência', 'segredo', promessa de dinheiro, caixa alta de manchete (a frase de honestidade o sistema põe);",
    "- nunca travessão; use ponto ou vírgula;",
    `- vícios de IA que o robô barra (skills anti-ia, headlines e ganchos do cofre):
- ${REGRAS_ANTI_IA_PROMPT}`,
    "- nunca peça para comentar uma palavra nem prometa mandar nada por direct;",
    "- o fecho responde 'o que isso muda para o seu conteúdo' em uma frase concreta, sem número novo e sem exagero: nunca 'garante', 'assegura', 'com certeza', 'nunca mais', 'sem limite'; diga o que dá para fazer ('dá para', 'ajuda a').",
    input.motivoReescrita ? `A versão anterior foi recusada por: ${input.motivoReescrita}. Corrija isso.` : "",
    'Responda SÓ com JSON: {"corpo": "...", "fecho": "..."}',
  ]
    .filter(Boolean)
    .join("\n");
}

/** Lê o JSON da resposta. null se não veio o formato. PURO. */
export function lerRedacao(raw: string): Redacao | null {
  const limpo = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "");
  const ini = limpo.indexOf("{");
  const fim = limpo.lastIndexOf("}");
  if (ini < 0 || fim <= ini) return null;
  try {
    const o = JSON.parse(limpo.slice(ini, fim + 1)) as { corpo?: unknown; fecho?: unknown };
    if (typeof o.corpo !== "string" || typeof o.fecho !== "string") return null;
    const corpo = o.corpo.trim();
    const fecho = o.fecho.trim();
    return corpo && fecho ? { corpo, fecho } : null;
  } catch {
    return null;
  }
}

export type Gerador = (prompt: string) => Promise<string>;

/**
 * P-0009 (pedido do dono, 06/12): o MODELO da escrita do post é parâmetro.
 * Ordem: o que o chamador passar; senão PRODUTOR_MODELO_ESCRITA; senão o
 * modelo principal da casa (GEMINI_MODEL, hoje gemini-2.5-flash). Só modelo
 * da faixa grátis da API (custo R$ 0): cobrança não se liga aqui.
 */
export function modeloDaEscrita(explicito?: string | null): string {
  const env = process.env.PRODUTOR_MODELO_ESCRITA?.trim();
  return (explicito?.trim() || env || GEMINI_PRIMARY_MODEL).trim();
}

/**
 * O gerador real: Gemini na faixa grátis. `modelo` escolhe o modelo da
 * escrita; `reserva: null` desliga o modelo reserva (no ensaio lado a lado,
 * para saber qual modelo escreveu cada texto).
 */
export function geradorGemini(
  apiKey: string | undefined = process.env.GEMINI_API_KEY,
  opts: { modelo?: string | null; reserva?: string | null } = {}
): Gerador {
  const modelo = modeloDaEscrita(opts.modelo);
  const reserva = opts.reserva === null ? modelo : (opts.reserva ?? GEMINI_FALLBACK_MODEL);
  const umaVez = (prompt: string) =>
    withModelFallback(async (modelName) => {
      const model = new GoogleGenerativeAI(apiKey!).getGenerativeModel({
        model: modelName,
        generationConfig: { temperature: 0.6, responseMimeType: "application/json" },
      });
      const res = await model.generateContent(prompt);
      return res.response.text();
      // Tolera a sobrecarga do Gemini (503) trocando para o modelo reserva,
      // como o caminho do radar (Fase 14, 2a).
    }, modelo, reserva, { overload: true });
  return async (prompt) => {
    if (!apiKey) throw new Error("GEMINI_API_KEY ausente");
    if (opts.reserva !== null) return umaVez(prompt);
    // sem modelo reserva (ensaio lado a lado, rodada 2 de 07/12): a sobrecarga
    // (503) ou a rede caída espera e tenta o MESMO modelo de novo, até 3 vezes
    for (let tentativa = 1; ; tentativa++) {
      try {
        return await umaVez(prompt);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (tentativa >= ESPERAS_DA_SOBRECARGA_MS.length + 1 || !sobrecargaOuRede(msg)) throw err;
        await new Promise((r) => setTimeout(r, ESPERAS_DA_SOBRECARGA_MS[tentativa - 1]));
      }
    }
  };
}

/** As esperas entre as tentativas do mesmo modelo, quando não há reserva. */
export const ESPERAS_DA_SOBRECARGA_MS = [20_000, 45_000];

/** O erro é sobrecarga do Gemini (503, alta demanda) ou rede caída? PURO. */
export function sobrecargaOuRede(msg: string): boolean {
  return /\b503\b|high demand|overloaded|fetch failed|ECONNRESET|ETIMEDOUT/i.test(msg);
}
