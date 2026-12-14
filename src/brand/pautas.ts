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

/** Um post do produtor que já ocupou a rede (para a trava de pauta). */
export interface UsoNaRede {
  pautaId: string | null;
  ferramenta: string | null;
  /** o instante da vaga (scheduled_for), ou a criação se não houver */
  quando: Date;
}

/**
 * A trava da grade v1.3 (P-0009/T-25, proposta §4): na REDE da vaga,
 *   - a mesma pauta não volta em `mesmaPautaDias` dias;
 *   - a mesma ferramenta vai no máximo `maxFerramenta` vezes em 7 dias;
 *   - e com pelo menos `intervaloMinH` horas entre 2 usos.
 * `historico` já vem SÓ da rede da vaga (escopo rede) ou da conta (escopo conta).
 */
export interface TravaDaVaga {
  historico: readonly UsoNaRede[];
  /** o instante da vaga */
  instante: Date;
  mesmaPautaDias: number;
  maxFerramenta: number;
  intervaloMinH: number;
}

const DIA_MS = 24 * 60 * 60 * 1000;
const chaveFerramenta = (f: string | null | undefined) => (f ?? "").trim().toLowerCase();

/** A pauta passa na trava da vaga? Devolve null (passa) ou o motivo. PURO. */
export function motivoDaTrava(p: Pauta, t: TravaDaVaga): string | null {
  const agora = t.instante.getTime();
  if (t.mesmaPautaDias > 0) {
    const lim = t.mesmaPautaDias * DIA_MS;
    if (t.historico.some((u) => u.pautaId === p.id && Math.abs(agora - u.quando.getTime()) < lim)) {
      return `${p.id} já foi a esta rede há menos de ${t.mesmaPautaDias} dias`;
    }
  }
  const f = chaveFerramenta(p.ferramenta);
  if (!f) return null;
  const usos = t.historico.filter((u) => chaveFerramenta(u.ferramenta) === f);
  // até `maxFerramenta` usos nos 7 dias que terminam na vaga
  const passados = usos.filter((u) => u.quando.getTime() <= agora && u.quando.getTime() > agora - 7 * DIA_MS).length;
  if (passados >= t.maxFerramenta) return `${p.ferramenta} já foi ${passados} vez(es) a esta rede em 7 dias`;
  if (t.intervaloMinH > 0) {
    const lim = t.intervaloMinH * 60 * 60 * 1000;
    if (usos.some((u) => Math.abs(agora - u.quando.getTime()) < lim)) {
      return `${p.ferramenta} foi a esta rede há menos de ${t.intervaloMinH} h`;
    }
  }
  return null;
}

