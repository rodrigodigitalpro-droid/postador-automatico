/**
 * HARNESS (manual, fora do npm test) — AMOSTRAS DO VÍDEO NOVO para o dono
 * aprovar (fase 14, item 3d).
 *
 * Remonta tweet-reels JÁ PUBLICADOS com as três flags do vídeo novo ligadas —
 * TWEET_REEL_LAYOUT=v2 (geometria e legenda embaixo, 3a),
 * TWEET_REEL_HOOK_STYLE=leigo (título grande com o gancho leigo, 3b) e
 * TWEET_REEL_COLD_OPEN=on (abertura no resultado, 3c) — rodando o `run` DE
 * VERDADE da task trigger/assemble-tweet-reel.ts, como a fila automática do
 * dono o chamaria (com requestedStatus e scheduledFor). São os da produção: o
 * download (pelo downloadToTemp da task), a conferência visual (quadros-chave +
 * Gemini, RADAR_CLIP_CHECK no default), a legenda queimada (detector de fala
 * local + Gemini), a legenda do post e o gancho leigo (Gemini + validateHook),
 * o overlay (generate_image.py), o montador (ffmpeg), o card final, a capa e o
 * Story. Só as bordas são locais:
 *   • banco: um objeto em memória com o candidato e a conta — nada é gravado
 *     (o INSERT da publicação vira o publicacao.json da amostra);
 *   • R2: o upload grava o arquivo na pasta da amostra (novo.mp4, capa.png,
 *     story.mp4) — nada sobe;
 *   • perfil do Instagram: o nome vem de AMOSTRA_AUTOR e a foto é recortada do
 *     cabeçalho do vídeo ANTIGO (o mesmo perfil); o token da conta nunca é lido;
 *   • Python: o python.runScript do SDK só funciona dentro de uma task — aqui o
 *     mesmo script roda pelo processo local, com os mesmos argumentos;
 *   • Gemini: as respostas ficam guardadas na pasta da amostra (ia/), pelo
 *     conteúdo do pedido: rodar de novo não gasta chamada
 *     (AMOSTRA_REFAZER_IA=1 pede de novo). Toda requisição HTTP ao Gemini é
 *     contada em <saída>/chamadas-gemini.json, e o harness não passa de
 *     AMOSTRA_MAX_GEMINI requisições somadas (default 15): a que passaria
 *     falha sem sair do computador (a montagem trata como erro da API).
 * Fora do 3d, as flags do RADAR_PRECHECK e do RADAR_SIGNALS (Etapa 1) ficam
 * desligadas: as publicações da amostra são antigas (a conferência do post
 * antes do download as dispensaria pela idade) e os sinais não têm tabela aqui.
 *
 * Para cada publicação, em <saída>/<prefixo do id>/:
 *   novo.mp4, antigo.mp4 (o media_url publicado), quadro-1-abertura.png (1 s),
 *   quadro-2-meio.png, quadro-3-fim.png (2 s antes do fim, com o card final),
 *   capa.png, story.mp4, comparacao.png (o quadro do antigo ao lado do quadro
 *   do novo no mesmo instante do CONTEÚDO: o novo pode começar depois do
 *   início do clipe), relatorio.txt e relatorio.json, publicacao.json (o que a
 *   task gravaria), log.txt e extras/ (as guias da área segura do Instagram —
 *   y=230, y=1440, x=850 e a base do título —, o 1º quadro, as telas de
 *   legenda, o quadro do Story, o quadro do Story na janela do card final e os
 *   quadros que a conferência viu).
 *
 * Revisão do 3d — a SINCRONIA da legenda queimada é medida pelo conteúdo,
 * contra a fala transcrita pelo Whisper local (faster-whisper small,
 * scripts/whisper-words.py com o idioma detectado; guardada em
 * <prefixo>/fala-whisper.json, o clipe não muda): telas atrasadas ou
 * adiantadas e fala sem legenda (sincroniaPeloConteudo). A cobertura do
 * detector de fala (quanto da tela tem fala) continua no relatório, mas não
 * enxerga a legenda que deriva dentro de um trecho contínuo de fala — a
 * resposta do Gemini guardada para o 9f87b6f4 chegava 5 s atrasada e pulava
 * duas frases com 93% de cobertura. Sem o faster-whisper no Python, a
 * sincronia sai como "não medida".
 *
 * Entrada:
 *   AMOSTRA_IDS        começo do id das publicações (default: as três da
 *                      especificação, 1159a6c5, 9f87b6f4 e ccae3d7d)
 *   AMOSTRA_DB_ENV     arquivo .env com DATABASE_URL (só esta variável é lida,
 *                      e só quando <saída>/<prefixo>/fonte.json não existe: as
 *                      consultas são SELECT numa transação READ ONLY)
 *   AMOSTRA_GEMINI_ENV arquivo .env com GEMINI_API_KEY (só esta variável), ou
 *                      a chave já no ambiente (node --env-file)
 *   AMOSTRAS_DIR       saída (default: _proofs_v2/ na raiz, ignorada pelo git)
 *   AMOSTRA_AUTOR      nome de exibição do perfil (default: o das amostras)
 *   AMOSTRA_AVATAR     foto do perfil (default: recortada do vídeo antigo)
 *
 *   AMOSTRA_DB_ENV=web/.env.local AMOSTRA_GEMINI_ENV=.env npx vitest run \
 *     --config vitest.harness.config.ts src/media/__tests__/_amostras-3d.harness.test.ts
 *
 * Custo: até 3 chamadas ao Gemini por amostra (legenda queimada, conferência
 * visual e legenda do post), mais as da escada de modelos quando a cota do
 * dia do primário acabou. Sem narração, voz ou TTS (decisão do dono).
 */
import { describe, it, expect, vi } from "vitest";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { parseEnv } from "node:util";

// ---- vi.hoisted: o estado das bordas, ANTES do hoisting de vi.mock ----
const h = vi.hoisted(() => {
  interface AmostraEmMontagem {
    dir: string;
    candidato: Record<string, unknown>;
    conta: Record<string, unknown>;
    legendasRecentes: string[];
    autor: string;
    avatar: string | null;
    /** O vídeo-fonte já baixado: o fetch da task recebe este arquivo. */
    fonteLocal: string | null;
  }
  const estado = {
    amostra: null as AmostraEmMontagem | null,
    banco: {
      updates: [] as Array<Record<string, unknown>>,
      publicacoes: [] as Array<Record<string, unknown>>,
    },
    uploads: [] as Array<{ chave: string; arquivo: string; bytes: number; tipo: string }>,
    legenda: null as unknown,
    conferencia: null as unknown,
    quadrosDaConferencia: [] as Array<number | null>,
    montagem: null as null | { params: Record<string, unknown>; resultado: Record<string, unknown> },
    gancho: null as unknown,
    copy: null as unknown,
    overlay: null as null | { frase: string; tituloBase: number | null; args: Record<string, unknown> },
    refazerIa: false,
    respostasDaIa: [] as Array<{ tipo: string; chave: string; origem: "guardada" | "pedida" }>,
  };

  /**
   * A resposta da IA guardada pelo CONTEÚDO do pedido (sha256 das partes) na
   * pasta da amostra. `guardar` diz se a resposta vale guardar (falha não vale:
   * a próxima rodada pede de novo).
   */
  async function comRespostaGuardada<T>(
    tipo: string,
    partes: ReadonlyArray<Buffer | string>,
    gerar: () => Promise<T>,
    guardar: (r: T) => boolean
  ): Promise<T> {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const { createHash } = await import("node:crypto");
    const hash = createHash("sha256");
    for (const p of partes) hash.update(p);
    const chave = hash.digest("hex").slice(0, 16);
    const amostra = estado.amostra;
    if (!amostra) return gerar();
    const dir = path.join(amostra.dir, "ia");
    const arquivo = path.join(dir, `${tipo}-${chave}.json`);
    if (!estado.refazerIa && fs.existsSync(arquivo)) {
      estado.respostasDaIa.push({ tipo, chave, origem: "guardada" });
      return JSON.parse(fs.readFileSync(arquivo, "utf8")).resultado as T;
    }
    const resultado = await gerar();
    estado.respostasDaIa.push({ tipo, chave, origem: "pedida" });
    if (guardar(resultado)) {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(
        arquivo,
        JSON.stringify({ tipo, chave, quando: new Date().toISOString(), resultado }, null, 2)
      );
    }
    return resultado;
  }

  return { estado, comRespostaGuardada };
});

