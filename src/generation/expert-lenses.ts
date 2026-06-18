// src/generation/expert-lenses.ts
//
// M-46 — CONSELHO DE ESPECIALISTAS.
//
// Lentes destiladas dos frameworks PÚBLICOS dos maiores nomes de copy,
// storytelling, marca e crescimento. Cada lente ADICIONA precisão ao que o
// M-44 deixa em aberto — NUNCA duplica (o M-44 diz "o hook passa no teste"; a
// lente de copy diz "o hook abre uma lacuna que só fecha 2+ slides à frente").
//
// Como entra no motor:
//   1. GERAÇÃO (build-prompt): um bloco <expert_council> enxuto — 1 diretriz
//      por lente — entra no system prompt.
//   2. CRÍTICA (quality-gate → notes → refino M-42): as checagens das lentes
//      relevantes ao formato enriquecem o `notes`, que vira a instrução de
//      reescrita. UMA única chamada (sem custo extra de N avaliadores).
//
// Kill-switch: env CONTENT_LENSES='off' desliga tudo (default 'on').

export type LensId = "copy" | "story" | "brand" | "growth";

interface Lens {
  id: LensId;
  /** Rótulo curto que vai pro prompt (cita os mestres pra ancorar o framework). */
  name: string;
  /** A diretriz ÚNICA e mais distintiva — entra no bloco ENXUTO de geração. */
  genDirective: string;
  /** Checagens "fraqueza → conserto" — entram na CRÍTICA (gate/refino). */
  critiqueChecks: string[];
}

const LENSES: Record<LensId, Lens> = {
  copy: {
    id: "copy",
    name: "Copy & Hooks (Ogilvy, Schwartz, Sugarman, Bencivenga)",
    genDirective:
      "Abra com uma LACUNA que só fecha 2+ slides à frente (cada slide puxa o próximo — slippery slide); entre pela DOR concreta do dia a dia ANTES de citar a ferramenta (estágio de consciência); e prove toda afirmação com um artefato visível — prompt copiável ou número medido (prova > promessa).",
    critiqueChecks: [
      "Hook entrega o desfecho já na 1ª linha (sem razão pra deslizar) → abra uma lacuna e mova a entrega pra depois do slide 2.",
      "Cita a ferramenta (IA/ChatGPT) antes de o leitor reconhecer o problema → comece pela dor concreta ('você reescreve o mesmo email 4x'), só depois nomeie a IA.",
      "Promessa genérica e repetida num tema saturado ('use IA pra produtividade') → troque por um MECANISMO nomeado (um método/formato de prompt) que diferencie.",
      "Afirma benefício sem prova ('economiza tempo') → embuta evidência no próprio post: prompt exato ou número antes/depois com unidade (40 min → 4 min).",
    ],
  },
  story: {
    id: "story",
    name: "Storytelling (Story Circle de Harmon, Kindra Hall, StoryBrand, Park Howell)",
    genDirective:
      "Não abra com a dica — abra com o ESTADO ANTIGO em 1ª pessoa (Normal → virada → novo normal) e ligue os blocos com 'mas/portanto', nunca só 'e'. Feche o círculo: o personagem volta mudado, com antes/depois concreto. O leitor é o herói; você é só o guia.",
    critiqueChecks: [
      "Abre direto na dica/tutorial, sem 'normal' nem quebra (é informação, não história) → reescreva o slide 1 como o estado antigo concreto em 1ª pessoa.",
      "Slides só somam ('e… e também…') sem tensão → insira um 'MAS' (conflito) e um 'PORTANTO' (virada); funda slides que só acrescentam.",
      "O autor é o herói ('olha como eu domino') → reposicione: o leitor é o herói, você é o guia; o ganho final é dele.",
      "Final vago ('mudou minha vida') → feche com antes/depois mensurável e o artefato concreto que produziu a mudança.",
    ],
  },
  brand: {
    id: "brand",
    name: "Marca & Voz (Byron Sharp, Ries & Trout, Sinek, Neumeier)",
    genDirective:
      "Passe no TESTE DO @ TAPADO: feche sempre com o MESMO bordão de marca e crave UM atributo só. Ancore numa situação de uso concreta, nomeie o INIMIGO da categoria (jargão tech, curso caro, medo da IA) e repita o termo-categoria fixo ('IA do dia a dia'). De vez em quando, deixe o PORQUÊ aparecer.",
    critiqueChecks: [
      "Post genérico (trocar o @ e ninguém notaria) → injete 1 ativo distintivo fixo (bordão/fecho de marca) e amarre ao inimigo nomeado.",
      "Posicionamento vago 'sobre IA' sem inimigo → nomeie o inimigo (jargão, curso caro, medo de IA) e contraste a sua fenda própria.",
      "Só entrega 'o quê', zero 'porquê' → plante a crença no hook ou no fecho (transforma tutorial descartável em manifesto prático).",
      "Vários atributos brigando ('rápido E barato E completo') → corte até sobrar UM atributo dominante que você quer possuir na mente.",
    ],
  },
  growth: {
    id: "growth",
    name: "Crescimento & Comunidade (Sean Ellis, Marshall Ganz, Sivers, Spinks)",
    genDirective:
      "Entregue o momento AHA DENTRO do post — um artefato copiável-e-rodável hoje (prompt entre aspas, pronto pra colar). Abra com a dor real em 1ª pessoa e feche com UMA micro-ação agora. Nomeie a TRIBO, mostre gente comum usando (não só o expert) e peça UMA só ação-estrela.",
    critiqueChecks: [
      "Explica IA mas não dá nada copiável pra usar hoje (informa, não capacita) → insira 1 prompt/passo exato entre aspas, pronto pra rodar sem sair do post.",
      "Abre genérico ('a IA mudou tudo') → reescreva em 1ª pessoa com a dor/escolha real (número + cena concreta).",
      "CTA pede 4 ações de uma vez → escolha UMA ação-estrela (salvar OU comentar OU compartilhar) coerente com o post e peça só ela, de forma copiável.",
      "Fala pra 'todo mundo' sem nomear tribo → dê nome ao grupo ('pra quem quer sexta de tarde livre') pra seguir virar um ato de identidade.",
    ],
  },
};

