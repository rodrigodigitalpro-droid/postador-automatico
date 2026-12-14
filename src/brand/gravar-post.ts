/**
 * gravar-post — P-0009/T-02 (Playbook §8.18.6, Gravação; §8.18.5): o que o
 * produtor faz com a peça pronta.
 *
 *   - ensaio ⇒ 1 linha em `ensaio_produtor`; NUNCA em publications nem em
 *     produtor_vagas (o ensaio não ocupa a vaga nem gasta a pauta);
 *   - publica ⇒ reserva a vaga (único em conta + rede + data + vaga; a 2ª
 *     chamada da mesma vaga não cria nada), grava a publicação com
 *     `origem = 'produtor'` e as marcas, e a vaga passa a `pronta`;
 *     bloqueado ⇒ a vaga fica `falhou` com o motivo.
 *   - PORTÃO DO REVISOR (decisão do dono de 06/12/2026): a publicação nasce
 *     com `status = 'pending'` e `revisao = 'aguardando'`, qualquer que seja
 *     o autoPublishMode da conta; só o Revisor libera (src/brand/revisao.ts).
 *
 * O store é injetado (Drizzle na task, arquivo no ensaio fora da produção).
 */
import type { PecaThreads } from "./produtor-threads.js";
import type { PecaCarrossel } from "./produtor-carrossel.js";
import type { VagaDoDia } from "./vagas.js";
import { GRAVACAO_EM_ESPERA } from "./revisao.js";

export interface LinhaEnsaio {
  socialAccountId: string;
  etapa: number;
  rede: string;
  formato: string;
  linha: string;
  molde: string | null;
  pautaId: string | null;
  vagaData: string | null;
  texto: string | null;
  legenda: string | null;
  mediaCaminhos: string[];
  marcas: Record<string, unknown>;
  conferencia: Record<string, unknown>;
  bloqueado: boolean;
  motivo: string | null;
  geminiChamadas: number;
  duracaoMs: number;
}

export interface PublicacaoProdutor {
  socialAccountId: string;
  userId: string;
  caption: string;
  scheduledFor: Date;
  marcas: Record<string, unknown>;
  conferencia: Record<string, unknown>;
  capturas: unknown[];
  pautaId: string | null;
  sourceUrl: string | null;
  seedUrl: string | null;
  ferramenta: string | null;
  /** portão do Revisor: sempre 'pending', com revisao = 'aguardando' */
  status: "pending";
  revisao: "aguardando";
  /** text (Threads) ou carousel (Instagram) */
  format?: "text" | "carousel";
  targetPlatforms?: string[];
  /** carrossel: as URLs dos slides (JPEG no R2), na ordem */
  mediaUrls?: string[];
  /** carrossel: o texto de cada slide (para o painel e o Revisor) */
  slides?: string[];
  marcasImagem?: Record<string, unknown> | null;
  /** RB55t: a ferramenta gera saída fotorrealista */
  aiLabelRequired?: boolean;
  qualityNotes?: string;
}

export interface ProdutorStore {
  gravarEnsaio(l: LinhaEnsaio): Promise<void>;
  /** reserva a vaga; false = já existe (outra execução pegou) */
  reservarVaga(v: { socialAccountId: string; rede: string; dataBrt: string; vaga: string }): Promise<string | null>;
  gravarPublicacao(p: PublicacaoProdutor): Promise<string>;
  marcarVaga(id: string, campos: { status: "pronta" | "falhou" | "montando"; publicationId?: string | null; motivo?: string | null }): Promise<void>;
  marcarPautaUsada(pautaId: string): Promise<void>;
}

/** As marcas do post (§8.11) a partir da peça. PURO. */
export function marcasDaPeca(peca: PecaThreads): Record<string, unknown> {
  return {
    // T-21: a linha vem da pauta (demo ou por_tras_robo); sem pauta, demo.
    brand_line: peca.pauta?.linha ?? "demo",
    molde_texto: peca.pauta?.molde ?? null,
    seed_type: peca.pauta?.sementeTipo ?? null,
    seed_url: peca.pauta?.sementeUrl ?? null,
    source_url: peca.urlFonte,
    ferramenta: peca.pauta?.ferramenta ?? null,
    fase_video: "sem_avatar",
    has_ai_avatar: false,
    commercial: "nenhum",
    origem: "produtor",
  };
}

