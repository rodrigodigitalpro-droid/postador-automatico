// M-177b — Resgate dos 6 posts agendados perdidos na queda do Neon (23/07/2026).
//
// Uso: node scripts/resgate-neon-m177.mjs "postgresql://...supabase..."
//
// O Neon suspendeu o compute (402) com 6 tweet-reels agendados dentro. Os
// payloads/outputs dos runs do Trigger preservaram a phrase original de cada
// um; as FONTES foram reidentificadas manualmente (frame a frame dos MP4s do
// R2 + fxtwitter/yt-dlp). Este script:
//   1. INSERE os 6 como viral_candidates no banco novo (Supabase), com a
//      phrase original em suggested_phrase e a fonte real pro crédito;
//   2. DISPARA assemble-tweet-reel pra cada um SEQUENCIALMENTE (aguarda cada
//      run terminar): o M-138 dentro do assemble calcula o próximo slot livre
//      da agenda a cada inserção — disparo paralelo colidiria no mesmo slot.
//
// Idempotência: sourceUrl é a chave de dedup do radar — se já existe, pula.
import postgres from "postgres";

const url = process.argv[2] || process.env.DATABASE_URL;
if (!url) {
  console.error("uso: node scripts/resgate-neon-m177.mjs <DATABASE_URL>");
  process.exit(1);
}

const TRIGGER_TOKEN = process.env.TRIGGER_SECRET_KEY;
if (!TRIGGER_TOKEN) {
  console.error("faltou TRIGGER_SECRET_KEY no ambiente");
  process.exit(1);
}

// Conta nova (renascimento pós-Neon, 23/07/2026).
const USER_ID = "8TBcMtmQIBhEi2yg9hHAJhYyuY4boDlb";
const SOCIAL_ACCOUNT_ID = "b6f5f12b-464f-413f-b076-f01c1b989149";

// Os 6 perdidos — phrase = payload original do run do Trigger (verbatim);
// fonte = reidentificada (duração do clipe casada com o reel perdido).
const LOST = [
  {
    key: "cue7",
    sourcePlatform: "youtube",
    sourceUrl: "https://www.youtube.com/watch?v=BrvV-FzsAz4",
    videoUrl: null,
    author: "Bay Area Super Fans",
    title: "New Toyota CUE7 AI robot plays basketball",
    phrase:
      "O robô CUE7 da Toyota, equipado com inteligência artificial, demonstra habilidades impressionantes no basquete, driblando e arremessando lances livres com precisão.",
  },
  {
    key: "filme",
    sourcePlatform: "x",
    sourceUrl: "https://x.com/NeillBlomkamp/status/2079078300660769193",
    videoUrl:
      "https://video.twimg.com/amplify_video/2079077750879776768/vid/avc1/1920x1080/7A6wlRQM9N6QAPAt.mp4?tag=29",
    author: "NeillBlomkamp",
    title:
      "NIGHTBORNE is the first full test AI film I have made. It was made using Seedance 2.0. I've been experimenting with AI for a couple of years, and it's now at the point where I want to tackle a full feature in this format.",
    phrase:
      "Um filme totalmente gerado por inteligência artificial desafia os padrões de festivais, levantando questões sobre a autenticidade e o futuro do cinema.",
  },
  {
    key: "bots",
    sourcePlatform: "youtube",
    sourceUrl: "https://www.youtube.com/watch?v=gGpFB3ms6rU",
    videoUrl: null,
    author: "Ai Convo",
    title: "Three Ai agents realize they're all AI, then switch to a Secret Language",
    phrase:
      "Agentes de IA identificam-se como bots e otimizam a comunicação para tons inumanos, mostrando a evolução da inteligência artificial e suas interações autônomas.",
  },
  {
    key: "opencut",
    sourcePlatform: "x",
    sourceUrl: "https://x.com/mazeincoding/status/2013397973955203407",
    videoUrl:
      "https://video.twimg.com/amplify_video/2013397916744839169/vid/avc1/1984x1080/uz-GAVeIqHZ0fKY4.mp4?tag=21",
    author: "mazeincoding",
    title: "opencut — drag and drop fixed",
    phrase:
      "Conheça OpenCut, a alternativa de código aberto ao CapCut que integra agentes de IA, oferecendo edição de vídeo avançada e sem marca d'água.",
  },
  {
    key: "omni",
    sourcePlatform: "x",
    sourceUrl: "https://x.com/Artlist_io/status/2072036366196543941",
    videoUrl:
      "https://video.twimg.com/amplify_video/2072036298584399872/vid/avc1/1280x720/SLIIP32YrYGsSzPn.mp4?tag=28",
    author: "Artlist_io",
    title:
      "Gemini Omni is now on Artlist — Create, animate, and edit with one unified AI model powered by Google Cloud",
    phrase:
      "Esqueça o After Effects! A IA transforma a edição de vídeo: com Omni Flash, você descreve o que quer e a cena se reescreve em tempo real.",
  },
  {
    key: "prompts",
    sourcePlatform: "x",
    sourceUrl: "https://x.com/Suryanshti777/status/2077035089993843047",
    videoUrl:
      "https://video.twimg.com/amplify_video/2077035028912156673/vid/avc1/1280x720/Ol6-YZLiZmwej4MK.mp4?tag=29",
    author: "Suryanshti777",
    title:
      "Anthropic just handed Claude Code users a massive unfair advantage. They released an official prompts library packed with ready-to-use prompts for nearly every development workflow.",
    phrase:
      "Descubra como a nova biblioteca oficial de prompts da Anthropic para Claude Code oferece uma vantagem injusta para desenvolvedores, agilizando a criação de soluções de IA.",
  },
];

