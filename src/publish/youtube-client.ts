// src/publish/youtube-client.ts
//
// Publicação no YOUTUBE SHORTS (v4.2 — M-27) via YouTube Data API v3.
//
// Fluxo: refresh_token (gravado na conexão) → access token efêmero →
// download do MP4 do R2 → upload multipart videos.insert. Shorts = vídeo
// vertical ≤ 3 min com #Shorts no título/descrição (sem endpoint próprio).
//
// Credenciais: GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET (as MESMAS do login
// Google do painel — o fundador adiciona o escopo de upload no consent).
// Tokens NUNCA são logados.

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const UPLOAD_URL =
  "https://www.googleapis.com/upload/youtube/v3/videos?uploadType=multipart&part=snippet,status";

/** M-139 — a API rejeita '<' e '>' em título/descrição (invalidTitle/
 *  invalidDescription). Troca por aspas simples (preserva a leitura). PURA. */
export function sanitizeYouTubeText(text: string): string {
  return text.replace(/[<>]/g, "'");
}

/**
 * Título do Short derivado deterministicamente da legenda.
 *
 * Por que mudou (M-190 / 30/07/2026):
 *   A versão anterior pegava a 1ª linha da legenda e cortava em 86 chars.
 *   O resultado real no canal era "A capacidade das IAs de vídeo em tempo real
 *   está evoluindo rápido! #Shorts" — isso é legenda de Instagram, não título
 *   de YouTube. Títulos de Short devem ser ganchos curtos (30-50 chars ideais).
 *
 * Estratégia (determinística — sem chamar IA):
 *   1. Limpa a legenda e extrai o primeiro parágrafo (antes da 1ª linha em branco).
 *   2. Dentro do parágrafo, encontra a primeira sentença (até `!`, `?`, `.`
 *      ou `…`), descartando reticências vagas que não encerram o pensamento.
 *   3. Se a sentença couber em ≤50 chars, usa ela inteira (gancho curto ideal).
 *   4. Se for maior, corta no LIMITE DE CHARS (não bytes — título não tem
 *      restrição de bytes como a descrição) sem partir palavra no meio, teto 92.
 *   5. Acrescenta " #Shorts" se o resultado total couber no teto do YouTube
 *      (100 chars). O YouTube rejeita títulos vazios, então fallback é "Novo vídeo".
 *
 * Teto real do YouTube: 100 CHARS (contados por codepoint, não bytes; emojis
 * valem 1 char na API mas 2 bytes UTF-16 — usamos .length que conta UTF-16,
 * o que é conservador e nunca estoura na prática com PT-BR).
 */
const SHORT_TITLE_MAX = 100;
const SHORT_TITLE_SUFFIX = " #Shorts";
// Teto do texto base antes de adicionar o sufixo
const SHORT_TITLE_BASE_MAX = SHORT_TITLE_MAX - SHORT_TITLE_SUFFIX.length; // 92

export function buildShortTitle(caption: string | null): string {
  // Extrai o primeiro parágrafo não-vazio (antes de linha em branco dupla)
  const sanitized = sanitizeYouTubeText(caption ?? "");
  const firstParagraph =
    sanitized
      .split(/\n\s*\n/)
      .map((p) => p.replace(/\n/g, " ").trim())
      .find(Boolean) ?? "";

  // Encontra a primeira sentença: corta em `!`, `?` ou `.` (seguido de espaço).
  // `…` (reticências) não encerra pensamento → deliberadamente excluído.
  // Só usa a pontuação se a sentença resultante não for trivialmente curta (>5 chars).
  const sentenceMatch = firstParagraph.match(/^(.+?[!?.])\s/);
  const sentence =
    sentenceMatch && sentenceMatch[1].length > 5
      ? sentenceMatch[1]
      : firstParagraph;

  // Sem nenhum texto útil → fallback
  if (!sentence) return `Novo vídeo${SHORT_TITLE_SUFFIX}`;

  let base: string;
  if (sentence.length <= SHORT_TITLE_BASE_MAX) {
    base = sentence;
  } else {
    // Corta sem partir palavra no meio (retrocede até o último espaço)
    let cut = sentence.slice(0, SHORT_TITLE_BASE_MAX);
    const lastSpace = cut.lastIndexOf(" ");
    if (lastSpace > 0) cut = cut.slice(0, lastSpace);
    base = cut.trimEnd();
  }

  // Acrescenta sufixo somente se couber no teto total
  const withSuffix = `${base}${SHORT_TITLE_SUFFIX}`;
  return withSuffix.length <= SHORT_TITLE_MAX ? withSuffix : base;
}