vi.mock("@trigger.dev/sdk", () => ({
  task: vi.fn((config) => config),
}));

// O python.runScript do SDK lança fora de uma task (o span do tracer é vazio):
// o mesmo script, com os mesmos argumentos, pelo processo local.
vi.mock("@trigger.dev/python", async () => {
  const { spawnSync } = await import("node:child_process");
  return {
    python: {
      runScript: async (script: string, args: string[] = []) => {
        const r = spawnSync(process.env.PYTHON_BIN_PATH || "python", [script, ...args], {
          cwd: process.cwd(),
          encoding: "utf-8",
          maxBuffer: 256 * 1024 * 1024,
          windowsHide: true,
        });
        if (r.error) throw r.error;
        if (r.status !== 0) {
          throw new Error(`python ${script} saiu com ${r.status}: ${String(r.stderr).slice(0, 2000)}`);
        }
        if (script.includes("generate_image") && args[0]) {
          const pedido = JSON.parse(args[0]) as Record<string, unknown>;
          let tituloBase: number | null = null;
          try {
            const saida = JSON.parse(String(r.stdout)) as { title_bottom?: unknown };
            tituloBase = typeof saida.title_bottom === "number" ? saida.title_bottom : null;
          } catch {
            tituloBase = null; // v1: a saída é o base64 puro
          }
          h.estado.overlay = {
            frase: String(pedido.phrase ?? ""),
            tituloBase,
            args: { ...pedido, avatar_path: pedido.avatar_path ? "(foto do perfil)" : null },
          };
        }
        return { stdout: String(r.stdout), stderr: String(r.stderr), exitCode: 0 };
      },
    },
  };
});

vi.mock("../../db/client.js", async () => {
  const { getTableName } = await import("drizzle-orm");
  const nome = (tabela: unknown) => getTableName(tabela as Parameters<typeof getTableName>[0]);
  const linhasDe = (tabela: unknown): unknown[] => {
    const amostra = h.estado.amostra;
    if (!amostra) return [];
    if (nome(tabela) === "viral_candidates") return [amostra.candidato];
    if (nome(tabela) === "social_accounts") return [amostra.conta];
    return [];
  };
  return {
    db: {
      select: () => ({
        from: (tabela: unknown) => ({
          where: () =>
            Object.assign(Promise.resolve(linhasDe(tabela)), {
              limit: async () => linhasDe(tabela),
            }),
        }),
      }),
      update: (tabela: unknown) => ({
        set: (valores: Record<string, unknown>) => ({
          where: () => {
            if (nome(tabela) === "viral_candidates" && h.estado.amostra) {
              h.estado.banco.updates.push(valores);
              Object.assign(h.estado.amostra.candidato, valores);
            }
            return Promise.resolve([]);
          },
        }),
      }),
      insert: (tabela: unknown) => ({
        values: async (valores: Record<string, unknown>) => {
          if (nome(tabela) === "publications") h.estado.banco.publicacoes.push(valores);
        },
      }),
    },
  };
});

vi.mock("../../crypto/token-crypto.js", () => ({ decryptToken: () => "token-nao-usado" }));

vi.mock("../../publish/instagram-profile.js", () => ({
  fetchInstagramProfile: vi.fn(async () => {
    const amostra = h.estado.amostra;
    if (!amostra) return null;
    return {
      name: amostra.autor,
      username: String(amostra.conta.platformUsername ?? ""),
      profilePictureUrl: amostra.avatar ? "amostra://foto-do-perfil" : undefined,
    };
  }),
  // A task apaga o avatar no fim: ela recebe uma cópia.
  downloadAvatarToTemp: vi.fn(async () => {
    const amostra = h.estado.amostra;
    if (!amostra?.avatar) return undefined;
    const fs = await import("node:fs");
    const os = await import("node:os");
    const path = await import("node:path");
    const copia = path.join(os.tmpdir(), `amostra-3d-avatar-${Date.now()}.png`);
    fs.copyFileSync(amostra.avatar, copia);
    return copia;
  }),
}));

vi.mock("../../r2-client.js", () => ({
  uploadToR2: vi.fn(async (key: string, body: Buffer, contentType: string) => {
    const amostra = h.estado.amostra;
    if (!amostra) throw new Error("upload fora de uma amostra");
    const fs = await import("node:fs");
    const path = await import("node:path");
    const nome = key.includes("-cover/") ? "capa.png" : key.includes("-story/") ? "story.mp4" : "novo.mp4";
    const arquivo = path.join(amostra.dir, nome);
    fs.writeFileSync(arquivo, body);
    h.estado.uploads.push({ chave: key, arquivo, bytes: body.length, tipo: contentType });
    return `amostra-local://${nome}`;
  }),
}));

vi.mock("../../intelligence/radar-autopilot.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../intelligence/radar-autopilot.js")>()),
  loadRecentCaptionsForAccount: vi.fn(async () => h.estado.amostra?.legendasRecentes ?? []),
}));
vi.mock("../../orchestration/performance-loader.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../orchestration/performance-loader.js")>()),
  loadCtaArmStats: vi.fn(async () => null),
}));
vi.mock("../../scheduling/adaptive-windows.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../scheduling/adaptive-windows.js")>()),
  loadLearnedWindows: vi.fn(async () => null),
}));

