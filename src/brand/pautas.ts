/**
 * pautas — P-0009/T-02 (Playbook §8.18.6, RB01, RB09, RB11): a escolha da
 * pauta no Banco de Pautas legível pelo robô (`brand_pautas`). PURO; quem lê o
 * banco é a task.
 *
 * Regra: pauta ativa da linha e do formato, a menos usada (nunca usada
 * primeiro, depois a usada há mais tempo), sem repetir a ferramenta dos
 * últimos 7 dias [PROPOSTA técnica da §8.18.6]. Pausada ou `aguarda_grade_b`
 * nunca entra. `excluir` tira as pautas já tentadas nesta vaga (troca de pauta).
 */
export interface Pauta {
  id: string;
  linha: string;
  formatos: string[];
  molde: string | null;
  gancho: string | null;
  sementeTipo: string | null;
  sementeUrl: string | null;
  fontes: string[];
  ferramenta: string | null;
  textoThreads: string | null;
  fecho: string | null;
  status: string;
  usadaEm: Date | null;
}

export function escolherPauta(
  pautas: readonly Pauta[],
  filtro: {
    linha: string;
    formato: string;
    /** ferramentas usadas nos últimos 7 dias (minúsculas) */
    ferramentasRecentes?: readonly string[];
    excluir?: readonly string[];
  }
): Pauta | null {
  const recentes = new Set((filtro.ferramentasRecentes ?? []).map((f) => f.toLowerCase()));
  const excluir = new Set(filtro.excluir ?? []);
  const candidatas = pautas.filter(
    (p) =>
      p.status === "ativa" &&
      p.linha === filtro.linha &&
      p.formatos.includes(filtro.formato) &&
      !excluir.has(p.id) &&
      !(p.ferramenta && recentes.has(p.ferramenta.toLowerCase()))
  );
  candidatas.sort((a, b) => {
    const ta = a.usadaEm ? a.usadaEm.getTime() : -1;
    const tb = b.usadaEm ? b.usadaEm.getTime() : -1;
    if (ta !== tb) return ta - tb;
    return a.id.localeCompare(b.id);
  });
  return candidatas[0] ?? null;
}

/**
 * A carga inicial de `brand_pautas` para a etapa 1 (Threads, linha Demo):
 * as variantes de Threads do Banco de Pautas v0.3 (BP-01, BP-02, BP-21), com
 * a fonte oficial de cada uma. O número de cada pauta NÃO vai aqui: o robô
 * lê na página oficial no dia (Banco v0.3: "o robô confere na página oficial
 * no dia da captura"). `texto_threads` é a variante do próprio Banco, que
 * serve de referência ao redator, nunca de texto pronto.
 */
export const PAUTAS_ETAPA_1: Pauta[] = [
  {
    id: "BP-01",
    linha: "demo",
    formatos: ["threads_texto", "reel_short"],
    molde: "G-Resultado",
    gancho: "50 créditos de vídeo grátis por dia: o que o Google mostra",
    sementeTipo: "lancamento",
    sementeUrl: "https://support.google.com/flow/answer/16526234",
    fontes: ["https://support.google.com/flow/answer/16526234"],
    ferramenta: "Google Flow",
    textoThreads:
      "O Google dá 50 créditos grátis por dia no Flow, segundo a página de ajuda. Você já usou os seus hoje?",
    fecho: "dá para gerar o B-roll do dia sem pagar nada, dentro dos créditos grátis.",
    status: "ativa",
    usadaEm: null,
  },
  {
    id: "BP-02",
    linha: "demo",
    formatos: ["threads_texto", "carrossel"],
    molde: "G-Limite",
    gancho: "Plano grátis tem limite",
    sementeTipo: "lancamento",
    sementeUrl: "https://help.runwayml.com/hc/en-us/articles/50404627334547-Free-plan-details",
    fontes: [
      "https://help.runwayml.com/hc/en-us/articles/50404627334547-Free-plan-details",
      "https://support.google.com/flow/answer/16526234",
    ],
    ferramenta: "Runway",
    textoThreads:
      "Plano grátis tem limite. O do Flow é 50 créditos por dia; o da Runway, 125 uma vez só. Qual limite já te travou?",
    fecho: "dá para fazer o primeiro vídeo sem gastar, sabendo onde cada plano grátis para.",
    status: "ativa",
    usadaEm: null,
  },
  {
    id: "BP-21",
    linha: "demo",
    formatos: ["threads_texto"],
    molde: "G-Pergunta",
    gancho: "Qual ferramenta você largou no plano grátis?",
    sementeTipo: "lancamento",
    sementeUrl: "https://support.google.com/flow/answer/16526234",
    fontes: ["https://support.google.com/flow/answer/16526234"],
    ferramenta: "Google Flow",
    textoThreads:
      "Todo plano grátis tem um limite. O do Flow é 50 créditos por dia. Qual ferramenta de IA você largou quando o grátis acabou?",
    fecho: "saber o limite antes evita perder o vídeo no meio.",
    status: "ativa",
    usadaEm: null,
  },
];