export async function gravarPecaThreads(input: {
  peca: PecaThreads;
  modo: "ensaio" | "publica";
  store: ProdutorStore;
  conta: { socialAccountId: string; userId: string; autoPublishMode: string | null };
  vaga: VagaDoDia;
  dataBrt: string;
  scheduledFor: Date;
  duracaoMs: number;
}): Promise<{ gravado: "ensaio" | "publicacao" | "vaga_tomada" | "falhou"; id: string | null }> {
  const { peca, store, conta } = input;
  const conferencia = {
    ...(peca.conferencia ?? { bloqueia: [], remonta: [], marca: [] }),
    resposta_propria: peca.resposta,
    tentativas: peca.tentativas,
  };
  const marcas = marcasDaPeca(peca);

  if (input.modo === "ensaio") {
    await store.gravarEnsaio({
      socialAccountId: conta.socialAccountId,
      etapa: 1,
      rede: "threads",
      formato: "threads_texto",
      linha: input.vaga.linha,
      molde: peca.pauta?.molde ?? null,
      pautaId: peca.pauta?.id ?? null,
      vagaData: input.dataBrt,
      texto: peca.corpo,
      legenda: peca.principal,
      mediaCaminhos: peca.captura?.arquivo ? [peca.captura.arquivo] : [],
      marcas: { ...marcas, captura: peca.captura },
      conferencia,
      bloqueado: peca.bloqueado,
      motivo: peca.motivo,
      geminiChamadas: peca.geminiChamadas,
      duracaoMs: input.duracaoMs,
    });
    return { gravado: "ensaio", id: null };
  }

  const vagaId = await store.reservarVaga({
    socialAccountId: conta.socialAccountId,
    rede: input.vaga.rede,
    dataBrt: input.dataBrt,
    vaga: input.vaga.vaga,
  });
  if (!vagaId) return { gravado: "vaga_tomada", id: null };
  if (peca.bloqueado || !peca.principal) {
    await store.marcarVaga(vagaId, { status: "falhou", motivo: peca.motivo ?? "bloqueado pela conferência" });
    return { gravado: "falhou", id: vagaId };
  }
  const pubId = await store.gravarPublicacao({
    socialAccountId: conta.socialAccountId,
    userId: conta.userId,
    caption: peca.principal,
    scheduledFor: input.scheduledFor,
    marcas,
    conferencia,
    capturas: peca.captura ? [{ url: peca.captura.url, url_final: peca.captura.urlFinal, captura_em: peca.captura.capturaEm, r2_key: peca.captura.arquivo, recorte: null }] : [],
    pautaId: peca.pauta?.id ?? null,
    sourceUrl: peca.urlFonte,
    seedUrl: peca.pauta?.sementeUrl ?? null,
    ferramenta: peca.pauta?.ferramenta ?? null,
    ...GRAVACAO_EM_ESPERA,
    format: "text",
    targetPlatforms: ["threads"],
    qualityNotes: "[produtor] Threads Demo (P-0009, etapa 1) · aguardando o Revisor",
  });
  await store.marcarVaga(vagaId, { status: "pronta", publicationId: pubId });
  if (peca.pauta) await store.marcarPautaUsada(peca.pauta.id);
  return { gravado: "publicacao", id: pubId };
}

/** O texto de cada slide do carrossel, para o painel e o Revisor. PURO. */
export function textosDosSlides(peca: PecaCarrossel): string[] {
  return peca.slides.map((sl) => {
    if (sl.layout === "capa") return `capa: ${sl.gancho.join(" / ")} [recorte: "${sl.recorte.trecho}"]`;
    if (sl.layout === "L3") return `L3: ${sl.titulo} [recorte: "${sl.recorte.trecho}"]`;
    if (sl.layout === "L6") return `L6: ${sl.titulo} · ${sl.texto} · CTA: ${sl.cta}`;
    return `L1: ${sl.titulo} · ${sl.texto}`;
  });
}

/** As capturas do carrossel (§8.11): a página lida e cada recorte. PURO. */
export function capturasDoCarrossel(peca: PecaCarrossel): unknown[] {
  const out: unknown[] = [];
  if (peca.captura) out.push({ url: peca.captura.url, url_final: peca.captura.urlFinal, captura_em: peca.captura.capturaEm, r2_key: peca.captura.arquivo, recorte: null });
  for (const sl of peca.slides) {
    if (sl.layout !== "capa" && sl.layout !== "L3") continue;
    const r = sl.recorte;
    out.push({ url: r.url, url_final: r.urlFinal, captura_em: r.capturaEm, r2_key: r.arquivo, recorte: { trecho: r.trecho, caixas: r.caixas, plano: r.contexto?.plano ?? null } });
  }
  return out;
}