// ---- O Gemini de verdade, com a resposta guardada por amostra ----
vi.mock("../../generation/tweet-reel-transcript.js", async (importOriginal) => {
  const original = await importOriginal<typeof import("../../generation/tweet-reel-transcript.js")>();
  return {
    ...original,
    transcreverFalaDoClipe: (
      audio: Buffer,
      mime: string,
      opcoes?: Parameters<typeof original.transcreverFalaDoClipe>[2]
    ) =>
      h.comRespostaGuardada(
        "legenda-queimada",
        [audio, mime, JSON.stringify(opcoes ?? {})],
        () => original.transcreverFalaDoClipe(audio, mime, opcoes),
        (r) => r.kind !== "falhou"
      ),
  };
});
vi.mock("../../generation/visual-qa.js", async (importOriginal) => {
  const original = await importOriginal<typeof import("../../generation/visual-qa.js")>();
  type Args = Parameters<typeof original.reviewRadarClipDetailed>;
  return {
    ...original,
    reviewRadarClipDetailed: (frames: Args[0], contexto: Args[1], opcoes?: Args[2]) =>
      h.comRespostaGuardada(
        "conferencia-visual",
        [
          ...frames.map((f) => f.jpeg),
          JSON.stringify(frames.map((f) => f.timeSeconds)),
          JSON.stringify(contexto),
          JSON.stringify(opcoes ?? {}),
        ],
        () => original.reviewRadarClipDetailed(frames, contexto, opcoes),
        (r) => r.review !== null
      ),
  };
});
vi.mock("../../generation/tweet-reel-copy.js", async (importOriginal) => {
  const original = await importOriginal<typeof import("../../generation/tweet-reel-copy.js")>();
  return {
    ...original,
    generateTweetReelCopy: async (input: Parameters<typeof original.generateTweetReelCopy>[0]) => {
      const r = await h.comRespostaGuardada(
        "legenda-do-post",
        [JSON.stringify(input)],
        () => original.generateTweetReelCopyDetailed(input),
        (saida) => saida.copy !== null
      );
      h.estado.copy = r;
      return r.copy;
    },
  };
});

// ---- O que a montagem decidiu (as funções de verdade, com o resultado anotado) ----
vi.mock("../tweet-reel-subtitles.js", async (importOriginal) => {
  const original = await importOriginal<typeof import("../tweet-reel-subtitles.js")>();
  return {
    ...original,
    prepareTweetReelSubtitles: async (p: Parameters<typeof original.prepareTweetReelSubtitles>[0]) => {
      const r = await original.prepareTweetReelSubtitles(p);
      h.estado.legenda = r;
      return r;
    },
  };
});
vi.mock("../tweet-reel-keyframes.js", async (importOriginal) => {
  const original = await importOriginal<typeof import("../tweet-reel-keyframes.js")>();
  return {
    ...original,
    conferirClipeDoRadar: async (p: Parameters<typeof original.conferirClipeDoRadar>[0]) => {
      const r = await original.conferirClipeDoRadar({
        ...p,
        // Os quadros que o juiz vê ficam na amostra (extras/quadros-da-conferencia).
        extrair: async (q) => {
          const kf = await original.extractClipKeyframes(q);
          const amostra = h.estado.amostra;
          if (amostra) {
            const fs = await import("node:fs");
            const path = await import("node:path");
            const dir = path.join(amostra.dir, "extras", "quadros-da-conferencia");
            fs.rmSync(dir, { recursive: true, force: true });
            fs.mkdirSync(dir, { recursive: true });
            kf.frames.forEach((f, i) =>
              fs.writeFileSync(
                path.join(dir, `q${i}-${f.timeSeconds === null ? "sem-tempo" : `${f.timeSeconds.toFixed(2)}s`}.jpg`),
                f.jpeg
              )
            );
          }
          h.estado.quadrosDaConferencia = kf.frames.map((f) => f.timeSeconds);
          return kf;
        },
      });
      h.estado.conferencia = r;
      return r;
    },
  };
});
vi.mock("../tweet-reel-builder.js", async (importOriginal) => {
  const original = await importOriginal<typeof import("../tweet-reel-builder.js")>();
  return {
    ...original,
    buildTweetReel: async (p: Parameters<typeof original.buildTweetReel>[0]) => {
      const r = await original.buildTweetReel(p);
      h.estado.montagem = {
        params: { ...p, overlayPng: `(${p.overlayPng.length} bytes)` },
        resultado: { ...r, buffer: `(${r.buffer.length} bytes)` },
      };
      return r;
    },
  };
});
vi.mock("../../generation/tweet-reel-hook.js", async (importOriginal) => {
  const original = await importOriginal<typeof import("../../generation/tweet-reel-hook.js")>();
  return {
    ...original,
    escolherGanchoDaTela: (entrada: Parameters<typeof original.escolherGanchoDaTela>[0]) => {
      const escolha = original.escolherGanchoDaTela(entrada);
      h.estado.gancho = { opcoes: entrada.opcoes, fraseDaDescoberta: entrada.fraseDaDescoberta, escolha };
      return escolha;
    },
  };
});

// Importar a task e o resto DEPOIS dos mocks.
import { assembleTweetReel } from "../../../trigger/assemble-tweet-reel.js";
import { deslocarTelas, type AberturaDecidida } from "../tweet-reel-abertura.js";
import { probeMedia, displaySize } from "../media-probe.js";
import type { LegendaVeredito, SubtitleCue } from "../tweet-reel-subtitles.js";
import type { RadarClipOutcome } from "../../generation/visual-qa.js";
import type { LayoutV2 } from "../tweet-reel-layout.js";
import { TOPIC_OVERLAP_WINDOW_DAYS } from "../../intelligence/topic-overlap.js";
import { endCardWindow } from "../tweet-reel-end-card.js";
import {
  AMOSTRA_ATRASO_TOLERADO,
  instanteDaComparacao,
  instanteNoAntigo,
  palavrasNoReel,
  quadrosDaAmostra,
  sincroniaDaLegenda,
  sincroniaPeloConteudo,
  trechosNoReel,
  type PalavraFalada,
  type SincroniaPeloConteudo,
} from "../tweet-reel-amostras.js";

const RAIZ = path.resolve(__dirname, "..", "..", "..");
const SAIDA = path.resolve(process.env.AMOSTRAS_DIR || path.join(RAIZ, "_proofs_v2"));
const FFMPEG = process.env.FFMPEG_PATH || "ffmpeg";
const FFPROBE = process.env.FFPROBE_PATH || "ffprobe";
const PYTHON = process.env.PYTHON_BIN_PATH || "python";
/** As três publicações da especificação (item 3d): demo sem fala, fala em inglês, fonte quadrada. */
const PADRAO = ["1159a6c5", "9f87b6f4", "ccae3d7d"];
const AUTOR = process.env.AMOSTRA_AUTOR || "Rodrigo Felix";
const MAX_GEMINI = Number(process.env.AMOSTRA_MAX_GEMINI ?? 15);
/** O mesmo teto de download da montagem. */
const TETO_BYTES = 200 * 1024 * 1024;
/**
 * Cabeçalho do overlay v1 (render_tweet_overlay do generate_image.py): o avatar
 * de 104 px começa em x=72 (a margem) e y=230 (o topo da área segura).
 */
const AVATAR_V1 = { x: 72, y: 230, lado: 104 };
const FONTE_DOS_ROTULOS = "src/python/fonts/Inter-Bold.ttf";

type Payload = {
  candidateId: string;
  phrase: string;
  socialAccountId: string;
  userId: string;
  requestedStatus?: "pending" | "approved";
  scheduledFor?: string;
};
type Resultado = { ok: true; publicationId: string; mediaUrl: string } | { ok: false; reason: string };
const run = (assembleTweetReel as unknown as { run: (p: Payload) => Promise<Resultado> }).run;

/** O que a amostra precisa do banco (somente leitura), sem segredo nenhum. */
interface FonteDaAmostra {
  prefixo: string;
  lidoEm: string;
  publicacao: {
    id: string;
    user_id: string;
    social_account_id: string;
    media_url: string;
    duration_seconds: number | null;
    caption: string | null;
    reach: number | null;
    created_at: string;
  };
  candidato: {
    id: string;
    user_id: string;
    source_platform: string;
    source_url: string;
    video_url: string | null;
    audio_url: string | null;
    title: string | null;
    author: string | null;
    suggested_phrase: string | null;
  };
  conta: {
    id: string;
    platform_username: string | null;
    nicho: string | null;
    schedule_times: string | null;
    schedule_days: string | null;
    posts_per_day: number | null;
    default_platforms: string | null;
  };
  /** As legendas recentes da conta (loadRecentCaptionsForAccount), sem a da própria amostra. */
  legendasRecentes: string[];
}