export function escolherPauta(
  pautas: readonly Pauta[],
  filtro: {
    linha: string;
    formato: string;
    /** ferramentas usadas nos últimos 7 dias (minúsculas) — a trava de antes, sem `trava` */
    ferramentasRecentes?: readonly string[];
    excluir?: readonly string[];
    /** a trava da grade v1.3; com ela, `ferramentasRecentes` não vale */
    trava?: TravaDaVaga;
    /** a pauta que a agenda da semana pôs nesta vaga: vai primeiro, se passar em tudo */
    preferida?: string | null;
    /** as pautas que a agenda guarda para as PRÓXIMAS vagas da rede: só entram se não houver outra */
    reservadas?: readonly string[];
  }
): Pauta | null {
  const recentes = new Set((filtro.ferramentasRecentes ?? []).map((f) => f.toLowerCase()));
  const excluir = new Set(filtro.excluir ?? []);
  const t = filtro.trava;
  const candidatas = pautas.filter(
    (p) =>
      p.status === "ativa" &&
      p.linha === filtro.linha &&
      p.formatos.includes(filtro.formato) &&
      !excluir.has(p.id) &&
      (t ? motivoDaTrava(p, t) === null : !(p.ferramenta && recentes.has(p.ferramenta.toLowerCase())))
  );
  // a última vez NESTA rede (com a trava) conta antes do `usada_em` geral
  const ultimaNaRede = (p: Pauta): number => {
    if (!t) return -1;
    const usos = t.historico.filter((u) => u.pautaId === p.id).map((u) => u.quando.getTime());
    return usos.length ? Math.max(...usos) : -1;
  };
  // com a trava: entre as que nunca foram à rede, a ferramenta MENOS usada na rede vai antes
  // (espalha as ferramentas e deixa as de mais pautas para depois)
  const usosDaFerramenta = (p: Pauta): number =>
    t
      ? t.historico.filter(
          (u) =>
            chaveFerramenta(u.ferramenta) === chaveFerramenta(p.ferramenta) &&
            u.quando.getTime() > t.instante.getTime() - 7 * DIA_MS
        ).length
      : 0;
  if (filtro.preferida) {
    const p = candidatas.find((c) => c.id === filtro.preferida);
    if (p) return p;
  }
  const reservadas = new Set(filtro.reservadas ?? []);
  // a preferida caiu (trava ou captura): outra pauta da MESMA ferramenta vai antes (Playbook §3.0.4: BP-04 → BP-33)
  const ferrPreferida = filtro.preferida
    ? chaveFerramenta(pautas.find((p) => p.id === filtro.preferida)?.ferramenta)
    : "";
  candidatas.sort((a, b) => {
    const xa = reservadas.has(a.id) ? 1 : 0;
    const xb = reservadas.has(b.id) ? 1 : 0;
    if (xa !== xb) return xa - xb;
    if (ferrPreferida) {
      const sa = chaveFerramenta(a.ferramenta) === ferrPreferida ? 0 : 1;
      const sb = chaveFerramenta(b.ferramenta) === ferrPreferida ? 0 : 1;
      if (sa !== sb) return sa - sb;
    }
    const ra = ultimaNaRede(a);
    const rb = ultimaNaRede(b);
    if (ra !== rb) return ra - rb;
    const fa = usosDaFerramenta(a);
    const fb = usosDaFerramenta(b);
    if (fa !== fb) return fa - fb;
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
  // grade v1.3 (P-0009/T-25): as pautas BP-29 a BP-40 da P-0011
  gemini: ["support.google.com/gemini", "gemini.google"],
  higgsfield: ["higgsfield.ai"],
  claude: ["claude.com"],
  "google fotos": ["blog.google/products-and-platforms/products/photos", "blog.google/products/photos"],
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
 * Demo do Banco de Pautas v0.3 aprovadas pelo dono para o deploy 1 (06/12:
 * BP-01, BP-03 a BP-07 e BP-21; BP-02 e BP-08 ficam fora), com a fonte
 * oficial de cada uma, só da própria ferramenta. O número de cada pauta NÃO
 * vai aqui: o robô lê na página oficial no dia (Banco v0.3: "o robô confere
 * na página oficial no dia da captura"). `texto_threads` é a variante do
 * próprio Banco (só BP-01 e BP-21 têm), que serve de referência ao redator,
 * nunca de texto pronto. BP-03 a BP-07 entram também em `threads_texto`
 * (pedido do Revisor, aprovado pelo dono em 06/12), com o gancho do Banco.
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

/**
 * P-0009/T-04, etapa 2 (§8.18.8): as pautas do carrossel Demo de UMA
 * ferramenta. A §8.18.8 pedia BP-02, BP-04 e BP-07; o dono tirou o BP-02 em
 * 06/12 (a ajuda da Runway dá 403 e o texto saía igual ao BP-06). No lugar
 * dele entra o BP-05 (ElevenLabs), que no Banco v0.3 é Reel e Short: a página
 * de preços abriu nos 2 ensaios da etapa 1, tem vários itens do grátis para
 * render 3 a 4 slides L3 (créditos, uso comercial, o primeiro plano pago) e o
 * limite ("sem uso comercial") é a notícia útil da pauta. O BP-05 ganha o
 * formato `carrossel` aqui; na carga do deploy 2, a linha `brand_pautas` do
 * BP-05 passa a ter `carrossel` nos formatos.
 *
 * Volta 2 do Revisor: a página do BP-07 (ajuda do app Gemini) tem uma linha
 * só do Nano Banana Pro e não rende os L3 da ferramenta; o robô troca de
 * pauta. A reserva é o BP-06 (Runway): a página de preços abre, tem o plano
 * grátis e os pagos em cartões separados, e a Runway não depende da ajuda que
 * dá 403 (essa é a 2ª fonte). No ensaio de 06/12 (volta 2), a página de preços
 * da Runway no celular ficou coberta por uma camada (aviso), e o robô recusou
 * o recorte: por isso entra também o BP-03 (Submagic), cuja página de preços
 * abre no celular. PURO.
 *
 * Arquiteto, 07/12: o BP-06 fica FORA da etapa 2 e da carga do deploy 2 até o
 * recorte da página de preços da Runway no celular passar sem a camada (aviso).
 * O BP-03 entra em carrossel (ajuste de pauta dentro do Playbook).
 */
export const PAUTAS_CARROSSEL_ETAPA_2: Pauta[] = PAUTAS_ETAPA_1.filter((p) => ["BP-03", "BP-04", "BP-05", "BP-07"].includes(p.id)).map(
  (p) => (p.formatos.includes("carrossel") ? { ...p } : { ...p, formatos: [...p.formatos, "carrossel"] })
);
