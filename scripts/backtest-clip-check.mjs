#!/usr/bin/env node
// scripts/backtest-clip-check.mjs
//
// Fase 14 (2c) — BACKTEST da conferência visual do clipe do radar.
//
// Roda a conferência (quadros-chave + juiz + regra de dispensa — o MESMO código
// da montagem: conferirClipeDoRadar e destinoDoClipeConferido) nos tweet-reels
// mais recentes do dono que já têm alcance medido e imprime, lado a lado, o
// alcance real e o que a conferência teria feito. Serve para decidir o default
// da flag RADAR_CLIP_CHECK: a conferência tem de barrar os anúncios
// corporativos e as novidades para programador que ficaram entre 10 e 60 de
// alcance e aprovar os vídeos que passaram de 1.000.
//
// Revisão do 2c — o que a rodada de 01/12/2026 ensinou:
//   • todo tweet-reel do dono com alcance de 1.000 ou mais entra SEMPRE (são a
//     referência do critério; na de 01/12 ficaram de fora 2 dos 5) e é
//     conferido PRIMEIRO — se a cota acabar no meio, falta um recente, não um
//     deles;
//   • o juiz faz UMA requisição por vídeo, só ao modelo medido (sem reserva e
//     sem a escada de sobrecarga): a resposta é sempre dele, e a falta de cota
//     aparece como "sem-cota" em vez de gastar a cota do outro modelo;
//   • o critério (src/generation/radar-clip-backtest.ts) conta vídeo sem
//     veredito como NÃO aprovado e diz no fim se a rodada FECHOU. Ligar a flag
//     pede duas rodadas que fechem, em dias diferentes, com o mesmo modelo e o
//     mesmo pedido (ver .planning/phases/14-…/14-ESPEC.md, item 2c).
//
// SOMENTE LEITURA: no banco só roda SELECT, dentro de uma transação READ ONLY;
// não grava em tabela nenhuma, não publica, não mexe em candidato. Os vídeos,
// os quadros e as respostas do juiz ficam numa pasta FORA do repositório
// (--pasta; padrão: a pasta temporária do sistema). Nunca imprime segredo.
//
// CUSTO: 1 chamada ao Gemini por vídeo, na MESMA cota gratuita da produção —
// medido em 01/12/2026: 20 requisições por DIA por modelo (a cota volta à
// meia-noite do Pacífico, 05h de Brasília). A produção também gasta dessa cota
// (a conferência em shadow faz 1 requisição por montagem do dono): rode logo
// depois das 05h, mantenha a rodada em ~15 vídeos (referências + --extras +
// --limite) e nunca duas rodadas no mesmo dia com o mesmo modelo. A resposta
// fica guardada por rodada: rodar de novo com a mesma --rodada não gasta
// chamada (e completa o que faltou). O total de requisições HTTP feitas ao
// Gemini é impresso no fim e somado em <pasta>/chamadas.json.
//
// Uso (na raiz do repositório; Node 24 — os módulos .ts do motor são importados
// direto, sem compilar):
//   node scripts/backtest-clip-check.mjs --db-env=web/.env.local --gemini-env=.env
//
// Opções:
//   --db-env=<arquivo>      de onde ler DATABASE_URL (padrão: a variável de ambiente)
//   --gemini-env=<arquivo>  de onde ler GEMINI_API_KEY (padrão: a variável de ambiente)
//   --limite=10             quantos reels recentes com alcance medido (além das referências)
//   --idade-min-h=48        só reels publicados há pelo menos tantas horas
//   --extras=a1b2,c3d4      começo do id de publicações a incluir além das recentes e
//                           das de alcance 1.000 ou mais, que entram sempre (ex.: as de
//                           alcance 10 a 60 que não entraram no ajuste do pedido)
//   --dono=<user id>        padrão: VIRAL_RADAR_USER_ID; sem isso, o usuário com
//                           mais tweet-reels do X publicados
//   --pasta=<dir>           onde guardar vídeos, quadros e respostas
//   --rodada=r1             nome da rodada (uma resposta guardada por vídeo e rodada)
//   --modelo=<nome>         modelo do juiz nesta rodada (padrão: RADAR_CLIP_CHECK_MODEL
//                           ou o default do motor, gemini-2.5-flash-lite)
//   --pausa-s=8             intervalo mínimo entre duas chamadas ao juiz (cota por minuto)
//   --sem-juiz              só baixa e tira os quadros (nenhuma chamada ao Gemini)
import { registerHooks } from "node:module";
import { createWriteStream, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { parseEnv } from "node:util";

// ── Argumentos ──────────────────────────────────────────────────────────────
const args = new Map(
  process.argv.slice(2).map((a) => {
    const m = /^--([^=]+)(?:=(.*))?$/.exec(a);
    if (!m) throw new Error(`argumento não reconhecido: ${a}`);
    return [m[1], m[2] ?? "true"];
  })
);
const numero = (nome, padrao) => {
  const n = Number(args.get(nome) ?? padrao);
  if (!Number.isFinite(n) || n < 0) throw new Error(`--${nome} inválido`);
  return n;
};
const LIMITE = Math.floor(numero("limite", 10));
const IDADE_MIN_H = numero("idade-min-h", 48);
const EXTRAS = (args.get("extras") ?? "")
  .split(",")
  .map((s) => s.trim().toLowerCase())
  .filter((s) => /^[0-9a-f-]{4,36}$/.test(s));
const PASTA = resolve(args.get("pasta") ?? join(tmpdir(), "postador-backtest-clip-check"));
const RODADA = (args.get("rodada") ?? "r1").replace(/[^a-zA-Z0-9_-]/g, "");
const SEM_JUIZ = args.has("sem-juiz");
const PAUSA_S = numero("pausa-s", 8);
let ultimaChamada = 0;

/** Lê UMA variável de um arquivo .env, sem pôr as outras no ambiente e sem imprimir nada. */
function variavel(nome, arquivoArg) {
  const arquivo = args.get(arquivoArg);
  const valor = arquivo ? parseEnv(readFileSync(arquivo, "utf8"))[nome] : process.env[nome];
  if (!valor) throw new Error(`${nome} ausente (${arquivo ? `em ${arquivo}` : "no ambiente"})`);
  return valor;
}

if (resolve(PASTA).startsWith(resolve(process.cwd()) + "\\") || resolve(PASTA).startsWith(resolve(process.cwd()) + "/")) {
  throw new Error("--pasta tem de ficar FORA do repositório (vídeo e imagem de terceiros não entram no git)");
}
mkdirSync(PASTA, { recursive: true });

// ── Módulos do motor (TypeScript importado direto) ──────────────────────────
// O motor importa "./x.js" apontando para "./x.ts" (padrão Node16 + Vitest):
// este gancho tenta o .ts quando o .js não existe.
registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      if (/^\.{1,2}\//.test(specifier) && specifier.endsWith(".js")) {
        return nextResolve(`${specifier.slice(0, -3)}.ts`, context);
      }
      throw err;
    }
  },
});
// O package.json da raiz não declara "type": o aviso do Node sobre isso não ajuda aqui.
const emitWarning = process.emitWarning;
process.emitWarning = (aviso, ...resto) => {
  const codigo = typeof resto[0] === "object" ? resto[0]?.code : resto[1];
  if (codigo === "MODULE_TYPELESS_PACKAGE_JSON") return;
  return emitWarning.call(process, aviso, ...resto);
};