/** Lê UMA variável de um arquivo .env, sem pôr as outras no ambiente e sem imprimir nada. */
function variavelDoArquivo(arquivo: string, nome: string): string | null {
  return parseEnv(fs.readFileSync(arquivo, "utf8"))[nome] ?? null;
}

async function lerDoBanco(prefixo: string): Promise<FonteDaAmostra> {
  const arquivo = process.env.AMOSTRA_DB_ENV;
  if (!arquivo) {
    throw new Error(`fonte.json de ${prefixo} ausente: defina AMOSTRA_DB_ENV (arquivo com DATABASE_URL)`);
  }
  const url = variavelDoArquivo(arquivo, "DATABASE_URL");
  if (!url) throw new Error(`DATABASE_URL ausente em ${arquivo}`);
  const { default: postgres } = await import("postgres");
  const sql = postgres(url, { prepare: false, max: 1 });
  try {
    return await sql.begin("read only", async (tx) => {
      const pubs = await tx.unsafe(
        `SELECT id, user_id, social_account_id, media_url, duration_seconds, caption, reach, created_at
           FROM publications WHERE id::text LIKE $1 AND format = 'reel'`,
        [`${prefixo}%`]
      );
      if (pubs.length !== 1) throw new Error(`${prefixo}: ${pubs.length} publicações com esse começo de id`);
      const pub = pubs[0];
      const [cand] = await tx.unsafe(
        `SELECT id, user_id, source_platform, source_url, video_url, audio_url, title, author, suggested_phrase
           FROM viral_candidates WHERE used_publication_id = $1`,
        [pub.id]
      );
      if (!cand) throw new Error(`${prefixo}: nenhum candidato ligado à publicação`);
      const [conta] = await tx.unsafe(
        `SELECT id, platform_username, nicho, schedule_times, schedule_days, posts_per_day, default_platforms
           FROM social_accounts WHERE id = $1`,
        [pub.social_account_id]
      );
      if (!conta) throw new Error(`${prefixo}: conta ${pub.social_account_id} não encontrada`);
      // A mesma consulta do loadRecentCaptionsForAccount (radar-autopilot), hoje.
      const recentes = await tx.unsafe(
        `SELECT caption FROM publications
          WHERE social_account_id = $1 AND status IN ('published', 'approved', 'pending')
            AND created_at >= now() - make_interval(days => $2::int) AND id <> $3
          ORDER BY created_at DESC`,
        [pub.social_account_id, TOPIC_OVERLAP_WINDOW_DAYS, pub.id]
      );
      return {
        prefixo,
        lidoEm: new Date().toISOString(),
        publicacao: {
          id: pub.id,
          user_id: pub.user_id,
          social_account_id: pub.social_account_id,
          media_url: pub.media_url,
          duration_seconds: pub.duration_seconds === null ? null : Number(pub.duration_seconds),
          caption: pub.caption,
          reach: pub.reach,
          created_at: new Date(pub.created_at).toISOString(),
        },
        candidato: { ...cand } as FonteDaAmostra["candidato"],
        conta: { ...conta } as FonteDaAmostra["conta"],
        legendasRecentes: recentes
          .map((r) => r.caption)
          .filter((c): c is string => typeof c === "string" && c.length > 0),
      };
    });
  } finally {
    await sql.end({ timeout: 5 });
  }
}

async function lerFonte(prefixo: string, dir: string): Promise<FonteDaAmostra> {
  const arquivo = path.join(dir, "fonte.json");
  if (fs.existsSync(arquivo)) return JSON.parse(fs.readFileSync(arquivo, "utf8")) as FonteDaAmostra;
  const fonte = await lerDoBanco(prefixo);
  fs.writeFileSync(arquivo, JSON.stringify(fonte, null, 2));
  return fonte;
}

/** Baixa `url` para `destino` (reaproveita se já existe), só dos hosts permitidos e até o teto. */
async function baixar(
  fetchOriginal: typeof fetch,
  url: string,
  destino: string,
  hosts: RegExp
): Promise<void> {
  if (fs.existsSync(destino) && fs.statSync(destino).size > 0) return;
  const u = new URL(url);
  if (u.protocol !== "https:" || !hosts.test(u.hostname)) {
    throw new Error(`host não permitido no download: ${u.hostname}`);
  }
  const res = await fetchOriginal(url, {
    signal: AbortSignal.timeout(15 * 60_000),
    headers: { "User-Agent": "Mozilla/5.0 (PostadorAutomatico tweet-reel)" },
  });
  if (!res.ok || !res.body) throw new Error(`download de ${u.hostname} respondeu ${res.status}`);
  if (Number(res.headers.get("content-length") ?? 0) > TETO_BYTES) {
    throw new Error("arquivo acima do teto de 200 MB da montagem");
  }
  const parcial = `${destino}.parcial`;
  try {
    await pipeline(
      Readable.fromWeb(res.body as Parameters<typeof Readable.fromWeb>[0]),
      fs.createWriteStream(parcial)
    );
    fs.renameSync(parcial, destino);
  } finally {
    fs.rmSync(parcial, { force: true });
  }
}

function ffmpeg(args: string[]): void {
  execFileSync(FFMPEG, ["-v", "error", "-y", ...args], { stdio: "pipe", maxBuffer: 64 * 1024 * 1024 });
}

/** A foto do perfil recortada do cabeçalho do vídeo antigo (overlay v1). */
function recortarAvatar(antigo: string, destino: string): string | null {
  if (fs.existsSync(destino)) return destino;
  try {
    ffmpeg([
      "-ss", "1", "-i", antigo, "-frames:v", "1",
      "-vf", `crop=${AVATAR_V1.lado}:${AVATAR_V1.lado}:${AVATAR_V1.x}:${AVATAR_V1.y}`,
      destino,
    ]);
    return destino;
  } catch {
    return null;
  }
}

/** Duração do contêiner e de cada faixa (s), pelo ffprobe. */
function duracoes(mp4: string): { formato: number; video: number; audio: number | null } {
  const ler = (args: string[]) =>
    execFileSync(FFPROBE, ["-v", "error", ...args, "-of", "default=nw=1:nk=1", mp4]).toString().trim();
  const audio = ler(["-select_streams", "a:0", "-show_entries", "stream=duration"]);
  return {
    formato: Number(ler(["-show_entries", "format=duration"])),
    video: Number(ler(["-select_streams", "v:0", "-show_entries", "stream=duration"])),
    audio: audio ? Number(audio) : null,
  };
}

/** As guias: área segura do Instagram (magenta) e a base do título (verde). */
function filtroDasGuias(tituloBase: number | null): string {
  return [
    "drawbox=x=0:y=230:w=1080:h=2:color=magenta:t=fill",
    "drawbox=x=0:y=1440:w=1080:h=2:color=magenta:t=fill",
    "drawbox=x=850:y=0:w=2:h=1920:color=magenta:t=fill",
    "drawbox=x=60:y=0:w=2:h=1920:color=magenta@0.5:t=fill",
    ...(tituloBase ? [`drawbox=x=0:y=${tituloBase}:w=1080:h=2:color=lime:t=fill`] : []),
  ].join(",");
}

