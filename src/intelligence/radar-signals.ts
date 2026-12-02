// src/intelligence/radar-signals.ts
//
// Fase 14 (item 1c) — SINAIS DO CANDIDATO DO RADAR: o acesso à tabela de apoio
// viral_candidate_signals.
//
// CONTEXTO: a leitura do X já mede o que separa "viral agora" de "grande, mas
// velho" (radar-prescore.ts): a data real do post, a velocidade, a razão
// contra a mediana do autor, a pré-nota. Só que isso viajava no candidato EM
// MEMÓRIA e morria no fim da varredura — viral_candidates guarda as views da
// 1ª leitura e a hora da descoberta, mais nada. Quem escolhe o vídeo horas
// depois (o piloto automático) não tinha com o que ordenar, e a montagem não
// tinha onde anotar que a legenda falhou. Esta tabela guarda, por candidato:
// os sinais da leitura, a conta LIDA em que o post apareceu, a classe e a nota
// do juiz, a conferência visual do clipe e as falhas de legenda.
//
// POR QUE TABELA À PARTE: viral_candidates não pode ganhar coluna — há leitura
// sem lista de colunas e o Drizzle lista todas as colunas em todo INSERT;
// coluna nova quebra tudo se o deploy chegar antes da migration. Aqui a regra
// é a oposta: TODA leitura e TODA gravação da tabela passam por este módulo,
// em try/catch. Sem a tabela (migration 0024 não aplicada) ou com o banco de
// dados fora do ar nada lança: a gravação não acontece, a leitura devolve
// vazio, sai UM aviso no log por processo e quem chamou segue pelo caminho
// antigo.
//
// ESCOPO: o módulo não sabe de quem é o candidato — quem chama é que roda para
// a conta do dono do radar. Hoje são seis: a varredura
// (trigger/discover-viral-clips.ts grava os sinais, a conta lida e — desde o
// item 1d — a classe e a nota do juiz de cada candidato que insere, aprovado
// ou reprovado), o leitor do X (contas quentes do rodízio), a ponte
// Agent-Reach (trigger/ingest-external-candidates.ts, só quando a conta é a
// do dono), o piloto automático (item 1e: lê os sinais só na fila do dono),
// o link colado no painel (trigger/enrich-radar-candidate.ts, revisão do 1e:
// apaga o veredito da descoberta quando o juiz do painel aprova o link do
// dono) e a montagem do tweet-reel (trigger/assemble-tweet-reel.ts, revisão
// do 1f: conta a falha de legenda do candidato do dono; item 1g: grava os
// números da releitura do post; integração das Etapas 1 e 2: grava o que a
// conferência visual do 2c viu, em clip_check / clip_class). Task que
// atende cliente só pode usar o módulo DENTRO de um `if (isOwnerAccount(…))`
// ou `if (xTrendsOnlyFor(…))`, e quem o importa é lista fechada (contrato
// estático em __tests__/radar-signals.test.ts). Kill-switch: com
// RADAR_SIGNALS=off nada é lido nem gravado, e tudo se comporta como antes
// desta tabela.
//
// O banco de dados entra com import LAZY (mesmo padrão de media-usage.ts e
// x-watchlist.ts): o módulo segue testável sem DATABASE_URL.
import { eq, inArray, sql, type SQL } from "drizzle-orm";
import { envFlag } from "../config/env.js";
import type { RadarCandidate } from "./viral-radar.js";
import type {
  NewViralCandidateSignals,
  ViralCandidateSignals,
} from "../db/schema.js";

/** Linha de viral_candidate_signals, como o motor a lê. */
export type RadarSignals = ViralCandidateSignals;

/** A flag RADAR_SIGNALS está ligada? Default ON; off = não lê nem grava a tabela. */
export function radarSignalsEnabled(): boolean {
  return envFlag("RADAR_SIGNALS", true);
}

/** Uma leitura dos números do post. */
export interface RadarSignalsSample {
  views: number | null | undefined;
  likes: number | null | undefined;
  /** Quando os números foram lidos. */
  at: Date;
}

