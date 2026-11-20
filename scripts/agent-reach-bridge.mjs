// scripts/agent-reach-bridge.mjs
//
// M-238 — PONTE AGENT-REACH → RADAR (roda no PC do dono, NÃO no Trigger).
//
// Busca tweets COM VÍDEO no X inteiro pelo Agent-Reach local (conta
// secundária logada), filtra as URLs de status, deduplica e entrega à task
// NORMAL "ingest-external-candidates" via tasks.trigger. O PC nunca toca o
// banco: a task re-resolve cada post no fxtwitter e aplica os mesmos filtros
// da varredura do radar.
//
// Uso (a partir da raiz do repo):
//   node scripts/agent-reach-bridge.mjs              → dry-run (só imprime)
//   node scripts/agent-reach-bridge.mjs --send       → dispara a task
//   node scripts/agent-reach-bridge.mjs --limit 2    → no máx. 2 queries
//   node scripts/agent-reach-bridge.mjs --channel reddit
//
// Env (lidas do ambiente ou do .env da raiz; NUNCA impressas):
//   TRIGGER_SECRET_KEY   — só no --send
//   AGENT_REACH_BIN      — executável do agent-reach (default: venv do dono)
//   AGENT_REACH_QUERIES  — CSV de buscas (default: pool SURGING do radar)
//   VIRAL_RADAR_USER_ID  — opcional; a task cai no próprio env se ausente
//
// Respeito à ferramenta: no máx. 6 queries por execução, pausa entre
// chamadas, timeout por chamada, e para no PRIMEIRO NEED_SETUP /
// UPSTREAM_BROKEN / RATE_LIMITED sem insistir.
import { execFile } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { homedir } from "node:os";

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export const MAX_QUERIES = 6;
export const MAX_ITEMS = 50;
export const PER_QUERY_LIMIT = 10;
export const PAUSA_MS = 8_000;
export const TIMEOUT_S = 90;
/** Códigos do agent-reach que encerram a execução na hora. */
export const STOP_CODES = new Set(["NEED_SETUP", "UPSTREAM_BROKEN", "RATE_LIMITED"]);

const FALLBACK_QUERIES = ["Kling AI", "Veo 3", "Higgsfield", "AI short film", "Seedance", "AI animation"];

/** PURA — flags da linha de comando. Sem --send é sempre dry-run. */
export function parseArgs(argv) {
  const out = { send: false, limit: MAX_QUERIES, channel: "twitter" };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--send") out.send = true;
    else if (a === "--dry-run") out.send = false;
    else if (a === "--limit") out.limit = Number(argv[++i]);
    else if (a.startsWith("--limit=")) out.limit = Number(a.slice(8));
    else if (a === "--channel") out.channel = String(argv[++i]);
    else if (a.startsWith("--channel=")) out.channel = a.slice(10);
  }
  // --dry-run vence --send se as duas vierem (na dúvida, não dispara).
  if (argv.includes("--dry-run")) out.send = false;
  if (!Number.isFinite(out.limit) || out.limit < 1) out.limit = MAX_QUERIES;
  out.limit = Math.min(Math.floor(out.limit), MAX_QUERIES);
  if (out.channel !== "twitter" && out.channel !== "reddit") out.channel = "twitter";
  return out;
}