function quadro(mp4: string, segundos: number, png: string, guias: string | null = null): void {
  ffmpeg([
    "-ss", segundos.toFixed(3), "-i", mp4, "-frames:v", "1",
    ...(guias ? ["-vf", guias] : []),
    png,
  ]);
}

/** Segundos com 1 casa e vírgula (8.64 → "8,6 s"). */
function seg(n: number | null | undefined): string {
  return typeof n === "number" && Number.isFinite(n) ? `${n.toFixed(1).replace(".", ",")} s` : "—";
}

/**
 * Revisão do 3d — a fala do clipe transcrita pelo Whisper local
 * (faster-whisper small, idioma detectado), a referência da sincronia pelo
 * conteúdo. Lê o áudio embutido no clipe (o dos vídeos do X; faixa separada
 * não entra na amostra). Guardada em <prefixo>/fala-whisper.json (o clipe não
 * muda entre as rodadas). null quando o Python não tem o faster-whisper ou o
 * clipe não tem faixa de áudio: a sincronia sai como "não medida".
 */
function falaDoWhisper(dir: string, fonte: string): PalavraFalada[] | null {
  const arquivo = path.join(dir, "fala-whisper.json");
  if (!fs.existsSync(arquivo)) {
    const wav = path.join(os.tmpdir(), `amostra-3d-fala-${process.pid}-${Date.now()}.wav`);
    try {
      ffmpeg(["-i", fonte, "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", wav]);
      execFileSync(PYTHON, [path.join(RAIZ, "scripts", "whisper-words.py"), wav, arquivo, "auto"], {
        cwd: RAIZ,
        stdio: "pipe",
        timeout: 20 * 60_000,
        windowsHide: true,
      });
    } catch (err) {
      fs.rmSync(arquivo, { force: true });
      console.warn(
        `[harness 3d] Whisper local indisponível — a sincronia pelo conteúdo fica sem medida (${
          err instanceof Error ? err.message.split("\n")[0] : String(err)
        })`
      );
      return null;
    } finally {
      fs.rmSync(wav, { force: true });
    }
  }
  const lidas = JSON.parse(fs.readFileSync(arquivo, "utf8")) as Array<{ word: string; start: number; end: number }>;
  return lidas.map((p) => ({ texto: p.word, start: p.start, end: p.end }));
}

/** As linhas do relatório com a sincronia pelo conteúdo. */
function linhasDaSincronia(c: SincroniaPeloConteudo | null, palavras: number | null): string[] {
  if (!c) return ["    sincronia pelo conteúdo: não medida (sem a fala do Whisper local)"];
  const veredito =
    c.veredito === "no-tempo" ? "NO TEMPO" : c.veredito === "fora-do-tempo" ? "FORA DO TEMPO" : "sem medida";
  return [
    `    sincronia pelo conteúdo (Whisper local, ${palavras ?? 0} palavras): ${veredito} — ${c.telasComAncora} de ${c.telas} telas com âncora; ${c.atrasadas} atrasadas e ${c.adiantadas} adiantadas mais de ${seg(AMOSTRA_ATRASO_TOLERADO)}${c.maiorAtraso !== null && c.maiorAtraso > 0 ? ` (a pior, ${seg(c.maiorAtraso)} depois da fala)` : ""}`,
    ...c.foraDoTempo.map(
      (f) =>
        `      ${f.pior > 0 ? "atrasada" : "adiantada"} de ${seg(f.start)} a ${seg(f.end)}: ${f.telas} ${f.telas === 1 ? "tela" : "telas"}, até ${seg(Math.abs(f.pior))}`
    ),
    ...c.lacunas.map(
      (l) =>
        `      fala sem legenda de ${seg(l.start)} a ${seg(l.end)}: «${l.falado}»${l.legendado ? ` (a legenda só tem «${l.legendado}»)` : ""}`
    ),
  ];
}

/** O quadro do antigo ao lado do quadro do novo, com um rótulo em cima de cada. */
function comparacao(antigo: string, tAntigo: number, novo: string, tNovo: number, png: string): void {
  const rotulo = (texto: string) =>
    `pad=iw:ih+110:0:110:black,drawtext=fontfile=${FONTE_DOS_ROTULOS}:text='${texto}':` +
    "fontcolor=white:fontsize=46:x=40:y=34";
  ffmpeg([
    "-ss", tAntigo.toFixed(3), "-i", antigo,
    "-ss", tNovo.toFixed(3), "-i", novo,
    "-filter_complex",
    `[0:v]${rotulo(`ANTES (no ar) aos ${tAntigo.toFixed(1)} s`)}[a];` +
      `[1:v]${rotulo(`DEPOIS (vídeo novo) aos ${tNovo.toFixed(1)} s`)}[b];` +
      "[a][b]hstack=inputs=2",
    "-frames:v", "1",
    png,
  ]);
}

/** Contador das requisições HTTP ao Gemini (somadas entre execuções). */
interface Chamadas {
  total: number;
  execucoes: Array<{ quando: string; amostras: string[]; requisicoes: Array<{ modelo: string; status: number | string }> }>;
}

function lerChamadas(arquivo: string): Chamadas {
  return fs.existsSync(arquivo)
    ? (JSON.parse(fs.readFileSync(arquivo, "utf8")) as Chamadas)
    : { total: 0, execucoes: [] };
}

interface Medida {
  prefixo: string;
  ok: boolean;
  motivo?: string;
  linhas: string[];
  json: Record<string, unknown>;
}