/**
 * Extrai as hashtags da legenda e as devolve como array de strings sem `#`.
 *
 * Por que: o campo `snippet.tags` da Data API v3 melhora a categorização do
 * vídeo no algoritmo de descoberta. As hashtags já existem na legenda — extraí-
 * las aqui é grátis e determinístico (M-190 / 30/07/2026).
 *
 * Limite: a API aceita até 500 chars SOMADOS de todas as tags. Mantemos as
 * primeiras que couberem. Tags vazias ou puramente numéricas são descartadas
 * (o Studio rejeita e marcaria o vídeo como spam).
 * PURA (exportada para teste).
 */
const TAGS_MAX_TOTAL_CHARS = 500;

export function extractHashtags(text: string): string[] {
  const raw = (text.match(/#([A-Za-zÀ-ÖØ-öø-ÿ0-9_]+)/g) ?? []).map((t) =>
    t.slice(1)
  );
  // Descarta tags puramente numéricas (ex.: #2024 confunde a categorização)
  const filtered = raw.filter((t) => /[A-Za-zÀ-ÖØ-öø-ÿ_]/.test(t));
  const tags: string[] = [];
  let total = 0;
  for (const tag of filtered) {
    if (total + tag.length > TAGS_MAX_TOTAL_CHARS) break;
    tags.push(tag);
    total += tag.length;
  }
  return tags;
}

/** Teto oficial da descrição: 5000 BYTES (não chars). Margem de segurança. */
const DESCRIPTION_MAX_BYTES = 4900;

/**
 * M-139 — descrição do Short: legenda sanitizada + "\n\n#Shorts", cortada por
 * BYTES (o limite oficial é 5000 bytes; o slice antigo contava chars UTF-16 e
 * legenda PT-BR com acento/emoji perto do teto estourava invalidDescription).
 * PURA (exportada p/ teste). Corta no limite de caractere, nunca no meio de
 * um code point (Buffer.byteLength decide, slice progressivo).
 *
 * NOTA sobre "Fonte original: https://x.com/..." na descrição (M-190):
 *   O canal @inteligenciafelix não é verificado, então links na descrição não
 *   são clicáveis (o Studio avisa isso). Mesmo assim, o crédito textual FICA —
 *   a doutrina M-73/M-160 é inegociável: conteúdo de terceiro leva crédito
 *   determinístico. A URL não-clicável ainda identifica a fonte de forma legível
 *   e demonstra boa-fé. Remover a URL e manter apenas "@autor" seria aceitável
 *   editorialmente, mas exigiria mudança na buildSourceCreditBlock (tweet-reel-
 *   caption.ts) que afeta TODAS as plataformas — risco fora do escopo desta
 *   frente. Quando o canal for verificado, os links passarão a ser clicáveis
 *   automaticamente sem precisar de nenhuma mudança aqui.
 */
export function buildShortDescription(caption: string): string {
  const suffix = "\n\n#Shorts";
  const budget = DESCRIPTION_MAX_BYTES - Buffer.byteLength(suffix, "utf8");
  let body = sanitizeYouTubeText(caption);
  const truncated = Buffer.byteLength(body, "utf8") > budget;
  while (body.length > 0 && Buffer.byteLength(body, "utf8") > budget) {
    const overshoot = Buffer.byteLength(body, "utf8") - budget;
    body = body.slice(0, Math.max(0, body.length - Math.ceil(overshoot / 2)));
  }
  if (truncated) {
    // review M-139 — recuo até o último espaço: cortar no meio de uma hashtag
    // publicaria uma tag quebrada (#producaodeconte…). Só recua se o espaço
    // está perto do fim (não desperdiça metade da descrição).
    const lastSpace = body.lastIndexOf(" ");
    if (lastSpace > body.length - 60) body = body.slice(0, lastSpace);
  }
  // O slice pode partir um par substituto (emoji) — remove o high surrogate
  // órfão pra nunca mandar UTF-16 inválido pro JSON do upload.
  body = body.replace(/[\uD800-\uDBFF]$/, "").trimEnd();
  return `${body}${suffix}`;
}

/** Troca o refresh_token por um access token efêmero. */
async function refreshAccessToken(refreshToken: string): Promise<string> {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    throw new Error(
      "YouTube: GOOGLE_CLIENT_ID/GOOGLE_CLIENT_SECRET ausentes no ambiente do motor."
    );
  }
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }),
    signal: AbortSignal.timeout(20_000),
  });
  const data = (await res.json()) as {
    access_token?: string;
    error?: string;
    error_description?: string;
  };
  if (!res.ok || !data.access_token) {
    throw new Error(
      `YouTube: refresh do token falhou (${data.error ?? res.status}) — reconecte o canal. ${data.error_description ?? ""}`.trim()
    );
  }
  return data.access_token;
}