/**
 * O que gravar de um candidato. Tudo opcional, e a gravação é PARCIAL: campo
 * ausente, null ou inválido não é gravado nem apaga o que já existe. Cada
 * etapa (descoberta, juiz, montagem, conferência visual) manda só o que sabe.
 */
export interface RadarSignalsInput {
  /**
   * Conta LIDA da watchlist em cuja página o post apareceu (handle sem @).
   * Vale a da DESCOBERTA: uma gravação posterior não a troca.
   */
  sourceHandle?: string | null;
  /** Quando o autor postou. */
  postedAt?: Date | null;
  /** Duração do vídeo, em segundos. */
  durationS?: number | null;
  /** Seguidores do autor do post. */
  authorFollowers?: number | null;
  /**
   * Leitura dos números do post. A PRIMEIRA fica em views_first / likes_first /
   * sampled_first_at e não muda mais; toda leitura (a primeira inclusive)
   * atualiza views_last / likes_last / sampled_last_at.
   */
  sample?: RadarSignalsSample | null;
  /** Views por hora de vida. */
  vph?: number | null;
  /** Razão contra a mediana do próprio autor. */
  authorRatio?: number | null;
  /** Pré-nota da varredura. */
  preScore?: number | null;
  /** Classe que o juiz deu ao conteúdo. */
  judgeClass?: string | null;
  /** Nota do juiz, de 0 a 10 (o que passar do limite fica no limite). */
  judgeScore?: number | null;
  /** Resposta da conferência visual: texto, ou objeto (gravado como JSON). */
  clipCheck?: unknown;
  /** Classe que a conferência visual deu ao clipe. */
  clipClass?: string | null;
}

// ============================================================
// LIMPEZA DA ENTRADA
// Um valor fora do que a coluna guarda derrubaria a gravação INTEIRA no banco
// de dados (e com ela todos os outros sinais do candidato). Por isso o que não
// serve fica de fora aqui, campo a campo.
// ============================================================

/** Maior valor de uma coluna integer do Postgres. */
const INT4_MAX = 2_147_483_647;

/** Maior valor de uma coluna real (float de 4 bytes) do Postgres. */
const REAL_MAX = 3.4e38;

/** Tetos de texto — guarda contra payload absurdo, não regra de negócio. */
const HANDLE_MAX_CHARS = 100;
const CLASSE_MAX_CHARS = 80;
const CLIP_CHECK_MAX_CHARS = 4_000;

/** Ids por consulta em loadSignals (a lista vai como parâmetros do IN). */
const LOAD_BATCH_SIZE = 500;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** O id tem forma de uuid? Um id torto derrubaria a consulta inteira no banco de dados. */
function ehUuid(v: unknown): v is string {
  return typeof v === "string" && UUID_RE.test(v);
}

/** Contador (views, curtidas, seguidores) → inteiro que cabe na coluna. */
function contagem(v: unknown): number | undefined {
  if (typeof v !== "number" || !Number.isFinite(v) || v < 0) return undefined;
  return Math.min(INT4_MAX, Math.round(v));
}

/** Medida fracionária (coluna real): finita, não negativa e dentro do que a coluna guarda. */
function medida(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= REAL_MAX
    ? v
    : undefined;
}

/** Texto aparado, até o teto; vazio não é valor. */
function texto(v: unknown, maxChars: number): string | undefined {
  if (typeof v !== "string") return undefined;
  const limpo = v.trim();
  return limpo ? limpo.slice(0, maxChars) : undefined;
}

/**
 * Handle sem @ na frente, como a coluna promete. É a mesma regra do
 * limparHandle do leitor (x-watchlist.ts), repetida aqui porque o leitor
 * importa este módulo e o import de volta fecharia um ciclo. Guarda da coluna
 * apenas: quem carimba a conta lida (mapFxTimeline) já a entrega limpa.
 */
function handleSemArroba(v: unknown): string | undefined {
  return typeof v === "string"
    ? texto(v.replace(/^[@\s]+/, ""), HANDLE_MAX_CHARS)
    : undefined;
}