async function montarAmostra(prefixo: string, fetchOriginal: typeof fetch): Promise<Medida> {
  const dir = path.join(SAIDA, prefixo);
  fs.mkdirSync(dir, { recursive: true });
  const extras = path.join(dir, "extras");
  // O que esta rodada produz não pode se misturar com o de uma rodada anterior.
  for (const nome of [
    "novo.mp4", "capa.png", "story.mp4", "comparacao.png", "quadro-1-abertura.png",
    "quadro-2-meio.png", "quadro-3-fim.png", "publicacao.json", "relatorio.json", "relatorio.txt", "log.txt",
  ]) {
    fs.rmSync(path.join(dir, nome), { force: true });
  }
  fs.rmSync(extras, { recursive: true, force: true });
  fs.mkdirSync(extras, { recursive: true });

  const fonte = await lerFonte(prefixo, dir);
  const antigo = path.join(dir, "antigo.mp4");
  await baixar(fetchOriginal, fonte.publicacao.media_url, antigo, /(^|\.)r2\.dev$|(^|\.)r2\.cloudflarestorage\.com$/i);
  const videoUrl = fonte.candidato.video_url;
  if (!videoUrl) throw new Error(`${prefixo}: candidato sem video_url (YouTube não entra na amostra)`);
  const fonteLocal = path.join(dir, "fonte.mp4");
  await baixar(fetchOriginal, videoUrl, fonteLocal, /(^|\.)twimg\.com$/i);
  const avatar = process.env.AMOSTRA_AVATAR || recortarAvatar(antigo, path.join(dir, "avatar.png"));

  // ── As bordas desta amostra ──────────────────────────────────────────────
  h.estado.amostra = {
    dir,
    candidato: {
      id: fonte.candidato.id,
      userId: fonte.candidato.user_id,
      sourcePlatform: fonte.candidato.source_platform,
      sourceUrl: fonte.candidato.source_url,
      videoUrl,
      audioUrl: fonte.candidato.audio_url,
      title: fonte.candidato.title,
      author: fonte.candidato.author,
      suggestedPhrase: fonte.candidato.suggested_phrase,
      status: "new",
    },
    conta: {
      accessToken: "nao-usado",
      platformAccountId: "nao-usado",
      platformUsername: fonte.conta.platform_username,
      nicho: fonte.conta.nicho,
      scheduleTimes: fonte.conta.schedule_times,
      scheduleDays: fonte.conta.schedule_days,
      postsPerDay: fonte.conta.posts_per_day ?? 1,
      defaultPlatforms: fonte.conta.default_platforms,
    },
    legendasRecentes: fonte.legendasRecentes,
    autor: AUTOR,
    avatar,
    fonteLocal,
  };
  h.estado.banco.updates = [];
  h.estado.banco.publicacoes = [];
  h.estado.uploads = [];
  h.estado.legenda = null;
  h.estado.conferencia = null;
  h.estado.quadrosDaConferencia = [];
  h.estado.montagem = null;
  h.estado.gancho = null;
  h.estado.copy = null;
  h.estado.overlay = null;
  h.estado.respostasDaIa = [];
  // A amostra é da conta do dono: isOwnerAccount(userId) a reconhece.
  process.env.VIRAL_RADAR_USER_ID = fonte.publicacao.user_id;

  // ── A task de verdade, como a fila automática do dono a chama ───────────
  const frase = fonte.candidato.suggested_phrase ?? "";
  const log: string[] = [];
  const originais = { log: console.log, info: console.info, warn: console.warn, error: console.error };
  const anotar =
    (nivel: keyof typeof originais) =>
    (...args: unknown[]) => {
      log.push(`[${nivel}] ${args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" ")}`);
      originais[nivel](...args);
    };
  console.log = anotar("log");
  console.info = anotar("info");
  console.warn = anotar("warn");
  console.error = anotar("error");
  const inicio = Date.now();
  let resultado: Resultado;
  try {
    resultado = await run({
      candidateId: fonte.candidato.id,
      phrase: frase,
      socialAccountId: fonte.publicacao.social_account_id,
      userId: fonte.publicacao.user_id,
      requestedStatus: "approved",
      scheduledFor: new Date(Date.now() + 60 * 60_000).toISOString(),
    });
  } finally {
    Object.assign(console, originais);
  }
  const ms = Date.now() - inicio;
  fs.writeFileSync(path.join(dir, "log.txt"), log.join("\n") + "\n");
  const publicacao = h.estado.banco.publicacoes[0] ?? null;
  if (publicacao) fs.writeFileSync(path.join(dir, "publicacao.json"), JSON.stringify(publicacao, null, 2));

  const legenda = h.estado.legenda as LegendaVeredito | null;
  const conferencia = h.estado.conferencia as RadarClipOutcome | null;
  const sonda = await probeMedia(fonteLocal);
  const tamanho = displaySize(sonda);
  const fala = legenda?.fala ?? null;
  const descricaoDaFonte =
    `${tamanho ? `${tamanho.width}x${tamanho.height}` : "?"}, ${seg(sonda.durationSeconds)}, ` +
    (fala
      ? fala.classe === "fala"
        ? `COM fala (${seg(fala.medida?.speechSeconds)} de fala medida pelo detector)`
        : fala.classe === "sem-audio"
          ? "sem faixa de áudio"
          : `${fala.classe === "sem-fala" ? "SEM fala" : "fala duvidosa"} (${seg(fala.medida?.speechSeconds)} medidos, p_max ${fala.medida?.pMax.toFixed(2) ?? "—"})`
      : "detector de fala sem conclusão");

  if (!resultado.ok) {
    const linhas = [
      `${prefixo} — NÃO MONTOU: ${resultado.reason}`,
      `  fonte: ${descricaoDaFonte}`,
      `  candidato terminou em: ${String(h.estado.amostra.candidato.status)}`,
    ];
    fs.writeFileSync(path.join(dir, "relatorio.txt"), linhas.join("\n") + "\n");
    return { prefixo, ok: false, motivo: resultado.reason, linhas, json: { prefixo, resultado } };
  }

  // ── O que saiu da montagem ───────────────────────────────────────────────
  const novo = path.join(dir, "novo.mp4");
  const params = h.estado.montagem?.params as
    | {
        subtitles?: SubtitleCue[] | null;
        geometria?: LayoutV2 | null;
        abertura?: { trechosDoDetector?: unknown };
        endCardQuestion?: string | null;
      }
    | undefined;
  const montado = h.estado.montagem?.resultado as
    | { sourceSeconds: number | null; trimmed: boolean; maxSeconds: number; short: boolean; abertura?: AberturaDecidida }
    | undefined;
  const abertura = montado?.abertura ?? null;
  const inicioDoNovo = abertura?.corta ? abertura.startAt : 0;
  const dNovo = duracoes(novo);
  const dAntigo = duracoes(antigo);
  const esperado = Math.min(duracoes(fonteLocal).video, montado?.maxSeconds ?? 300) - inicioDoNovo;
  const geometria = params?.geometria ?? null;
  const tituloBase = geometria?.titulo.base ?? h.estado.overlay?.tituloBase ?? null;

  const telasNoClipe = params?.subtitles ?? [];
  const trechosDoClipe = fala?.medida?.segments ?? (fala?.classe === "sem-audio" ? [] : null);
  const telasNoReel =
    inicioDoNovo > 0 ? deslocarTelas(telasNoClipe, inicioDoNovo, trechosDoClipe) : [...telasNoClipe];
  const trechosDoReel = trechosDoClipe ? trechosNoReel(trechosDoClipe, inicioDoNovo, dNovo.video) : null;
  const sincronia = trechosDoReel ? sincroniaDaLegenda(telasNoReel, trechosDoReel) : null;
  // Revisão do 3d — a sincronia pelo CONTEÚDO: a cobertura acima não vê a
  // legenda que deriva dentro de um trecho contínuo de fala.
  const palavrasDoClipe =
    legenda?.kind === "legendas" && telasNoReel.length > 0 ? falaDoWhisper(dir, fonteLocal) : null;
  const palavrasDoReel = palavrasDoClipe ? palavrasNoReel(palavrasDoClipe, inicioDoNovo, dNovo.video) : null;
  const conteudo = palavrasDoReel ? sincroniaPeloConteudo(telasNoReel, palavrasDoReel) : null;

  // ── Os quadros ───────────────────────────────────────────────────────────
  const guias = filtroDasGuias(tituloBase);
  const q = quadrosDaAmostra(dNovo.video);
  const quadros: Array<[string, number]> = [
    ["quadro-1-abertura", q.abertura],
    ["quadro-2-meio", q.meio],
    ["quadro-3-fim", q.fim],
  ];
  for (const [nome, t] of quadros) {
    quadro(novo, t, path.join(dir, `${nome}.png`));
    quadro(novo, t, path.join(extras, `${nome}-guias.png`), guias);
  }
  quadro(novo, 0, path.join(extras, "quadro-0.png"));
  quadro(novo, 0, path.join(extras, "quadro-0-guias.png"), guias);
  const tComparacao = instanteDaComparacao(dNovo.video, telasNoReel);
  const tNoAntigo = instanteNoAntigo(tComparacao, inicioDoNovo);
  comparacao(antigo, tNoAntigo, novo, tComparacao, path.join(dir, "comparacao.png"));
  // A abertura dos dois, lado a lado (não é o mesmo instante do conteúdo quando houve corte).
  comparacao(antigo, q.abertura, novo, q.abertura, path.join(extras, "comparacao-abertura.png"));
  // As telas de legenda: a 1ª, a 2ª, a do meio e a última, no meio de cada uma.
  const escolhidas = [...new Set([0, 1, Math.floor(telasNoReel.length / 2), telasNoReel.length - 1])].filter(
    (i) => i >= 0 && i < telasNoReel.length
  );
  for (const i of escolhidas) {
    const tela = telasNoReel[i];
    const t = Math.min(dNovo.video - 0.05, (tela.start + tela.end) / 2);
    quadro(novo, t, path.join(extras, `legenda-${String(i + 1).padStart(2, "0")}.png`), guias);
  }
  const story = path.join(dir, "story.mp4");
  const dStory = fs.existsSync(story) ? duracoes(story).video : null;
  // Revisão do 3d — o Story sai do reel JÁ com o card final: quando a janela do
  // card cabe no Story (reel até o teto de 60 s), um quadro dentro dela.
  const janelaDoCard = params?.endCardQuestion ? endCardWindow(dNovo.video) : null;
  const cardNoStory =
    dStory !== null && janelaDoCard && janelaDoCard.start < dStory
      ? { start: janelaDoCard.start, end: Math.min(janelaDoCard.end, dStory) }
      : null;
  const cardPorBaixoDaFaixa =
    cardNoStory && geometria
      ? geometria.cardFinal.centroY >= geometria.story.topo &&
        geometria.cardFinal.centroY <= geometria.story.topo + geometria.story.altura
      : null;
  if (dStory !== null) {
    quadro(story, Math.min(2, dNovo.video / 2), path.join(extras, "story-quadro.png"), guias);
    if (cardNoStory) {
      quadro(story, (cardNoStory.start + cardNoStory.end) / 2, path.join(extras, "story-quadro-do-card.png"), guias);
    }
  }
  const capa = path.join(dir, "capa.png");

  // ── O relatório ──────────────────────────────────────────────────────────
  const gancho = h.estado.gancho as
    | { opcoes: ReadonlyArray<string | null | undefined>; escolha: { frase: string; origem: string; recusas: string[] } }
    | null;
  const fraseNova = h.estado.overlay?.frase ?? null;
  const conferido = conferencia?.kind === "conferido" ? conferencia : null;
  const respostas = h.estado.respostasDaIa;
  const linhas = [
    `${prefixo} — publicação ${fonte.publicacao.id} (alcance ${fonte.publicacao.reach ?? "—"}; ${fonte.candidato.author ?? "?"}; ${fonte.candidato.source_url})`,
    `  fonte: ${descricaoDaFonte}`,
    `  duração: antigo ${seg(dAntigo.video)} → novo ${seg(dNovo.video)} (esperado ${seg(esperado)} = vídeo da fonte até o teto − início; áudio ${seg(dNovo.audio)})`,
    `  início: ${
      abertura
        ? abertura.corta
          ? `cortou ${seg(abertura.startAt)} — ${abertura.motivo}`
          : `sem corte — ${abertura.motivo}`
        : "sem pedido de abertura"
    }`,
    `  conferência visual: ${
      conferido
        ? `${conferido.review.classe}, texto ${conferido.review.texto_na_tela} (${conferido.review.idioma_do_texto}), apelo ${conferido.review.apelo_visual}, quadro do resultado ${conferido.review.quadro_do_resultado ?? "nenhum"}${conferido.resultadoEmSegundos != null ? ` aos ${seg(conferido.resultadoEmSegundos)}` : ""} [${conferido.review.modelo}] — ${conferido.review.motivo}`
        : (conferencia?.kind ?? "não rodou")
    }; quadros aos ${h.estado.quadrosDaConferencia.map((t) => (t === null ? "?" : t.toFixed(1))).join(", ")} s`,
    `  título: antes "${frase}" → agora "${fraseNova ?? "?"}" (${gancho?.escolha.origem === "leigo" ? "gancho leigo" : "frase da descoberta"}; título termina em y=${tituloBase ?? "?"})`,
    ...(gancho && gancho.escolha.recusas.length > 0 ? [`    recusados: ${gancho.escolha.recusas.join("; ")}`] : []),
    `  legenda: ${
      legenda
        ? legenda.kind === "legendas"
          ? `${telasNoReel.length} telas no reel (${telasNoClipe.length} no clipe)`
          : legenda.kind
        : "desligada"
    }`,
    // Revisão do 3d — cobertura NÃO é sincronia (ver sincroniaDaLegenda).
    ...(sincronia && sincronia.telas > 0
      ? [
          `    cobertura (detector de fala): ${Math.round(100 * (sincronia.telaComFala ?? 0))}% do tempo de tela tem fala, ${Math.round(100 * (sincronia.falaComTela ?? 0))}% da fala tem tela — não enxerga a legenda que deriva dentro de um trecho contínuo de fala`,
        ]
      : []),
    ...(legenda?.kind === "legendas" ? linhasDaSincronia(conteudo, palavrasDoReel?.length ?? null) : []),
    `  geometria: ${
      geometria
        ? `vídeo ${geometria.video.largura}x${geometria.video.altura} em y=${geometria.video.y}; legenda ${geometria.legenda.modo} do vídeo (${geometria.legenda.topo}–${geometria.legenda.base}); card final em y=${geometria.cardFinal.centroY}; faixa do Story ${geometria.story.topo}+${geometria.story.altura}`
        : "v1"
    }`,
    `  Story: ${
      dStory === null
        ? "não gerado"
        : `${seg(dStory)}${dStory < dNovo.video - 0.5 ? " (cortado no teto do Story)" : " (inteiro)"}${
            cardNoStory
              ? `; o card final aparece nele de ${seg(cardNoStory.start)} a ${seg(cardNoStory.end)}${
                  cardPorBaixoDaFaixa
                    ? `, POR BAIXO da faixa da CTA (card centrado em y=${geometria?.cardFinal.centroY}, faixa ${geometria?.story.topo}–${(geometria?.story.topo ?? 0) + (geometria?.story.altura ?? 0)})`
                    : ""
                } — extras/story-quadro-do-card.png`
              : ""
          }`
    }`,
    `  avisos do card: ${publicacao?.qualityNotes ? String(publicacao.qualityNotes).replace(/\n+/g, " | ") : "nenhum"}`,
    `  Gemini: ${respostas.map((r) => `${r.tipo} (${r.origem})`).join(", ") || "nenhuma chamada"}; montagem em ${Math.round(ms / 1000)} s`,
    `  arquivos: ${["novo.mp4", "antigo.mp4", "quadro-1-abertura.png", "quadro-2-meio.png", "quadro-3-fim.png", "capa.png", "story.mp4", "comparacao.png"]
      .filter((n) => fs.existsSync(path.join(dir, n)))
      .join(", ")} (+ extras/)`,
  ];
  const json = {
    prefixo,
    publicacao: { id: fonte.publicacao.id, alcance: fonte.publicacao.reach, legendaAntiga: fonte.publicacao.caption },
    candidato: { id: fonte.candidato.id, autor: fonte.candidato.author, url: fonte.candidato.source_url },
    fonte: { tamanho, sonda, fala },
    duracao: { antigo: dAntigo, novo: dNovo, esperado },
    abertura,
    conferencia,
    quadrosDaConferencia: h.estado.quadrosDaConferencia,
    legenda: {
      kind: legenda?.kind ?? null,
      telasNoClipe,
      telasNoReel,
      trechosDoReel,
      sincronia,
      palavrasDoReel: palavrasDoReel?.length ?? null,
      sincroniaPeloConteudo: conteudo,
    },
    story: { duracao: dStory, cardNoStory, cardPorBaixoDaFaixa },
    titulo: { antes: frase, agora: fraseNova, tituloBase, gancho },
    geometria,
    legendaDoPost: h.estado.copy,
    publicacaoNova: publicacao,
    quadros: { ...q, comparacao: { novo: tComparacao, antigo: tNoAntigo } },
    respostasDaIa: respostas,
    montagemMs: ms,
  };
  fs.writeFileSync(path.join(dir, "relatorio.txt"), linhas.join("\n") + "\n");
  fs.writeFileSync(path.join(dir, "relatorio.json"), JSON.stringify(json, null, 2));

  // ── O que tem de valer em toda amostra ──────────────────────────────────
  expect(fs.existsSync(capa), `${prefixo}: capa`).toBe(true);
  expect(fs.existsSync(story), `${prefixo}: Story`).toBe(true);
  // O FIM nunca é cortado: o reel termina onde termina o vídeo do clipe.
  expect(Math.abs(dNovo.video - esperado), `${prefixo}: duração do reel`).toBeLessThan(0.05);
  if (dNovo.audio !== null) expect(Math.abs(dNovo.audio - dNovo.video), `${prefixo}: áudio`).toBeLessThan(0.1);
  return { prefixo, ok: true, linhas, json };
}