/**
 * Monta o objeto `status` do payload do videos.insert.
 * Exportada para teste (PURA — lê env no momento da chamada).
 *
 * Frente-3 (30/07/2026): inclui containsSyntheticMedia por padrão, com
 * kill-switch por env. Ver comentário inline para o raciocínio completo.
 */
export function buildShortStatus(synthetic = true): {
  privacyStatus: string;
  selfDeclaredMadeForKids: boolean;
  containsSyntheticMedia: boolean;
} {
  return {
    privacyStatus: "public",
    selfDeclaredMadeForKids: false,
    // Frente-3 (30/07/2026) — declaração proativa de conteúdo IA/sintético.
    //
    // Política do YouTube (a partir de 27/05/2026): conteúdo que usa IA para
    // alterar rostos, vozes, eventos reais ou criar cenas que nunca ocorreram
    // DEVE ser declarado. Quem declara proativamente não sofre penalidade de
    // alcance. Quem NÃO declara e é detectado pelo YouTube recebe rotulagem
    // forçada e pode ter distribuição algorítmica reduzida.
    //
    // O canal @inteligenciafelix já acumulou vários Shorts com o aviso
    // "Este vídeo tem um marcador de IA — um rótulo de IA foi aplicado a esse
    // vídeo. Revise a declaração para verificar", prova de que o YouTube
    // detectou e rotulou à força. Esta declaração elimina esse risco.
    //
    // Campo oficial: status.containsSyntheticMedia (boolean, writable em
    // videos.insert e videos.update).
    // Fonte: https://developers.google.com/youtube/v3/docs/videos#status.containsSyntheticMedia
    // Histórico da API: https://developers.google.com/youtube/v3/revision_history
    // (entrada de 30/10/2024 — "identify videos with altered or synthetic content")
    //
    // Kill-switch: YOUTUBE_DISABLE_SYNTHETIC_DECLARATION=true desliga a
    // declaração sem deploy (útil se a API mudar de comportamento ou se
    // o campo começar a causar rejeição em conteúdo não-IA).
    //
    // M-276 (Playbook v1.1, fase sem avatar; RB55s/RB55t): o chamador diz se
    // ESTE Short pede a declaração (`synthetic`; default true = comportamento
    // de antes). Ver youtubeNeedsSyntheticLabel em ai-label.ts.
    containsSyntheticMedia:
      synthetic && process.env.YOUTUBE_DISABLE_SYNTHETIC_DECLARATION !== "true",
  };
}

/**
 * Publica um Short. Retorna o videoId.
 * @param videoUrl URL pública (R2) do MP4 vertical
 * @param caption  legenda completa (vira descrição; 1ª linha vira título)
 * @param refreshToken refresh_token OAuth do canal conectado (decifrado)
 */