const sql = postgres(url, { prepare: false, max: 1 });

async function triggerAssemble(candidateId, phrase) {
  const res = await fetch(
    "https://api.trigger.dev/api/v1/tasks/assemble-tweet-reel/trigger",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${TRIGGER_TOKEN}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        payload: {
          candidateId,
          phrase,
          socialAccountId: SOCIAL_ACCOUNT_ID,
          userId: USER_ID,
        },
      }),
    }
  );
  const body = await res.json();
  if (!res.ok) throw new Error(`trigger falhou: ${res.status} ${JSON.stringify(body)}`);
  return body.id;
}

async function waitRun(runId, maxMinutes = 12) {
  const deadline = Date.now() + maxMinutes * 60_000;
  for (;;) {
    const res = await fetch(`https://api.trigger.dev/api/v3/runs/${runId}`, {
      headers: { Authorization: `Bearer ${TRIGGER_TOKEN}` },
    });
    const d = await res.json();
    const st = d.status;
    if (["COMPLETED", "FAILED", "CANCELED", "CRASHED", "SYSTEM_FAILURE", "TIMED_OUT", "EXPIRED"].includes(st)) {
      return { status: st, output: d.output };
    }
    if (Date.now() > deadline) return { status: `TIMEOUT_LOCAL(${st})`, output: null };
    await new Promise((r) => setTimeout(r, 20_000));
  }
}

try {
  for (const item of LOST) {
    const existing = await sql`
      SELECT id, status FROM viral_candidates
      WHERE user_id = ${USER_ID} AND source_url = ${item.sourceUrl}`;
    let candidateId;
    if (existing.length > 0) {
      candidateId = existing[0].id;
      console.log(`= ${item.key}: candidato já existe (${candidateId}, ${existing[0].status})`);
      if (existing[0].status === "used") {
        console.log(`  já virou publicação — pulando`);
        continue;
      }
    } else {
      const [row] = await sql`
        INSERT INTO viral_candidates
          (user_id, source_platform, source_url, video_url, title, author,
           score, suggested_phrase, status)
        VALUES
          (${USER_ID}, ${item.sourcePlatform}, ${item.sourceUrl},
           ${item.videoUrl}, ${item.title}, ${item.author},
           0, ${item.phrase}, 'new')
        RETURNING id`;
      candidateId = row.id;
      console.log(`+ ${item.key}: candidato ${candidateId}`);
    }

    const runId = await triggerAssemble(candidateId, item.phrase);
    console.log(`  → run ${runId} disparado; aguardando...`);
    const done = await waitRun(runId);
    console.log(`  ← ${done.status} ${JSON.stringify(done.output ?? {}).slice(0, 200)}`);
  }

  // Fecho: agenda resultante (fuso validado NO SQL — regra do projeto).
  const agenda = await sql`
    SELECT p.format, p.status,
           to_char(p.scheduled_for AT TIME ZONE 'America/Sao_Paulo', 'DD/MM HH24:MI') AS brt
    FROM publications p
    WHERE p.user_id = ${USER_ID}
    ORDER BY p.scheduled_for NULLS LAST`;
  console.log("\nAgenda atual (BRT):");
  for (const r of agenda) console.log(`  ${r.brt ?? "sem horário"}  ${r.format}  ${r.status}`);
} finally {
  await sql.end();
}