if (!SEM_JUIZ) process.env.GEMINI_API_KEY = variavel("GEMINI_API_KEY", "gemini-env");
// O motor lê o modelo da conferência quando o módulo carrega: definir ANTES do import.
if (args.has("modelo")) process.env.RADAR_CLIP_CHECK_MODEL = args.get("modelo");

const { conferirClipeDoRadar, extractClipKeyframes } = await import(
  "../src/media/tweet-reel-keyframes.ts"
);
const { reviewRadarClipDetailed, decideRadarClip, radarClipCheckMode, RADAR_CLIP_MODEL } =
  await import("../src/generation/visual-qa.ts");
const { criterioDoBacktest, ALCANCE_DE_REFERENCIA } = await import(
  "../src/generation/radar-clip-backtest.ts"
);
const { default: postgres } = await import("postgres");

// ── Contador de chamadas reais ao Gemini ────────────────────────────────────
let chamadasAoGemini = 0;
const fetchOriginal = globalThis.fetch;
globalThis.fetch = (entrada, opcoes) => {
  const url = typeof entrada === "string" ? entrada : (entrada?.url ?? String(entrada));
  if (/generativelanguage\.googleapis\.com/.test(url)) chamadasAoGemini++;
  return fetchOriginal(entrada, opcoes);
};