/** Data válida (uma data inválida lançaria na hora de virar parâmetro da consulta). */
function instante(v: unknown): Date | undefined {
  return v instanceof Date && Number.isFinite(v.getTime()) ? v : undefined;
}

/** Nota do juiz: de 0 a 10. */
function nota(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v)
    ? Math.min(10, Math.max(0, v))
    : undefined;
}

/** Conferência visual: texto como veio; objeto vira JSON. */
function conferencia(v: unknown): string | undefined {
  if (typeof v === "string") return texto(v, CLIP_CHECK_MAX_CHARS);
  if (v === null || typeof v !== "object") return undefined;
  try {
    return texto(JSON.stringify(v), CLIP_CHECK_MAX_CHARS);
  } catch {
    return undefined; // objeto circular: nada a gravar
  }
}

/** Colunas que saveSignals grava (a chave, o contador de legenda e updated_at têm dono próprio). */
type ColunaDeSinal = Exclude<
  keyof NewViralCandidateSignals,
  "candidateId" | "legendFailures" | "updatedAt"
>;
type LinhaDeSinais = Partial<Pick<NewViralCandidateSignals, ColunaDeSinal>>;

/** PURA — a entrada limpa: só as colunas que têm o que gravar. */
function montarLinha(input: RadarSignalsInput): {
  linha: LinhaDeSinais;
  temAmostra: boolean;
} {
  const lidoEm = instante(input.sample?.at);
  const views = contagem(input.sample?.views);
  const likes = contagem(input.sample?.likes);
  // Leitura sem instante, ou sem nenhum dos dois números, não é leitura.
  const temAmostra =
    lidoEm !== undefined && (views !== undefined || likes !== undefined);
  const bruta: LinhaDeSinais = {
    sourceHandle: handleSemArroba(input.sourceHandle),
    postedAt: instante(input.postedAt),
    durationS: medida(input.durationS),
    authorFollowers: contagem(input.authorFollowers),
    ...(temAmostra
      ? {
          viewsFirst: views,
          likesFirst: likes,
          sampledFirstAt: lidoEm,
          viewsLast: views,
          likesLast: likes,
          sampledLastAt: lidoEm,
        }
      : {}),
    vph: medida(input.vph),
    authorRatio: medida(input.authorRatio),
    preScore: medida(input.preScore),
    judgeClass: texto(input.judgeClass, CLASSE_MAX_CHARS),
    judgeScore: nota(input.judgeScore),
    clipCheck: conferencia(input.clipCheck),
    clipClass: texto(input.clipClass, CLASSE_MAX_CHARS),
  };
  const linha = Object.fromEntries(
    Object.entries(bruta).filter(([, valor]) => valor !== undefined)
  ) as LinhaDeSinais;
  return { linha, temAmostra };
}

// ============================================================
// AVISO ÚNICO
// ============================================================

/** Código do Postgres para "a tabela não existe" (undefined_table). */
const PG_UNDEFINED_TABLE = "42P01";

type Operacao = "gravação" | "leitura" | "contador de legenda" | "limpeza do veredito";

/**
 * Avisos já dados NESTE PROCESSO, um por chave. Sem a tabela, a varredura
 * repetiria o mesmo aviso a cada candidato gravado e a cada leitura: o
 * primeiro basta. (Cada run de task é um processo novo — o aviso volta no run
 * seguinte enquanto o problema existir.)
 */
const avisosDados = new Set<string>();

/**
 * O motivo de verdade de uma falha de consulta. O Drizzle embrulha o erro do
 * driver numa mensagem com a consulta inteira e os parâmetros ("Failed query:
 * …"); o que interessa — e o código do Postgres — vem em `cause`.
 */
