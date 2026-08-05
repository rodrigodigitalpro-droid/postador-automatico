// scripts/remenda-faststart.mjs
//
// M-196b — REMENDO dos reels que já estão no R2 sem faststart.
//
// O M-196 conserta os reels FUTUROS (a flag entrou no tweet-reel-builder). Os
// que já foram montados continuam com o `moov` no fim do arquivo e não abrem
// no navegador. Este script reescreve só o CONTAINER (`-c copy`: os streams
// de vídeo e áudio são copiados bit a bit, zero re-encode, zero perda) e
// republica.
//
// DECISÕES DE SEGURANÇA (isto escreve em produção):
//   • NÃO sobrescreve a key original. Sobe numa key NOVA e faz UPDATE do
//     media_url. Se o remendo tiver qualquer problema, o arquivo antigo ainda
//     está lá e basta reverter a coluna. Custo: ~2 MB por reel.
//   • Escrita só com --apply. Sem a flag roda em modo leitura (baixa, remenda
//     em /tmp, valida) e não toca em R2 nem no banco.
//   • Só mexe em reel com status 'pending'/'approved' — o que ainda vai ao ar
//     e o dono revisa na prévia. Publicado já está na plataforma; mexer no
//     media_url dele não muda nada e só arrisca.
//   • IDEMPOTENTE: quem já tem faststart é pulado. Rodar duas vezes não
//     duplica nada.
//   • Cada arquivo remendado é VALIDADO antes de subir (duração, streams e
//     ordem dos átomos). Validação reprovada = arquivo pulado, não publicado.
import { readFileSync, writeFileSync, unlinkSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import postgres from "postgres";
import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";

const APPLY = process.argv.includes("--apply");
/**
 * Por padrão só mexe no que ainda vai ao ar. `--inclui-publicados` amplia pro
 * histórico: o post já está na rede (a Meta baixou e transcodificou a própria
 * cópia dele há tempos), então trocar o media_url não altera NADA do que foi
 * publicado — serve só pro dono conseguir reassistir no painel, que era a
 * queixa original ("não sei se são bons vídeos").
 */
const INCLUI_PUBLICADOS = process.argv.includes("--inclui-publicados");
/** Quantos dias pra trás no histórico (só com --inclui-publicados). */
const DIAS = Number(
  (process.argv.find((a) => a.startsWith("--dias=")) ?? "--dias=10").split("=")[1]
);
/**
 * `--ids=abc12345,def67890` — escopo CIRÚRGICO por prefixo de id. Existe
 * porque "conserta os reels que eu te mostrei" é um pedido de 3 linhas
 * específicas, não de uma varredura: sem isso o script vira modificação em
 * massa de registro de produção, que é uma decisão diferente e precisa ser
 * pedida separadamente.
 */
const IDS = (process.argv.find((a) => a.startsWith("--ids=")) ?? "")
  .split("=")[1]
  ?.split(",")
  .map((s) => s.trim())
  .filter(Boolean) ?? [];

// ── env: DATABASE_URL vive no painel, credenciais R2 na raiz ────────────────
function lerEnv(caminho) {
  const out = {};
  let txt;
  try {
    txt = readFileSync(caminho, "utf8");
  } catch {
    return out;
  }
  for (const linha of txt.split(/\r?\n/)) {
    const m = linha.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)$/);
    if (m) out[m[1]] = m[2].trim().replace(/^["']|["']$/g, "");
  }
  return out;
}
const envRaiz = lerEnv(".env");
const envWeb = lerEnv("web/.env.local");
const DATABASE_URL = envWeb.DATABASE_URL || envRaiz.DATABASE_URL;
const {
  CLOUDFLARE_ACCOUNT_ID,
  R2_ACCESS_KEY_ID,
  R2_SECRET_ACCESS_KEY,
  R2_BUCKET_NAME,
  R2_PUBLIC_DOMAIN,
} = { ...envRaiz, ...process.env };

if (!DATABASE_URL) throw new Error("DATABASE_URL não encontrada");
if (APPLY && (!CLOUDFLARE_ACCOUNT_ID || !R2_ACCESS_KEY_ID || !R2_BUCKET_NAME)) {
  throw new Error("credenciais R2 ausentes — não dá pra aplicar");
}

/**
 * Ordem dos átomos de topo do MP4. É isso que decide se o navegador consegue
 * começar a tocar: `moov` (o índice) precisa vir ANTES do `mdat` (os frames).
 */
function ordemAtomos(buf) {
  const ordem = [];
  let off = 0;
  while (off + 8 <= buf.length && ordem.length < 20) {
    let size = buf.readUInt32BE(off);
    const type = buf.subarray(off + 4, off + 8).toString("latin1");
    if (size === 1) {
      if (off + 16 > buf.length) break;
      size = Number(buf.readBigUInt64BE(off + 8));
    }
    ordem.push(type);
    if (size <= 0) break;
    off += size;
  }
  return ordem;
}

function temFaststart(buf) {
  const ordem = ordemAtomos(buf);
  const iMoov = ordem.indexOf("moov");
  const iMdat = ordem.indexOf("mdat");
  return iMoov !== -1 && (iMdat === -1 || iMoov < iMdat);
}

/** Ficha técnica do arquivo — usada pra provar que o remendo não alterou nada. */
function sonda(caminho) {
  const raw = execFileSync(
    "ffprobe",
    [
      "-v", "error",
      "-show_entries", "format=duration",
      "-show_entries", "stream=codec_type,codec_name,width,height",
      "-of", "json",
      caminho,
    ],
    { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 }
  );
  const j = JSON.parse(raw);
  return {
    duracao: Number(j.format?.duration ?? 0),
    streams: (j.streams ?? [])
      .map((s) => `${s.codec_type}:${s.codec_name}${s.width ? `:${s.width}x${s.height}` : ""}`)
      .sort()
      .join("|"),
  };
}

const r2 = APPLY
  ? new S3Client({
      region: "auto",
      endpoint: `https://${CLOUDFLARE_ACCOUNT_ID}.r2.cloudflarestorage.com`,
      credentials: {
        accessKeyId: R2_ACCESS_KEY_ID,
        secretAccessKey: R2_SECRET_ACCESS_KEY,
      },
    })
  : null;

async function sobe(key, body, contentType) {
  await r2.send(
    new PutObjectCommand({
      Bucket: R2_BUCKET_NAME,
      Key: key,
      Body: body,
      ContentType: contentType,
    })
  );
  // R2_PUBLIC_DOMAIN vive no .env SEM scheme ("pub-xxx.r2.dev") — o
  // src/r2-client.ts prefixa `https://` na hora de montar a URL. Sem isso o
  // fetch de verificação lançaria "Invalid URL" e o script falharia em 100%
  // dos reels (sem corromper nada, mas sem consertar nada).
  const dominio = R2_PUBLIC_DOMAIN.replace(/\/$/, "").replace(/^https?:\/\//, "");
  return `https://${dominio}/${key}`;
}

// ── main ────────────────────────────────────────────────────────────────────
const sql = postgres(DATABASE_URL, { prepare: false });
const STATUS_ALVO = INCLUI_PUBLICADOS
  ? ["pending", "approved", "published"]
  : ["pending", "approved"];

const reels =
  IDS.length > 0
    ? await sql`
        SELECT id, media_url, cover_url, status, scheduled_for, user_id
        FROM publications
        WHERE format = 'reel'
          AND media_url IS NOT NULL
          AND LEFT(id, 8) = ANY(${IDS})
        ORDER BY created_at DESC`
    : await sql`
        SELECT id, media_url, cover_url, status, scheduled_for, user_id
        FROM publications
        WHERE format = 'reel'
          AND media_url IS NOT NULL
          AND status = ANY(${STATUS_ALVO})
          AND created_at > now() - (${DIAS} || ' days')::interval
        ORDER BY created_at DESC`;

console.log(
  `${APPLY ? "APLICANDO" : "SIMULANDO (sem --apply nada é escrito)"} — ${reels.length} reel(s) ${
    IDS.length > 0 ? `[ids: ${IDS.join(", ")}]` : `[${STATUS_ALVO.join("/")}, últimos ${DIAS}d]`
  }\n`
);

let remendados = 0, pulados = 0, falhos = 0;

for (const r of reels) {
  const tag = `${r.id.slice(0, 8)} [${r.status}]`;
  const entrada = join(tmpdir(), `fs-in-${randomUUID()}.mp4`);
  const saida = join(tmpdir(), `fs-out-${randomUUID()}.mp4`);
  try {
    const res = await fetch(r.media_url);
    if (!res.ok) {
      console.log(`${tag} ❌ download HTTP ${res.status}`);
      falhos++;
      continue;
    }
    const original = Buffer.from(await res.arrayBuffer());

    if (temFaststart(original)) {
      console.log(`${tag} ✔ já tem faststart — pulado`);
      pulados++;
      continue;
    }

    writeFileSync(entrada, original);
    execFileSync(
      "ffmpeg",
      ["-y", "-i", entrada, "-c", "copy", "-movflags", "+faststart", saida],
      { stdio: "pipe", maxBuffer: 256 * 1024 * 1024 }
    );
    const remendado = readFileSync(saida);

    // ── VALIDAÇÃO: o remendo não pode ter mudado o conteúdo ────────────────
    const antes = sonda(entrada);
    const depois = sonda(saida);
    const problemas = [];
    if (!temFaststart(remendado)) problemas.push("faststart não aplicou");
    if (Math.abs(antes.duracao - depois.duracao) > 0.05)
      problemas.push(`duração mudou (${antes.duracao} → ${depois.duracao})`);
    if (antes.streams !== depois.streams)
      problemas.push(`streams mudaram (${antes.streams} → ${depois.streams})`);
    // -c copy reorganiza o container; o tamanho varia pouco. Desvio grande
    // significa que algo foi re-encodado ou truncado.
    if (remendado.length < original.length * 0.95)
      problemas.push(`encolheu demais (${original.length} → ${remendado.length})`);
    // Teto também: mover o moov acrescenta centenas de bytes (duplica as
    // tabelas de offset). Crescer 10%+ significa que algo foi re-encodado
    // apesar do -c copy — não publicar nesse caso.
    if (remendado.length > original.length * 1.1)
      problemas.push(`cresceu demais (${original.length} → ${remendado.length})`);

    if (problemas.length > 0) {
      console.log(`${tag} ❌ validação reprovou: ${problemas.join("; ")} — NÃO publicado`);
      falhos++;
      continue;
    }

    // Capa: os 3 do caso real estão com cover_url NULL. Já temos o vídeo em
    // mãos — extrair o frame aqui custa zero e devolve a miniatura ao painel.
    let capaBuf = null;
    if (!r.cover_url) {
      const capaPath = join(tmpdir(), `fs-cover-${randomUUID()}.png`);
      try {
        const at = Math.max(0.5, depois.duracao * 0.15);
        execFileSync(
          "ffmpeg",
          // sem -q:v: o encoder PNG é lossless e ignora o flag.
          ["-y", "-ss", String(at), "-i", saida, "-frames:v", "1", capaPath],
          { stdio: "pipe" }
        );
        capaBuf = readFileSync(capaPath);
        unlinkSync(capaPath);
      } catch {
        capaBuf = null;
      }
    }

    const kb = (n) => `${(n / 1024).toFixed(0)} KB`;
    console.log(
      `${tag} ${APPLY ? "→ remendando" : "→ remendaria"}: ${ordemAtomos(original).join(">")} ⇒ ${ordemAtomos(remendado).join(">")} | ${kb(original.length)}→${kb(remendado.length)} | ${depois.duracao.toFixed(1)}s | capa=${capaBuf ? kb(capaBuf.length) : r.cover_url ? "já tinha" : "falhou"}`
    );

    if (APPLY) {
      const base = `media/${r.user_id.replace(/[^a-zA-Z0-9_-]/g, "-")}-${r.id.slice(0, 8)}-fs`;
      const novaUrl = await sobe(`${base}.mp4`, remendado, "video/mp4");
      let novaCapa = r.cover_url;
      if (capaBuf) novaCapa = await sobe(`${base}-cover.png`, capaBuf, "image/png");

      // Confere no ar ANTES de apontar o banco pra lá.
      // 8 KB: o suficiente pra alcançar o HEADER do moov mesmo com ftyp/free
      // atípicos. Só os headers são lidos, não o conteúdo dos boxes.
      const check = await fetch(novaUrl, { headers: { Range: "bytes=0-8191" } });
      const head = Buffer.from(await check.arrayBuffer());
      if (!check.ok || ordemAtomos(head)[0] !== "ftyp" || !ordemAtomos(head).includes("moov")) {
        console.log(`${tag} ❌ upload verificado FALHOU — banco não foi tocado`);
        falhos++;
        continue;
      }

      // GUARDA DE STATUS (achado da revisão, gravidade alta): entre o SELECT
      // lá em cima e este UPDATE passam minutos — download, remendo, upload. O
      // motor roda em paralelo e claima posts com
      // `UPDATE ... SET status='publishing' WHERE status='approved'`. Sem esta
      // guarda, trocar o media_url de um post que o motor JÁ pegou faria a
      // linha do banco divergir do que foi de fato enviado pra Meta.
      // A guarda é "o status é O MESMO de quando eu li a linha" — mais preciso
      // que uma lista fixa, e continua valendo com --inclui-publicados.
      const afetadas = await sql`
        UPDATE publications
        SET media_url = ${novaUrl}, cover_url = ${novaCapa}, updated_at = now()
        WHERE id = ${r.id}
          AND status = ${r.status}
        RETURNING id`;
      if (afetadas.length === 0) {
        console.log(
          `${tag} ⚠ status mudou durante o remendo (motor pegou o post) — banco NÃO alterado; arquivo novo ficou órfão no R2`
        );
        falhos++;
        continue;
      }
      console.log(`${tag} ✅ publicado e apontado: ${novaUrl}`);
    }
    remendados++;
  } catch (err) {
    console.log(`${tag} ❌ erro: ${err instanceof Error ? err.message : String(err)}`);
    falhos++;
  } finally {
    for (const p of [entrada, saida]) {
      try { unlinkSync(p); } catch {}
    }
  }
}

await sql.end();
console.log(
  `\n${APPLY ? "remendados" : "remendaria"}: ${remendados} | já ok: ${pulados} | falhos: ${falhos}`
);