const STATUS_RE = /^https?:\/\/(?:www\.|mobile\.)?(?:x\.com|twitter\.com)\/([A-Za-z0-9_]{1,20}|i(?:\/web)?)\/status(?:es)?\/(\d{6,25})(?:[/?#]|$)/i;
const STATUS_IN_TEXT_RE = /https?:\/\/(?:www\.|mobile\.)?(?:x\.com|twitter\.com)\/[A-Za-z0-9_/]{1,30}\/status(?:es)?\/\d{6,25}/gi;

/** PURA — {id, handle} de uma URL de status do X; null se não for. */
export function parseStatusUrl(raw) {
  const m = STATUS_RE.exec(String(raw ?? "").trim());
  if (!m) return null;
  const handle = /^i(\/web)?$/i.test(m[1]) ? null : m[1];
  return { id: m[2], handle };
}

/** O item do agent-reach declara mídia e NENHUMA é vídeo do CDN do X? */
function semVideoDeclarado(item) {
  const urls = item?.raw?.media_urls;
  if (!Array.isArray(urls)) return false; // sem informação → a task decide
  return !urls.some((u) => /^https:\/\/video\.twimg\.com\//i.test(String(u)));
}

/**
 * PURA — itens do agent-reach → payload da task: só URLs de status do X
 * (direto na url do item, ou citadas no texto — caso do Reddit), normalizadas
 * para https://x.com/<handle|i>/status/<id>, deduplicadas por id, sem os que
 * declaram mídia sem vídeo, até `max`.
 */
export function extractStatusItems(items, { max = MAX_ITEMS, seen = new Set() } = {}) {
  const out = [];
  let descartadosSemVideo = 0;
  for (const it of Array.isArray(items) ? items : []) {
    if (out.length >= max) break;
    const candidatos = [];
    const direto = parseStatusUrl(it?.url);
    if (direto) candidatos.push(direto);
    else for (const m of String(it?.text ?? "").matchAll(STATUS_IN_TEXT_RE)) {
      const p = parseStatusUrl(m[0]);
      if (p) candidatos.push(p);
    }
    if (direto && semVideoDeclarado(it)) {
      descartadosSemVideo++;
      continue;
    }
    for (const p of candidatos) {
      if (seen.has(p.id) || out.length >= max) continue;
      seen.add(p.id);
      const author = (p.handle ?? String(it?.author ?? "").replace(/^@/, "").trim()) || null;
      const handle = author && /^[A-Za-z0-9_]{1,20}$/.test(author) ? author : "i";
      const entry = { url: `https://x.com/${handle}/status/${p.id}` };
      if (author) entry.author = `@${author}`.slice(0, 200);
      if (it?.text) entry.text = String(it.text).slice(0, 5000);
      if (it?.published_at) entry.publishedAt = String(it.published_at).slice(0, 100);
      out.push(entry);
    }
  }
  return { items: out, descartadosSemVideo };
}

/**
 * PURA — strings do array QUERY_POOL_SURGING (M-206) a partir do TEXTO do
 * viral-radar.ts. Lê o fonte em vez de copiar a lista: o pool do radar é a
 * fonte única e não diverge em silêncio. Linhas de comentário são ignoradas.
 */
export function parseSurgingPool(src) {
  const m = /export const QUERY_POOL_SURGING\s*=\s*\[([\s\S]*?)\];/.exec(String(src ?? ""));
  if (!m) return [];
  const corpo = m[1]
    .split("\n")
    .filter((l) => !/^\s*\/\//.test(l))
    .join("\n");
  return [...new Set([...corpo.matchAll(/"([^"\\]+)"/g)].map((x) => x[1].trim()).filter(Boolean))];
}

/** PURA — escolhe `n` queries do pool, rodando por janela de 6h (como o radar). */
export function pickQueries(pool, n, nowMs = Date.now()) {
  if (pool.length === 0) return [];
  const janela = Math.floor(nowMs / (6 * 3_600_000));
  const start = (janela * n) % pool.length;
  const out = [];
  for (let i = 0; i < Math.min(n, pool.length); i++) out.push(pool[(start + i) % pool.length]);
  return out;
}

/** PURA — query do X com operadores: só vídeo, piso de likes, últimos 2 dias. */
export function xSearchQuery(q, nowMs = Date.now()) {
  const since = new Date(nowMs - 2 * 86_400_000).toISOString().slice(0, 10);
  return `${q} filter:videos min_faves:300 since:${since}`;
}

/** Lê só as chaves pedidas do .env (sem dependência; não sobrescreve o ambiente). */
export function readDotEnv(path, keys) {
  const out = {};
  if (!existsSync(path)) return out;
  for (const linha of readFileSync(path, "utf8").split(/\r?\n/)) {
    const m = /^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)\s*$/.exec(linha);
    if (!m || !keys.includes(m[1])) continue;
    out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2").trim();
  }
  return out;
}

/** Chama o agent-reach e devolve o JSON (ou um erro normalizado). */
export function runAgentReach(bin, channel, query, limit, timeoutS = TIMEOUT_S) {
  return new Promise((done) => {
    execFile(
      bin,
      [channel, "search", query, "--limit", String(limit), "--timeout", String(timeoutS)],
      { timeout: (timeoutS + 30) * 1000, maxBuffer: 20 * 1024 * 1024, windowsHide: true },
      (err, stdout) => {
        try {
          done(JSON.parse(String(stdout)));
        } catch {
          done({ ok: false, items: [], error: { code: err?.killed ? "TIMEOUT" : "BAD_OUTPUT", message: err ? err.message : "saída não-JSON" } });
        }
      }
    );
  });
}

/**
 * Orquestração com dependências INJETADAS (testável sem rede): busca cada
 * query, para no primeiro código de parada, acumula itens de status e só
 * chama `trigger` com send=true.
 */
export async function runBridge({ queries, channel = "twitter", send = false, search, trigger, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), log = console.log, userId, nowMs = Date.now() }) {
  const seen = new Set();
  const items = [];
  let parada = null;
  let descartadosSemVideo = 0;
  for (let i = 0; i < queries.length; i++) {
    if (items.length >= MAX_ITEMS) break;
    if (i > 0) await sleep(PAUSA_MS);
    const q = channel === "twitter" ? xSearchQuery(queries[i], nowMs) : queries[i];
    const r = await search(channel, q, PER_QUERY_LIMIT);
    const code = r?.error?.code;
    if (!r?.ok) {
      log(`[M-238] query "${q}": falhou (${code ?? "erro desconhecido"})`);
      if (code && STOP_CODES.has(code)) {
        parada = code;
        log(`[M-238] ${code} — parando aqui sem insistir (rode de novo mais tarde).`);
        break;
      }
      continue;
    }
    const ex = extractStatusItems(r.items, { max: MAX_ITEMS - items.length, seen });
    descartadosSemVideo += ex.descartadosSemVideo;
    items.push(...ex.items);
    log(`[M-238] query "${q}": ${r.items?.length ?? 0} itens, ${ex.items.length} tweets novos com URL de status`);
  }

  const source = channel === "reddit" ? "agent-reach-reddit" : "agent-reach-x";
  const payload = { source, items, ...(userId ? { userId } : {}) };
  log(`[M-238] total: ${items.length} tweets com URL de status (descartados sem vídeo: ${descartadosSemVideo})`);
  if (items.length === 0) {
    log("[M-238] nada para enviar.");
    return { sent: false, payload, parada };
  }
  if (!send) {
    log("[M-238] DRY-RUN — enviaria para ingest-external-candidates:");
    for (const it of items) log(`  • ${it.url}${it.author ? ` (${it.author})` : ""}`);
    log("[M-238] rode com --send para disparar a task.");
    return { sent: false, payload, parada };
  }
  const handle = await trigger("ingest-external-candidates", payload);
  log(`[M-238] task disparada: run ${handle?.id ?? "(sem id)"}`);
  return { sent: true, payload, parada, runId: handle?.id ?? null };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const envArq = readDotEnv(join(RAIZ, ".env"), ["TRIGGER_SECRET_KEY", "AGENT_REACH_BIN", "AGENT_REACH_QUERIES", "VIRAL_RADAR_USER_ID"]);
  const env = (k) => process.env[k] || envArq[k] || "";

  const bin = env("AGENT_REACH_BIN") || join(homedir(), ".agent-reach-venv", "Scripts", "agent-reach.exe");
  let pool = env("AGENT_REACH_QUERIES").split(",").map((s) => s.trim()).filter(Boolean);
  if (pool.length === 0) {
    try {
      pool = parseSurgingPool(readFileSync(join(RAIZ, "src", "intelligence", "viral-radar.ts"), "utf8"));
    } catch {
      pool = [];
    }
  }
  if (pool.length === 0) pool = FALLBACK_QUERIES;
  const queries = pickQueries(pool, args.limit);

  console.log(`[M-238] modo: ${args.send ? "ENVIO (--send)" : "dry-run"} | canal: ${args.channel} | queries: ${queries.length}`);

  let trigger = async () => {
    throw new Error("trigger indisponível em dry-run");
  };
  if (args.send) {
    if (!env("TRIGGER_SECRET_KEY")) {
      console.error("[M-238] TRIGGER_SECRET_KEY ausente (ambiente ou .env da raiz) — abortando o envio.");
      process.exit(1);
    }
    process.env.TRIGGER_SECRET_KEY = env("TRIGGER_SECRET_KEY");
    const { tasks } = await import("@trigger.dev/sdk");
    trigger = (id, payload) => tasks.trigger(id, payload);
  }

  const r = await runBridge({
    queries,
    channel: args.channel,
    send: args.send,
    search: (channel, q, limit) => runAgentReach(bin, channel, q, limit),
    trigger,
    userId: env("VIRAL_RADAR_USER_ID") || undefined,
  });
  if (r.parada) process.exitCode = 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error(`[M-238] falhou: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