export async function publishShort(
  videoUrl: string,
  caption: string,
  refreshToken: string,
  // M-276 — declarar conteúdo sintético neste Short? (default: sim, como antes)
  opts: { synthetic?: boolean } = {}
): Promise<string> {
  const accessToken = await refreshAccessToken(refreshToken);

  // Download do MP4 (limite Shorts/validação local: ~100MB do pipeline).
  const videoRes = await fetch(videoUrl, {
    signal: AbortSignal.timeout(120_000),
  });
  if (!videoRes.ok) {
    throw new Error(`YouTube: download do vídeo falhou (${videoRes.status})`);
  }
  const videoBytes = Buffer.from(await videoRes.arrayBuffer());

  const metadata = {
    snippet: {
      title: buildShortTitle(caption),
      // M-139 — sanitizado ('<'/'>' rejeitam) e cortado por BYTES (teto
      // oficial de 5000 bytes; chars UTF-16 estouravam com acento/emoji).
      description: buildShortDescription(caption),
      // M-190 (30/07/2026): era "22" (People & Blogs). O canal era de
      // tecnologia/IA e a categoria genérica mandava sinal errado ao algoritmo.
      // PORÉM hardcodar "28" (Science & Technology) quebraria clientes de outros
      // nichos (gastronomia, fitness, beleza, etc.) com a categoria igualmente
      // errada — apenas invertendo o problema.
      //
      // Solução: YOUTUBE_CATEGORY_ID no ambiente da instância, default "22"
      // (People & Blogs — neutro; o YouTube aceita qualquer categoria válida e
      // a ausência de categoria não penaliza; categoria errada penaliza mais que
      // a genérica). O fundador seta YOUTUBE_CATEGORY_ID=28 no .env da sua
      // instância (@inteligenciafelix = Science & Technology). Clientes novos
      // recebem o default neutro até configurar o próprio.
      //
      // Categorias comuns: "1"=Film&TV, "10"=Music, "17"=Sports, "22"=People&Blogs,
      // "23"=Comedy, "24"=Entertainment, "26"=HowTo&Style, "27"=Education,
      // "28"=Science&Technology.
      categoryId: process.env.YOUTUBE_CATEGORY_ID ?? "22",
      // M-190: tags extraídas das hashtags da legenda (determinístico,
      // sem custo extra). Melhora a categorização no algoritmo de descoberta.
      tags: extractHashtags(caption),
    },
    status: buildShortStatus(opts.synthetic ?? true),
  };

  // Multipart related: JSON + binário.
  const boundary = `pa-${Date.now().toString(36)}`;
  const head = Buffer.from(
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n` +
      `${JSON.stringify(metadata)}\r\n` +
      `--${boundary}\r\nContent-Type: video/mp4\r\n\r\n`,
    "utf8"
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`, "utf8");
  const body = Buffer.concat([head, videoBytes, tail]);

  const res = await fetch(UPLOAD_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": `multipart/related; boundary=${boundary}`,
      "Content-Length": String(body.length),
    },
    body,
    signal: AbortSignal.timeout(240_000),
  });

  const data = (await res.json()) as {
    id?: string;
    error?: { code?: number; message?: string };
  };
  if (!res.ok || data.error || !data.id) {
    throw new Error(
      `YouTube: upload falhou [${data.error?.code ?? res.status}]: ${data.error?.message ?? "erro desconhecido"}`
    );
  }
  return data.id;
}

// ── M-139 — VERIFICAÇÃO PÓS-PUBLICAÇÃO (Content ID) ─────────────────────
// Caso real (2026-07-15): 2 de 3 Shorts publicados foram BLOQUEADOS no mundo
// todo por claim de Content ID na trilha (regra oficial: Short >60s com
// QUALQUER claim ativa = bloqueio global) e o Postador achava que tinha
// publicado com sucesso. A Data API v3 não expõe a claim em si (Content ID
// API é só pra parceiros CMS), mas o BLOQUEIO aparece indiretamente:
//   • status.uploadStatus='rejected' + rejectionReason='claim'|'copyright';
//   • contentDetails.regionRestriction.allowed = [] (bloqueado em TODO país)
//     ou .blocked cobrindo ~todas as regiões.

interface YouTubeVideoListItem {
  id?: string;
  status?: {
    uploadStatus?: string;
    rejectionReason?: string;
    containsSyntheticMedia?: boolean;
  };
  // Fase 15 (M-271/M-261) — part=statistics na MESMA chamada (custo igual).
  statistics?: { viewCount?: string; likeCount?: string; commentCount?: string };
  contentDetails?: {
    regionRestriction?: { allowed?: string[]; blocked?: string[] };
  };
}

