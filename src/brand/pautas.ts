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
 * Volta 1 do Revisor, item 5: a troca de fonte só acontece DENTRO da mesma
 * ferramenta. Cada ferramenta tem os começos de URL (host + caminho) que são
 * dela; uma fonte da pauta que não começa por um deles nunca é lida no lugar
 * da outra (ex.: a Runway com 403 não cai na ajuda do Flow). Ferramenta fora
 * do mapa: só a 1ª fonte da pauta vale.
 */
export const FONTES_DA_FERRAMENTA: Record<string, readonly string[]> = {
  "google flow": ["support.google.com/flow", "labs.google/fx"],
  runway: ["runway.com", "help.runwayml.com"],
  elevenlabs: ["elevenlabs.io"],
  opusclip: ["opus.pro", "help.opus.pro"],
  submagic: ["submagic.co"],
  "nano banana pro": ["support.google.com/gemini", "gemini.google"],
  edits: ["about.fb.com", "creators.instagram.com"],
};

function semEsquema(url: string): string {
  return url.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "");
}

/** A URL é da ferramenta da pauta? PURO. */
export function fonteDaFerramenta(url: string, ferramenta: string | null): boolean {
  const prefixos = ferramenta ? FONTES_DA_FERRAMENTA[ferramenta.trim().toLowerCase()] : undefined;
  if (!prefixos) return false;
  const u = semEsquema(url);
  return prefixos.some((p) => u === p || u.startsWith(`${p}/`) || u.startsWith(`${p}?`));
}

/**
 * As fontes que o robô pode ler para a pauta, na ordem: as da ferramenta da
 * pauta. Ferramenta fora do mapa (ou nenhuma fonte dela): só a 1ª fonte. PURO.
 */
export function fontesDaPauta(pauta: Pauta): string[] {
  const todas = [...new Set([...pauta.fontes, ...(pauta.sementeUrl ? [pauta.sementeUrl] : [])])];
  const daFerramenta = todas.filter((u) => fonteDaFerramenta(u, pauta.ferramenta));
  if (daFerramenta.length > 0) return daFerramenta;
  return todas.slice(0, 1);
}

/**
 * Decisão 6 da §9.1 do Playbook: o dono usa o Google Flow ("Eu, no Flow",
 * 04/12/2026). Só no Flow a frase de honestidade é "O que a página oficial
 * mostra." (sem "não testei à mão", que seria falso). PURO.
 */
export function ehFerramentaDoDono(ferramenta: string | null): boolean {
  return (ferramenta ?? "").trim().toLowerCase() === "google flow";
}

/**
 * A carga de `brand_pautas` para a etapa 1 (Threads, linha Demo): as pautas
 * Demo do Banco de Pautas v0.3 (BP-01 a BP-08 e BP-21), com a fonte oficial
 * de cada uma, só da própria ferramenta (item 5 da volta 1). O número de cada
 * pauta NÃO vai aqui: o robô lê na página oficial no dia (Banco v0.3: "o robô
 * confere na página oficial no dia da captura"). `texto_threads` é a variante
 * do próprio Banco (só BP-01, BP-02 e BP-21 têm), que serve de referência ao
 * redator, nunca de texto pronto. BP-03 a BP-08 entram em `threads_texto`
 * pelo pedido do Revisor (volta 1, item 6), com o gancho do Banco.
 */