const ALL: LensId[] = ["copy", "story", "brand", "growth"];

/** Lentes ligadas? Kill-switch por env (default 'on'). */
export function lensesEnabled(): boolean {
  return (process.env.CONTENT_LENSES ?? "on").toLowerCase() !== "off";
}

/**
 * Seleciona as lentes mais relevantes ao formato/template.
 * Sem formato (ex.: na geração, em que a IA ainda vai escolher o formato) →
 * todas as 4 (são complementares e o bloco de geração é enxuto).
 */
export function selectLensesForPost(format?: string, template?: string): LensId[] {
  if (format === "image") return ["copy", "brand"];
  if (format === "video") return ["story", "growth", "brand"];
  if (format === "carousel") {
    // "fio"/thread = narrativa em 1ª pessoa → storytelling pesa mais.
    return template === "thread"
      ? ["story", "brand", "growth"]
      : ["copy", "brand", "growth"];
  }
  return ALL;
}

/**
 * Bloco ENXUTO pro prompt de GERAÇÃO: 1 diretriz por lente ativa.
 * Vazio quando desligado por env. Os chamadores SEMPRE passam o resultado de
 * `selectLensesForPost(...)` — não há default proposital (evita "no-args = todas"
 * silencioso que burlaria a seleção por formato).
 */
export function buildLensGenerationBlock(ids: LensId[]): string {
  if (!lensesEnabled() || ids.length === 0) return "";
  const items = ids
    .map((id) => `- ${LENSES[id].name}: ${LENSES[id].genDirective}`)
    .join("\n");
  return `<expert_council>
Aplique também o CONSELHO DE ESPECIALISTAS — frameworks consagrados de cada área. Cada um ADICIONA precisão às regras acima (não as substitui):
${items}
</expert_council>`;
}

/**
 * Bloco pra CRÍTICA (entra no quality-gate; o resultado vira o `notes` que
 * orienta a reescrita do refino M-42). Vazio quando desligado por env.
 */
export function buildLensCritiqueBlock(ids: LensId[]): string {
  if (!lensesEnabled() || ids.length === 0) return "";
  return ids
    .map((id) => {
      const l = LENSES[id];
      const checks = l.critiqueChecks.map((c) => `  - ${c}`).join("\n");
      return `${l.name}:\n${checks}`;
    })
    .join("\n");
}