export interface YouTubeComplianceStatus {
  videoId: string;
  blocked: boolean;
  reason: string | null;
  /** Fase 15 — números do vídeo (null quando a API não devolveu). */
  stats?: YouTubeVideoStats | null;
  /**
   * Fase 15 (M-273) — leitura de volta do rótulo de IA
   * (status.containsSyntheticMedia); null = a API não devolveu o campo.
   */
  containsSyntheticMedia?: boolean | null;
}

export interface YouTubeVideoStats {
  views: number | null;
  likes: number | null;
  comments: number | null;
}

const toCount = (v: string | undefined): number | null => {
  if (v === undefined || v === null) return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
};

/**
 * PURA — Fase 15 (M-271/M-261): views, curtidas e comentários do item do
 * videos.list (part=statistics; a API devolve string). null sem o bloco.
 */
export function parseYouTubeStats(
  item: YouTubeVideoListItem
): YouTubeVideoStats | null {
  const st = item.statistics;
  if (!st) return null;
  return {
    views: toCount(st.viewCount),
    likes: toCount(st.likeCount),
    comments: toCount(st.commentCount),
  };
}

/** ~quantos códigos de região cobrem "o mundo todo" (a lista tem ~249). */
const WORLDWIDE_BLOCK_THRESHOLD = 200;

/** PURA — o item do videos.list indica vídeo bloqueado/rejeitado? */
export function parseYouTubeBlockage(
  item: YouTubeVideoListItem
): YouTubeComplianceStatus {
  const videoId = item.id ?? "";
  const upload = item.status?.uploadStatus;
  const rejection = item.status?.rejectionReason;
  if (upload === "rejected") {
    return {
      videoId,
      blocked: true,
      reason: `upload rejeitado pelo YouTube (${rejection ?? "sem motivo"})`,
    };
  }
  const rr = item.contentDetails?.regionRestriction;
  if (rr?.allowed && rr.allowed.length === 0) {
    return {
      videoId,
      blocked: true,
      reason:
        "bloqueado em todos os países (Content ID — provável claim na trilha)",
    };
  }
  if (rr?.blocked && rr.blocked.length >= WORLDWIDE_BLOCK_THRESHOLD) {
    return {
      videoId,
      blocked: true,
      reason: `bloqueado em ${rr.blocked.length} países (Content ID — provável claim na trilha)`,
    };
  }
  return { videoId, blocked: false, reason: null };
}

/**
 * Consulta o status de conformidade de até 50 vídeos numa ÚNICA chamada
 * (videos.list part=status,contentDetails,statistics — 1 unidade de quota;
 * Fase 15: também devolve views/curtidas/comentários e o rótulo de IA). Lança em
 * falha de auth/rede (o chamador isola por conta). Token NUNCA logado.
 */
export async function fetchYouTubeComplianceStatuses(
  videoIds: string[],
  refreshToken: string
): Promise<YouTubeComplianceStatus[]> {
  if (videoIds.length === 0) return [];
  const accessToken = await refreshAccessToken(refreshToken);
  const url =
    `https://www.googleapis.com/youtube/v3/videos` +
    `?part=status,contentDetails,statistics&id=${videoIds.slice(0, 50).join(",")}`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(30_000),
  });
  const data = (await res.json()) as {
    items?: YouTubeVideoListItem[];
    error?: { message?: string };
  };
  if (!res.ok || data.error) {
    throw new Error(
      `YouTube: videos.list falhou (${data.error?.message ?? res.status})`
    );
  }
  const byId = new Map(
    (data.items ?? []).map((i) => [
      i.id ?? "",
      {
        ...parseYouTubeBlockage(i),
        stats: parseYouTubeStats(i),
        containsSyntheticMedia:
          typeof i.status?.containsSyntheticMedia === "boolean"
            ? i.status.containsSyntheticMedia
            : null,
      },
    ])
  );
  // Vídeo que SUMIU da resposta (deletado/privado por enforcement) também é
  // sinal de problema — reportado como bloqueado com motivo próprio.
  return videoIds.slice(0, 50).map(
    (id) =>
      byId.get(id) ?? {
        videoId: id,
        blocked: true,
        reason: "vídeo não encontrado na API (removido ou inacessível)",
      }
  );
}