function lerErro(err: unknown): { motivo: string; semTabela: boolean } {
  let raiz: unknown = err;
  for (let i = 0; i < 5; i++) {
    const causa = (raiz as { cause?: unknown } | null | undefined)?.cause;
    if (causa === undefined || causa === null) break;
    raiz = causa;
  }
  const motivo = (raiz instanceof Error ? raiz.message : String(raiz)).slice(0, 300);
  const codigo = (raiz as { code?: unknown } | null | undefined)?.code;
  // Com o código do Postgres em mãos, vale ele (coluna ausente tem mensagem
  // parecida e outro código); a mensagem só decide quando o erro veio sem código.
  const semTabela =
    typeof codigo === "string"
      ? codigo === PG_UNDEFINED_TABLE
      : /relation "?[\w.]*viral_candidate_signals"? does not exist/i.test(motivo);
  return { motivo, semTabela };
}

/**
 * Registra a falha no log — UMA vez por processo. Tabela ausente é um aviso
 * só, venha da gravação, da leitura ou do contador; qualquer outra falha avisa
 * uma vez por operação.
 */
function avisarFalha(operacao: Operacao, err: unknown): void {
  const { motivo, semTabela } = lerErro(err);
  const chave = semTabela ? "sem-tabela" : operacao;
  if (avisosDados.has(chave)) return;
  avisosDados.add(chave);
  console.warn(
    semTabela
      ? "[radar-signals] tabela viral_candidate_signals ausente (a migration " +
          "0024 foi aplicada?) — o radar segue SEM os sinais: nada é gravado e " +
          "a leitura devolve vazio. Aviso único neste processo."
      : `[radar-signals] ${operacao} em viral_candidate_signals falhou — o ` +
          `radar segue sem esse dado (${motivo}). Aviso único desta operação ` +
          "neste processo."
  );
}

// ============================================================
// GRAVAÇÃO E LEITURA
// ============================================================

/**
 * Grava os sinais de um candidato — cria a linha ou atualiza SÓ os campos que
 * vieram (ver RadarSignalsInput). Devolve true quando gravou.
 *
 * Duas coisas são da DESCOBERTA e uma gravação posterior não reescreve:
 *   • a conta LIDA (source_handle);
 *   • a 1ª leitura dos números (views_first / likes_first / sampled_first_at).
 * É o que deixa a montagem reler o post e gravar os números novos sem apagar
 * de onde o candidato veio nem com quanto ele foi achado.
 *
 * Não grava (e devolve false) com RADAR_SIGNALS=off, com id que não é uuid,
 * sem nada de válido para gravar, ou quando a consulta falha — tabela ausente,
 * candidato que não existe mais (a FK recusa), banco de dados fora do ar.
 * Nunca lança.
 */
export async function saveSignals(
  candidateId: string,
  input: RadarSignalsInput
): Promise<boolean> {
  if (!radarSignalsEnabled() || !ehUuid(candidateId)) return false;
  try {
    const { linha, temAmostra } = montarLinha(input ?? {});
    const colunas = Object.keys(linha) as ColunaDeSinal[];
    // Nada de válido para gravar: não cria linha vazia nem toca o banco de dados.
    if (colunas.length === 0) return false;
    const { db } = await import("../db/client.js");
    const { viralCandidateSignals: t } = await import("../db/schema.js");
    /** O valor que ESTA gravação traz para a coluna (o `excluded` do Postgres). */
    const proposto = (coluna: ColunaDeSinal): SQL =>
      sql`excluded.${sql.identifier(t[coluna].name)}`;

    // Quando a linha já existe, só as colunas que vieram são trocadas…
    const set: Partial<Record<keyof NewViralCandidateSignals, SQL>> = {
      updatedAt: sql`now()`,
    };
    for (const coluna of colunas) set[coluna] = proposto(coluna);
    // …menos o que é da descoberta: fica o que chegou primeiro.
    if (linha.sourceHandle !== undefined) {
      set.sourceHandle = sql`coalesce(${t.sourceHandle}, ${proposto("sourceHandle")})`;
    }
    if (temAmostra) {
      // 1ª leitura: os três campos juntos, da leitura que chegou primeiro.
      const semPrimeiraLeitura = sql`${t.sampledFirstAt} is null`;
      set.viewsFirst = sql`case when ${semPrimeiraLeitura} then ${proposto("viewsFirst")} else ${t.viewsFirst} end`;
      set.likesFirst = sql`case when ${semPrimeiraLeitura} then ${proposto("likesFirst")} else ${t.likesFirst} end`;
      set.sampledFirstAt = sql`coalesce(${t.sampledFirstAt}, ${proposto("sampledFirstAt")})`;
      // Última leitura: os três juntos, sempre os desta gravação (número que
      // não veio fica vazio — não herda o da leitura anterior).
      set.viewsLast = proposto("viewsLast");
      set.likesLast = proposto("likesLast");
      set.sampledLastAt = proposto("sampledLastAt");
    }

    await db
      .insert(t)
      .values({ candidateId, ...linha })
      .onConflictDoUpdate({ target: t.candidateId, set });
    return true;
  } catch (err) {
    avisarFalha("gravação", err);
    return false;
  }
}

