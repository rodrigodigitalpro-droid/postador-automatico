// P-0009 — PORTÃO DO REVISOR: a LEITURA dos posts do produtor que esperam
// revisão (decisão do dono de 09/12/2026: "Revisor IA na rodada"). SÓ LEITURA:
// nenhum UPDATE, nenhum INSERT, nenhuma chamada à Meta.
//
//   node scripts/p0009-revisao-pendentes.mjs                 # todos os que esperam
//   node scripts/p0009-revisao-pendentes.mjs --id <id>       # um post (aceita o começo do id)
//   node scripts/p0009-revisao-pendentes.mjs --saida <pasta> # outra pasta base
//
// Para cada post do produtor com revisao = 'aguardando', grava em
// <base>/AAAA-MM-DD-HHMM/<id>/ um post.json (id, formato, rede, a hora da vaga,
// a legenda inteira, linha, pauta, ferramenta, source_url, o relatório da
// conferência automática e os caminhos locais da mídia) e baixa as capturas e
// os slides ou o vídeo (URLs públicas do R2). Base padrão: a pasta de mídia do
// cofre, Agency-Machine-Midia/_Sistema/revisao-produtor.
//
// Precisa de DATABASE_URL no ambiente (nunca imprime).
import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { dirname, join, extname } from "node:path";

const aqui = dirname(fileURLToPath(import.meta.url));
const require = createRequire(join(aqui, "..", "web", "package.json"));
const postgres = require("postgres");
const args = process.argv.slice(2);
const val = (k) => {
  const i = args.indexOf(k);
  return i >= 0 ? args[i + 1] : null;
};
if (!process.env.DATABASE_URL) {
  console.error("defina DATABASE_URL no ambiente");
  process.exit(1);
}
const BASE =
  val("--saida") ?? "C:/Users/Rodrigo Felix/Documents/Agency-Machine-Midia/_Sistema/revisao-produtor";
const so = val("--id");

// AAAA-MM-DD-HHMM no horário de Brasília.
const p = Object.fromEntries(
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  })
    .formatToParts(new Date())
    .map((x) => [x.type, x.value])
);
const pasta = join(BASE, `${p.year}-${p.month}-${p.day}-${p.hour === "24" ? "00" : p.hour}${p.minute}`);

const lista = (v) => {
  if (!v) return [];
  if (Array.isArray(v)) return v;
  try {
    const x = JSON.parse(v);
    return Array.isArray(x) ? x : [];
  } catch {
    return [];
  }
};

/** Baixa uma URL pública (http/https) para o arquivo; devolve o caminho ou o erro. */
async function baixar(url, destino) {
  if (typeof url !== "string" || !/^https?:\/\//i.test(url)) return { erro: `não é URL pública: ${url}` };
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(60_000) });
    if (!r.ok) return { erro: `HTTP ${r.status}` };
    await writeFile(destino, Buffer.from(await r.arrayBuffer()));
    return { arquivo: destino };
  } catch (e) {
    return { erro: e instanceof Error ? e.message : String(e) };
  }
}

const sql = postgres(process.env.DATABASE_URL, { prepare: false, max: 1 });
try {
  const posts = await sql`
    SELECT p.id, p.format, p.status, p.caption, p.hashtags, p.target_platforms, p.scheduled_for,
           p.brand_line, p.pauta_id, p.ferramenta, p.source_url, p.seed_type, p.seed_url,
           p.media_url, p.media_urls, p.slides, p.capturas, p.conferencia_marca, p.revisao,
           p.revisao_motivo, p.created_at,
           v.data_brt AS vaga_data, v.vaga AS vaga_nome, v.rede AS vaga_rede, v.status AS vaga_status
    FROM publications p
    LEFT JOIN produtor_vagas v ON v.publication_id = p.id
    WHERE p.origem = 'produtor' AND p.revisao = 'aguardando'
      ${so ? sql`AND p.id LIKE ${so + "%"}` : sql``}
    ORDER BY p.created_at`;
  if (posts.length === 0) {
    console.log(so ? `nada a revisar: ${so} não está aguardando revisão` : "nada a revisar");
    process.exit(0);
  }
  for (const post of posts) {
    const dir = join(pasta, post.id);
    await mkdir(dir, { recursive: true });
    const midia = [];
    // as capturas da página oficial (RB26)
    for (const [i, c] of lista(post.capturas).entries()) {
      const url = c?.r2_key ?? c?.arquivo ?? null;
      const nome = `captura-${i + 1}${extname(new URL(url ?? "http://x/x.png").pathname) || ".png"}`;
      midia.push({ tipo: "captura", url, ...(await baixar(url, join(dir, nome))) });
    }
    // os slides do carrossel, ou a imagem, ou o vídeo
    const slides = lista(post.media_urls);
    for (const [i, url] of slides.entries()) {
      midia.push({ tipo: "slide", ordem: i + 1, url, ...(await baixar(url, join(dir, `slide-${String(i + 1).padStart(2, "0")}${extname(new URL(url).pathname) || ".png"}`))) });
    }
    if (post.media_url && slides.length === 0) {
      const ext = extname(new URL(post.media_url).pathname) || (post.format === "reel" ? ".mp4" : ".png");
      midia.push({ tipo: post.format === "reel" ? "video" : "imagem", url: post.media_url, ...(await baixar(post.media_url, join(dir, `midia${ext}`))) });
    }
    const registro = {
      id: post.id,
      formato: post.format,
      status: post.status,
      redes: lista(post.target_platforms),
      vaga: {
        hora_utc: post.scheduled_for ? new Date(post.scheduled_for).toISOString() : null,
        data_brt: post.vaga_data,
        vaga: post.vaga_nome,
        rede: post.vaga_rede,
        status: post.vaga_status,
      },
      legenda: post.caption,
      hashtags: post.hashtags,
      linha: post.brand_line,
      pauta: post.pauta_id,
      ferramenta: post.ferramenta,
      source_url: post.source_url,
      semente: { tipo: post.seed_type, url: post.seed_url },
      textos_dos_slides: lista(post.slides),
      conferencia_automatica: post.conferencia_marca,
      revisao: post.revisao,
      midia,
      lido_em: new Date().toISOString(),
    };
    await writeFile(join(dir, "post.json"), JSON.stringify(registro, null, 2));
    const falhas = midia.filter((m) => m.erro).length;
    console.log(`${post.id} ${post.format} → ${dir} (${midia.length - falhas} arquivo(s)${falhas ? `, ${falhas} sem baixar` : ""})`);
  }
  console.log(`pasta: ${pasta}`);
} finally {
  await sql.end();
}