// ── Banco (somente leitura) ─────────────────────────────────────────────────
const COLUNAS = `
  p.id, p.published_at, p.reach, p.views, p.avg_watch_ms, p.duration_seconds,
  vc.id AS candidate_id, vc.author, vc.title, vc.video_url`;
const DE_ONDE = `
  FROM publications p
  JOIN viral_candidates vc ON vc.used_publication_id = p.id
  WHERE p.user_id = $1
    AND p.format = 'reel' AND p.status = 'published'
    AND vc.source_platform = 'x' AND vc.video_url IS NOT NULL
    AND p.metrics_collected_at IS NOT NULL AND p.reach IS NOT NULL AND p.reach > 0`;

async function lerReels() {
  const sql = postgres(variavel("DATABASE_URL", "db-env"), { prepare: false, max: 1 });
  try {
    return await sql.begin("read only", async (tx) => {
      let dono = args.get("dono") ?? process.env.VIRAL_RADAR_USER_ID?.trim();
      if (!dono) {
        const [linha] = await tx.unsafe(`
          SELECT p.user_id
          FROM publications p
          JOIN viral_candidates vc ON vc.used_publication_id = p.id
          WHERE p.format = 'reel' AND p.status = 'published' AND vc.source_platform = 'x'
          GROUP BY p.user_id
          ORDER BY count(*) DESC
          LIMIT 1`);
        dono = linha?.user_id;
        console.log("dono: inferido (o usuário com mais tweet-reels do X publicados)");
      }
      if (!dono) return [];
      // Revisão do 2c — as REFERÊNCIAS entram sempre e vêm primeiro: todo
      // tweet-reel do dono com alcance de 1.000 ou mais (o critério manda aprovar
      // todos) e as publicações de --extras. Com a cota acabando no meio da
      // rodada, falta um recente, não uma referência.
      const referencias = await tx.unsafe(
        `SELECT ${COLUNAS} ${DE_ONDE}
           AND (p.reach >= $2::int OR p.id LIKE ANY($3::text[]))
         ORDER BY p.reach DESC`,
        [dono, ALCANCE_DE_REFERENCIA, EXTRAS.map((prefixo) => `${prefixo}%`)]
      );
      const recentes = await tx.unsafe(
        `SELECT ${COLUNAS} ${DE_ONDE}
           AND p.published_at < now() - make_interval(hours => $2::int)
         ORDER BY p.published_at DESC
         LIMIT $3::int`,
        [dono, Math.floor(IDADE_MIN_H), LIMITE]
      );
      const vistos = new Set(referencias.map((r) => r.id));
      return [
        ...referencias.map((r) => ({ ...r, extra: true })),
        ...recentes.filter((r) => !vistos.has(r.id)).map((r) => ({ ...r, extra: false })),
      ];
    });
  } finally {
    await sql.end({ timeout: 5 });
  }
}

// ── Vídeo-fonte ─────────────────────────────────────────────────────────────
const TETO_BYTES = 200 * 1024 * 1024; // o mesmo teto da montagem