/**
 * P-0009/T-04, etapa 2: grava o carrossel Demo. Ensaio ⇒ `ensaio_produtor`
 * (etapa 2, Instagram). Publica ⇒ a vaga (reservada pelo gancho ou criada
 * aqui) e a publicação `carousel`, só para o Instagram, em espera do Revisor.
 */
export async function gravarPecaCarrossel(input: {
  peca: PecaCarrossel;
  modo: "ensaio" | "publica";
  store: ProdutorStore;
  conta: { socialAccountId: string; userId: string };
  vaga: VagaDoDia;
  dataBrt: string;
  scheduledFor: Date;
  duracaoMs: number;
  aiLabelRequired: boolean;
}): Promise<{ gravado: "ensaio" | "publicacao" | "vaga_tomada" | "falhou"; id: string | null }> {
  const { peca, store, conta } = input;
  const conferencia = {
    texto: peca.conferenciaTexto,
    imagem: peca.conferenciaImagem,
    tentativas: peca.tentativas,
    trocas: peca.trocas,
    marcado: peca.marcado,
  };
  const marcas = {
    brand_line: "demo",
    molde: "capa com prova",
    seed_type: peca.pauta?.sementeTipo ?? null,
    seed_url: peca.pauta?.sementeUrl ?? null,
    source_url: peca.urlFonte,
    ferramenta: peca.pauta?.ferramenta ?? null,
    fase_video: "sem_avatar",
    has_ai_avatar: false,
    commercial: "nenhum",
    origem: "produtor",
    ai_label_required: input.aiLabelRequired,
  };
  const marcasImagem = { relatorio: peca.relatorios, n_slides: peca.slides.length, sem_captura: peca.semCaptura, cta_tipo: "segue" };
  const midias = peca.relatorios.map((r) => r.arquivo).filter((a): a is string => !!a);

  if (input.modo === "ensaio") {
    await store.gravarEnsaio({
      socialAccountId: conta.socialAccountId,
      etapa: 2,
      rede: "instagram",
      formato: "carrossel",
      linha: "demo",
      molde: "capa com prova",
      pautaId: peca.pauta?.id ?? null,
      vagaData: input.dataBrt,
      texto: JSON.stringify(peca.redacao),
      legenda: peca.legenda,
      mediaCaminhos: midias,
      marcas: { ...marcas, captura: peca.captura, marcas_imagem: marcasImagem, slides: textosDosSlides(peca) },
      conferencia,
      bloqueado: peca.bloqueado,
      motivo: peca.motivo,
      geminiChamadas: peca.geminiChamadas,
      duracaoMs: input.duracaoMs,
    });
    return { gravado: "ensaio", id: null };
  }

  const vagaId = await store.reservarVaga({
    socialAccountId: conta.socialAccountId,
    rede: input.vaga.rede,
    dataBrt: input.dataBrt,
    vaga: input.vaga.vaga,
  });
  if (!vagaId) return { gravado: "vaga_tomada", id: null };
  if (peca.bloqueado || !peca.legenda || midias.length === 0) {
    await store.marcarVaga(vagaId, { status: "falhou", motivo: peca.motivo ?? "bloqueado pela conferência" });
    return { gravado: "falhou", id: vagaId };
  }
  const pubId = await store.gravarPublicacao({
    socialAccountId: conta.socialAccountId,
    userId: conta.userId,
    caption: peca.legenda,
    scheduledFor: input.scheduledFor,
    marcas,
    conferencia,
    capturas: capturasDoCarrossel(peca),
    pautaId: peca.pauta?.id ?? null,
    sourceUrl: peca.urlFonte,
    seedUrl: peca.pauta?.sementeUrl ?? null,
    ferramenta: peca.pauta?.ferramenta ?? null,
    ...GRAVACAO_EM_ESPERA,
    format: "carousel",
    targetPlatforms: ["instagram"],
    mediaUrls: midias,
    slides: textosDosSlides(peca),
    marcasImagem,
    aiLabelRequired: input.aiLabelRequired,
    qualityNotes: `[produtor] carrossel Demo (P-0009, etapa 2) · aguardando o Revisor${peca.marcado ? " · marcado [HIPÓTESE]" : ""}`,
  });
  await store.marcarVaga(vagaId, { status: "pronta", publicationId: pubId });
  if (peca.pauta) await store.marcarPautaUsada(peca.pauta.id);
  return { gravado: "publicacao", id: pubId };
}