describe("fase 14 (3d) — amostras do vídeo novo para o dono aprovar", () => {
  it("remonta as publicações com as três flags ligadas e grava as provas", async () => {
    // As três flags do vídeo novo (o que o dono vai aprovar).
    process.env.TWEET_REEL_LAYOUT = "v2";
    process.env.TWEET_REEL_HOOK_STYLE = "leigo";
    process.env.TWEET_REEL_COLD_OPEN = "on";
    // Etapa 1 (depois do merge): a conferência do post antes do download
    // dispensaria as publicações antigas pela idade, e os sinais não têm tabela aqui.
    process.env.RADAR_PRECHECK = "off";
    process.env.RADAR_SIGNALS = "off";
    h.estado.refazerIa = process.env.AMOSTRA_REFAZER_IA === "1";
    if (!process.env.GEMINI_API_KEY && process.env.AMOSTRA_GEMINI_ENV) {
      const chave = variavelDoArquivo(process.env.AMOSTRA_GEMINI_ENV, "GEMINI_API_KEY");
      if (chave) process.env.GEMINI_API_KEY = chave;
    }
    if (!process.env.GEMINI_API_KEY) {
      console.warn("[harness 3d] sem GEMINI_API_KEY: só as respostas já guardadas da IA valem");
    }
    fs.mkdirSync(SAIDA, { recursive: true });
    const ids = (process.env.AMOSTRA_IDS ?? PADRAO.join(","))
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter((s) => /^[0-9a-f-]{4,36}$/.test(s));
    expect(ids.length).toBeGreaterThan(0);

    // ── Contador (e teto) das requisições ao Gemini; o vídeo-fonte vem do disco ──
    const arquivoDeChamadas = path.join(SAIDA, "chamadas-gemini.json");
    const chamadas = lerChamadas(arquivoDeChamadas);
    const estaExecucao: Chamadas["execucoes"][number] = {
      quando: new Date().toISOString(),
      amostras: ids,
      requisicoes: [],
    };
    const fetchOriginal = globalThis.fetch;
    globalThis.fetch = (async (entrada: Parameters<typeof fetch>[0], opcoes?: Parameters<typeof fetch>[1]) => {
      const url = typeof entrada === "string" ? entrada : entrada instanceof URL ? entrada.href : entrada.url;
      if (/generativelanguage\.googleapis\.com/.test(url)) {
        const modelo = /models\/([^:/?]+)/.exec(new URL(url).pathname)?.[1] ?? "?";
        if (chamadas.total + estaExecucao.requisicoes.length >= MAX_GEMINI) {
          estaExecucao.requisicoes.push({ modelo, status: "barrada pelo teto do harness" });
          throw new Error(`[harness 3d] teto de ${MAX_GEMINI} requisições ao Gemini atingido — nada foi pedido`);
        }
        const registro = { modelo, status: "sem resposta" as number | string };
        estaExecucao.requisicoes.push(registro);
        const resposta = await fetchOriginal(entrada, opcoes);
        registro.status = resposta.status;
        return resposta;
      }
      const amostra = h.estado.amostra;
      if (amostra?.fonteLocal && url === amostra.candidato.videoUrl) {
        const tamanho = fs.statSync(amostra.fonteLocal).size;
        return new Response(Readable.toWeb(fs.createReadStream(amostra.fonteLocal)) as ReadableStream, {
          status: 200,
          headers: { "content-length": String(tamanho), "content-type": "video/mp4" },
        });
      }
      return fetchOriginal(entrada, opcoes);
    }) as typeof fetch;

    const medidas: Medida[] = [];
    try {
      for (const prefixo of ids) {
        try {
          medidas.push(await montarAmostra(prefixo, fetchOriginal));
        } catch (err) {
          const motivo = err instanceof Error ? err.message : String(err);
          medidas.push({ prefixo, ok: false, motivo, linhas: [`${prefixo} — ERRO: ${motivo}`], json: {} });
        }
      }
    } finally {
      globalThis.fetch = fetchOriginal;
      h.estado.amostra = null;
      const feitas = estaExecucao.requisicoes.filter((r) => r.status !== "barrada pelo teto do harness").length;
      chamadas.total += feitas;
      chamadas.execucoes.push(estaExecucao);
      fs.writeFileSync(arquivoDeChamadas, JSON.stringify(chamadas, null, 2));
      console.log(
        `[harness 3d] requisições HTTP ao Gemini nesta execução: ${feitas} (${estaExecucao.requisicoes
          .map((r) => `${r.modelo} ${r.status}`)
          .join(", ") || "nenhuma"}); somadas: ${chamadas.total} de ${MAX_GEMINI}`
      );
    }

    const resumo = [
      `Amostras do vídeo novo (fase 14, 3d) — ${new Date().toISOString()}`,
      "Flags: TWEET_REEL_LAYOUT=v2, TWEET_REEL_HOOK_STYLE=leigo, TWEET_REEL_COLD_OPEN=on (fila automática da conta do dono)",
      "",
      ...medidas.flatMap((m) => [...m.linhas, ""]),
      `Requisições HTTP ao Gemini somadas nas execuções do harness: ${chamadas.total}`,
    ];
    fs.writeFileSync(path.join(SAIDA, "relatorio.txt"), resumo.join("\n") + "\n");
    console.log(resumo.join("\n"));
    expect(
      medidas.filter((m) => !m.ok).map((m) => `${m.prefixo}: ${m.motivo}`),
      "amostras que não montaram"
    ).toEqual([]);
  }, 3_600_000);
});