/** Baixa o vídeo do candidato para <pasta>/<id>/clipe.mp4 (reaproveita se já existe). */
async function baixar(url, destino) {
  if (existsSync(destino) && (await stat(destino)).size > 0) return;
  const u = new URL(url);
  // Só o CDN de vídeo do X, por https — o backtest é dos candidatos de fonte 'x'.
  if (u.protocol !== "https:" || !/(^|\.)twimg\.com$/i.test(u.hostname)) {
    throw new Error(`host de mídia não permitido: ${u.hostname}`);
  }
  const res = await fetchOriginal(url, {
    signal: AbortSignal.timeout(180_000),
    headers: { "User-Agent": "Mozilla/5.0 (PostadorAutomatico tweet-reel)" },
  });
  if (!res.ok || !res.body) throw new Error(`download respondeu ${res.status}`);
  if (Number(res.headers.get("content-length") ?? 0) > TETO_BYTES) {
    throw new Error("vídeo acima do teto de 200 MB");
  }
  try {
    await pipeline(Readable.fromWeb(res.body), createWriteStream(destino));
  } catch (err) {
    await rm(destino, { force: true });
    throw err;
  }
}

// ── Conferência de um reel ──────────────────────────────────────────────────
async function conferir(reel) {
  const curto = reel.id.slice(0, 8);
  const dir = join(PASTA, curto);
  mkdirSync(dir, { recursive: true });
  const video = join(dir, "clipe.mp4");
  await baixar(reel.video_url, video);

  const guardada = join(dir, `conferencia-${RODADA}.json`);
  let extracao = null;
  let juizMs = null;
  const resultado = await conferirClipeDoRadar({
    videoPath: video,
    jobId: `backtest-${curto}`,
    maxSeconds: 300,
    titulo: reel.title,
    // A extração é a de verdade; os quadros ficam guardados para conferência a olho.
    extrair: async (p) => {
      extracao = await extractClipKeyframes(p);
      const dirQuadros = join(dir, "quadros");
      mkdirSync(dirQuadros, { recursive: true });
      extracao.frames.forEach((f, i) => writeFileSync(join(dirQuadros, `q${i}.jpg`), f.jpeg));
      return extracao;
    },
    // O juiz é o de verdade; a resposta de cada rodada fica guardada.
    julgar: async (frames, contexto) => {
      if (existsSync(guardada)) {
        return { review: JSON.parse(readFileSync(guardada, "utf8")), motivo: null };
      }
      if (SEM_JUIZ) return { review: null, motivo: "erro-api" };
      // Compasso: a cota gratuita é por minuto e é a mesma da produção.
      const espera = ultimaChamada + PAUSA_S * 1000 - Date.now();
      if (espera > 0) await new Promise((r) => setTimeout(r, espera));
      ultimaChamada = Date.now();
      // UMA requisição, só ao modelo medido (revisão do 2c): sem reserva, a
      // resposta é sempre dele e a falta de cota não gasta a do outro modelo.
      const resposta = await reviewRadarClipDetailed(frames, contexto, { umaTentativa: true });
      juizMs = Date.now() - ultimaChamada;
      if (resposta.review) writeFileSync(guardada, JSON.stringify(resposta.review, null, 2));
      return resposta;
    },
  });
  return { resultado, extracao, juizMs };
}

// ── Execução ────────────────────────────────────────────────────────────────
const reels = await lerReels();
console.log(
  `${reels.length} tweet-reels com alcance medido (${reels.filter((r) => r.extra).length} de referência ou extras) — rodada "${RODADA}", ` +
    `juiz ${RADAR_CLIP_MODEL}, flag RADAR_CLIP_CHECK=${radarClipCheckMode()}${SEM_JUIZ ? ", SEM juiz" : ""}`
);
console.log(`pasta de trabalho (fora do repositório): ${PASTA}\n`);