/**
 * Lê os sinais gravados de uma lista de candidatos: Map id do candidato →
 * linha. Candidato sem linha simplesmente não está no Map — quem ordena a fila
 * cai no critério antigo para ele.
 *
 * Mapa VAZIO (e nenhuma consulta) com RADAR_SIGNALS=off ou sem id válido. Se a
 * leitura falhar no meio — tabela ausente, banco de dados fora do ar — também
 * volta vazio, tudo ou nada: metade da fila com sinais e metade sem ordenaria
 * por dois critérios misturados. Nunca lança.
 */
export async function loadSignals(
  ids: ReadonlyArray<string | null | undefined>
): Promise<Map<string, RadarSignals>> {
  const sinais = new Map<string, RadarSignals>();
  if (!radarSignalsEnabled()) return sinais;
  try {
    // Cada id válido uma vez; o que não é uuid nem vai à consulta.
    const validos = [...new Set(ids.filter(ehUuid))];
    if (validos.length === 0) return sinais;
    const { db } = await import("../db/client.js");
    const { viralCandidateSignals: t } = await import("../db/schema.js");
    for (let i = 0; i < validos.length; i += LOAD_BATCH_SIZE) {
      const linhas = await db
        .select()
        .from(t)
        .where(inArray(t.candidateId, validos.slice(i, i + LOAD_BATCH_SIZE)));
      for (const linha of linhas) sinais.set(linha.candidateId, linha);
    }
    return sinais;
  } catch (err) {
    avisarFalha("leitura", err);
    return new Map();
  }
}

/**
 * Conta mais uma montagem que falhou por falta de legenda (cria a linha com 1
 * se o candidato ainda não tem sinais). O incremento é feito NO banco de
 * dados, numa consulta só: duas montagens ao mesmo tempo não perdem contagem.
 * Devolve o total depois do incremento, ou null quando não contou
 * (RADAR_SIGNALS=off, id que não é uuid, falha da consulta). Nunca lança.
 */
export async function bumpLegendFailure(
  candidateId: string
): Promise<number | null> {
  if (!radarSignalsEnabled() || !ehUuid(candidateId)) return null;
  try {
    const { db } = await import("../db/client.js");
    const { viralCandidateSignals: t } = await import("../db/schema.js");
    const [linha] = await db
      .insert(t)
      .values({ candidateId, legendFailures: 1 })
      .onConflictDoUpdate({
        target: t.candidateId,
        set: {
          legendFailures: sql`${t.legendFailures} + 1`,
          updatedAt: sql`now()`,
        },
      })
      .returning({ legendFailures: t.legendFailures });
    return linha?.legendFailures ?? null;
  } catch (err) {
    avisarFalha("contador de legenda", err);
    return null;
  }
}

