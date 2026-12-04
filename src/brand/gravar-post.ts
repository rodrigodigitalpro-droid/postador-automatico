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
 *
 * O store é injetado (Drizzle na task, arquivo no ensaio fora da produção).
 */
import type { PecaThreads } from "./produtor-threads.js";
import type { VagaDoDia } from "./vagas.js";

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
  /** status pelo autoPublishMode da conta: approved (auto) ou pending */
  status: "approved" | "pending";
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
    brand_line: "demo",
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
      linha: "demo",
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
    status: conta.autoPublishMode === "auto" ? "approved" : "pending",
  });
  await store.marcarVaga(vagaId, { status: "pronta", publicationId: pubId });
  if (peca.pauta) await store.marcarPautaUsada(peca.pauta.id);
  return { gravado: "publicacao", id: pubId };
}