export const PAUTAS_ETAPA_1: Pauta[] = [
  {
    id: "BP-01",
    linha: "demo",
    formatos: ["threads_texto", "reel_short"],
    molde: "G-Resultado",
    gancho: "50 créditos de vídeo grátis por dia: o que a página do Google mostra",
    sementeTipo: "lancamento",
    sementeUrl: "https://support.google.com/flow/answer/16526234",
    fontes: ["https://support.google.com/flow/answer/16526234"],
    ferramenta: "Google Flow",
    textoThreads:
      "O Google dá 50 créditos grátis por dia no Flow, segundo a página de ajuda. Você já usou os seus hoje?",
    fecho: "dá para gerar o B-roll do dia sem pagar nada, dentro dos 50 créditos.",
    status: "ativa",
    usadaEm: null,
  },
  {
    id: "BP-02",
    linha: "demo",
    formatos: ["threads_texto", "carrossel"],
    molde: "G-Limite",
    gancho: "Uso grátis tem limite",
    sementeTipo: "lancamento",
    sementeUrl: "https://help.runwayml.com/hc/en-us/articles/50404627334547-Free-plan-details",
    fontes: [
      "https://help.runwayml.com/hc/en-us/articles/50404627334547-Free-plan-details",
      "https://runway.com/pricing",
    ],
    ferramenta: "Runway",
    textoThreads:
      "Uso grátis tem limite. No Flow, 50 créditos por dia, com ou sem assinatura; na Runway, 125 uma vez só. Qual limite já te travou?",
    fecho: "dá para fazer o primeiro vídeo sem gastar, sabendo onde cada plano grátis para.",
    status: "ativa",
    usadaEm: null,
  },
  {
    id: "BP-03",
    linha: "demo",
    formatos: ["reel_short", "threads_texto"],
    molde: "G-Pergunta",
    gancho: "O Submagic legenda o vídeo sozinho?",
    sementeTipo: "lancamento",
    sementeUrl: "https://www.submagic.co/pricing",
    fontes: ["https://www.submagic.co/pricing"],
    ferramenta: "Submagic",
    textoThreads: null,
    fecho: "legenda queimada no vídeo sem editar palavra por palavra. O limite é o número de créditos do plano.",
    status: "ativa",
    usadaEm: null,
  },
  {
    id: "BP-04",
    linha: "demo",
    formatos: ["carrossel", "threads_texto"],
    molde: "G-Limite",
    gancho: "OpusClip: 1 vídeo longo vira cortes. O limite do grátis",
    sementeTipo: "lancamento",
    sementeUrl: "https://www.opus.pro/pricing",
    fontes: ["https://www.opus.pro/pricing", "https://help.opus.pro/agent-opus/article/ao-faq-credits-faq"],
    ferramenta: "OpusClip",
    textoThreads: null,
    fecho: "1 vídeo longo vira vários curtos. No grátis, conte com a marca d'água.",
    status: "ativa",
    usadaEm: null,
  },
  {
    id: "BP-05",
    linha: "demo",
    formatos: ["reel_short", "threads_texto"],
    molde: "G-Limite",
    gancho: "ElevenLabs: 10 mil créditos grátis. Mas sem uso comercial",
    sementeTipo: "lancamento",
    sementeUrl: "https://elevenlabs.io/pricing",
    fontes: ["https://elevenlabs.io/pricing"],
    ferramenta: "ElevenLabs",
    textoThreads: null,
    fecho: "para testar voz, o grátis serve. Para post que ganha dinheiro, precisa de plano pago.",
    status: "ativa",
    usadaEm: null,
  },
  {
    id: "BP-06",
    linha: "demo",
    formatos: ["reel_short", "threads_texto"],
    molde: "G-Limite",
    gancho: "Runway: 125 créditos grátis, uma vez só",
    sementeTipo: "lancamento",
    sementeUrl: "https://runway.com/pricing",
    fontes: ["https://runway.com/pricing", "https://help.runwayml.com/hc/en-us/articles/50404627334547-Free-plan-details"],
    ferramenta: "Runway",
    textoThreads: null,
    fecho: "dá para testar poucas cenas. Escolha o teste antes de gastar os 125.",
    status: "ativa",
    usadaEm: null,
  },
  {
    id: "BP-07",
    linha: "demo",
    formatos: ["carrossel", "threads_texto"],
    molde: "G-Pergunta",
    gancho: "Nano Banana Pro: quantas imagens grátis por dia?",
    sementeTipo: "lancamento",
    sementeUrl: "https://support.google.com/gemini/answer/16275805",
    fontes: ["https://support.google.com/gemini/answer/16275805"],
    ferramenta: "Nano Banana Pro",
    textoThreads: null,
    fecho: "dá para fazer a capa do dia no grátis, mas o limite muda. Confira antes de planejar a semana.",
    status: "ativa",
    usadaEm: null,
  },
  {
    id: "BP-08",
    linha: "demo",
    formatos: ["reel_short", "threads_texto"],
    molde: "G-Resultado",
    gancho: "Edits: o editor grátis da Meta para Reels",
    sementeTipo: "lancamento",
    sementeUrl: "https://about.fb.com/news/2025/04/introducing-edits/",
    fontes: [
      "https://about.fb.com/news/2025/04/introducing-edits/",
      "https://creators.instagram.com/blog/edits-one-year-anniversary",
    ],
    ferramenta: "Edits",
    textoThreads: null,
    // o "sem marca d'água" do Banco é [A VALIDAR] (veio de terceiros): fica fora da referência
    fecho: "editar no celular, de graça, segundo a página.",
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
      "Todo uso grátis de IA tem um limite. No Flow, são 50 créditos por dia, com ou sem assinatura. Qual ferramenta de IA você largou quando o grátis acabou?",
    fecho: "saber o limite antes evita perder o vídeo no meio.",
    status: "ativa",
    usadaEm: null,
  },
];