/**
 * Revisão do 1e — apaga a classe e a nota do juiz da DESCOBERTA de um
 * candidato (judge_class e judge_score voltam a vazio); o resto dos sinais
 * — leitura, duração, falhas de legenda, conferência visual — fica.
 *
 * PARA QUE: o reprovado pelo juiz da descoberta é gravado como dispensado com
 * a classe e a nota (item 1d). Se o dono cola o mesmo link no /radar, o
 * painel revive a linha como 'new' (M-131: colar de novo é INTENÇÃO) e o juiz
 * do painel (trigger/enrich-radar-candidate.ts) julga de novo. Aprovado ali, o
 * veredito da descoberta é opinião do passado — como a judge_note que o
 * revive limpa (M-159) —, mas a nota dele continuaria ordenando a fila do
 * piloto automático (item 1e), quase sempre em último. Sem classe e sem nota,
 * o candidato entra na fila pelo caminho antigo.
 *
 * saveSignals não serve aqui: gravação parcial não apaga campo (vazio = "não
 * sei", não "apague"). Devolve true quando a consulta rodou (o candidato sem
 * linha de sinais não tem o que apagar e também volta true); false com
 * RADAR_SIGNALS=off, com id que não é uuid, ou quando a consulta falha —
 * tabela ausente, banco de dados fora do ar. Nunca lança.
 */
export async function clearJudgeVerdict(candidateId: string): Promise<boolean> {
  if (!radarSignalsEnabled() || !ehUuid(candidateId)) return false;
  try {
    const { db } = await import("../db/client.js");
    const { viralCandidateSignals: t } = await import("../db/schema.js");
    await db
      .update(t)
      .set({ judgeClass: null, judgeScore: null, updatedAt: sql`now()` })
      .where(eq(t.candidateId, candidateId));
    return true;
  } catch (err) {
    avisarFalha("limpeza do veredito", err);
    return false;
  }
}

/**
 * PURA — o que a leitura do post deixou no candidato EM MEMÓRIA, já no formato
 * de saveSignals: a conta lida (`contaLida`) e os `sinais` da leitura
 * (radar-prescore.ts). É o último trecho da viagem do candidato até a
 * gravação. A varredura grava assim, logo depois de inserir o candidato:
 *
 *   await saveSignals(id, signalsFromCandidate(c));
 *
 * e quem tiver mais a dizer na mesma hora soma ao mesmo objeto:
 *
 *   await saveSignals(id, { ...signalsFromCandidate(c), judgeClass, judgeScore });
 *
 * Candidato de fonte que não mede sinais (YouTube, Reddit, Bluesky…) devolve
 * um objeto vazio — e saveSignals, sem nada para gravar, não toca o banco de
 * dados.
 *
 * VIEWS QUE A FONTE NÃO MANDOU (revisão do 1c): o fxtwitter às vezes responde
 * `views: null`, ou sem o campo. A leitura segue com 0 — o post ainda passa a
 * régua pelas curtidas — e as contas da pré-nota saem zeradas. Esse 0 é "não
 * sei", não uma medida: post curtido o bastante para passar a régua não tem
 * zero views. Gravado, ele diria que o post foi lido com zero views,
 * velocidade 0 e pré-nota 0, e ficaria assim (a 1ª leitura não é reescrita).
 * Por isso, com views 0, a leitura vai SEM as views e sem as três medidas que
 * saem delas — views por hora, razão do autor e pré-nota: as colunas ficam
 * vazias. Para quem ordena a fila, vph vazio é velocidade DESCONHECIDA (o
 * candidato cai no critério antigo), nunca velocidade mínima. Data do post,
 * duração, seguidores e curtidas são gravados do mesmo jeito.
 */
export function signalsFromCandidate(
  c: Pick<RadarCandidate, "sinais" | "contaLida">
): RadarSignalsInput {
  const out: RadarSignalsInput = {};
  if (c.contaLida) out.sourceHandle = c.contaLida;
  const s = c.sinais;
  if (!s) return out;
  // Views 0 = a fonte não mandou as views (ver acima): não vão como medida.
  const viewsMedidas = s.views > 0;
  return {
    ...out,
    postedAt: new Date(s.postadoEmMs),
    durationS: s.duracaoS,
    authorFollowers: s.seguidoresAutor,
    sample: {
      views: viewsMedidas ? s.views : null,
      likes: s.likes,
      at: new Date(s.lidoEmMs),
    },
    ...(viewsMedidas
      ? { vph: s.viewsPorHora, authorRatio: s.razaoAutor, preScore: s.preScore }
      : {}),
  };
}