const linhas = [];
for (const reel of reels) {
  const curto = reel.id.slice(0, 8);
  try {
    const { resultado, extracao, juizMs } = await conferir(reel);
    const quadros =
      (extracao ? `${extracao.frames.length} quadros (${extracao.modo}, ${extracao.ms} ms)` : "") +
      (juizMs === null ? "" : `, juiz ${juizMs} ms`);
    if (resultado.kind !== "conferido") {
      const semVeredito =
        resultado.kind === "juiz-indisponivel" ? `${resultado.kind} (${resultado.causa})` : resultado.kind;
      linhas.push({ reel, curto, quadros, veredito: semVeredito, review: null });
      console.log(`${curto}  ${quadros}  ${semVeredito}`);
      continue;
    }
    const decisao = decideRadarClip(resultado.review);
    linhas.push({
      reel,
      curto,
      quadros,
      review: resultado.review,
      aprova: decisao.aprova,
      veredito: decisao.aprova ? "aprova" : `dispensa: ${decisao.motivo}`,
    });
    console.log(`${curto}  ${quadros}  ${decisao.aprova ? "aprova" : "DISPENSA"}  ${resultado.review.classe}`);
  } catch (err) {
    linhas.push({ reel, curto, quadros: "", veredito: `erro: ${err?.message ?? err}`, review: null });
    console.log(`${curto}  erro: ${err?.message ?? err}`);
  }
}

// ── Tabela ──────────────────────────────────────────────────────────────────
const celula = (v) => String(v ?? "—").replace(/\|/g, "/").replace(/\s+/g, " ").trim();
console.log(
  "\n| publicação | alcance | classe | texto_na_tela | idioma | entende_so_pela_imagem | apelo_visual | veredito |"
);
console.log("|---|---:|---|---|---|---|---:|---|");
for (const l of [...linhas].sort((a, b) => b.reel.reach - a.reel.reach)) {
  const r = l.review;
  console.log(
    `| ${[
      `${l.curto}${l.reel.extra ? " (ref.)" : ""}`,
      l.reel.reach,
      r?.classe,
      r?.texto_na_tela,
      r?.idioma_do_texto,
      r ? (r.entende_so_pela_imagem ? "sim" : "não") : null,
      r?.apelo_visual,
      l.veredito,
    ]
      .map(celula)
      .join(" | ")} |`
  );
}

console.log("\nO que o juiz viu em cada vídeo (e o começo do post):");
for (const l of [...linhas].sort((a, b) => b.reel.reach - a.reel.reach)) {
  console.log(
    `- ${l.curto} (alcance ${l.reel.reach}, ${l.reel.author ?? "?"}): ${celula(l.review?.motivo)}` +
      `${l.review?.modelo ? ` [${l.review.modelo}]` : ""} — post: "${celula(l.reel.title).slice(0, 90)}"`
  );
}

// ── Critério ────────────────────────────────────────────────────────────────
// Revisão do 2c — vídeo sem veredito (sem cota, juiz fora do ar) ou respondido
// por outro modelo NÃO some da conta: o critério diz quais faltam e se fechou.
const criterio = criterioDoBacktest(
  linhas.map((l) => ({
    curto: l.curto,
    alcance: Number(l.reel.reach),
    review: l.review ? { classe: l.review.classe, modelo: l.review.modelo } : null,
    aprova: l.aprova === true,
    semVeredito: l.review ? undefined : l.veredito,
  })),
  RADAR_CLIP_MODEL
);
console.log("\nCritério da especificação (item 2c):");
for (const linha of criterio.linhas) console.log(linha);

// ── Chamadas ────────────────────────────────────────────────────────────────
const arquivoDeChamadas = join(PASTA, "chamadas.json");
const anteriores = existsSync(arquivoDeChamadas)
  ? JSON.parse(readFileSync(arquivoDeChamadas, "utf8"))
  : { total: 0, execucoes: [] };
const total = anteriores.total + chamadasAoGemini;
writeFileSync(
  arquivoDeChamadas,
  JSON.stringify(
    {
      total,
      execucoes: [
        ...anteriores.execucoes,
        { quando: new Date().toISOString(), rodada: RODADA, chamadas: chamadasAoGemini },
      ],
    },
    null,
    2
  )
);
console.log(
  `\nrequisições HTTP ao Gemini nesta execução: ${chamadasAoGemini} (acumulado nesta pasta: ${total})`
);
// O SDK do Gemini deixa pendurado o temporizador do teto de cada chamada (60 s):
// sem isto o processo só terminaria quando o último vencesse.
process.exit(0);
