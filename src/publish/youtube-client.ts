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

/** Título do Short a partir da legenda: 1ª linha, ≤95 chars, com #Shorts. */
export function buildShortTitle(caption: string | null): string {
  const firstLine =
    sanitizeYouTubeText(caption ?? "")
      .split("\n")
      .map((l) => l.trim())
      .find(Boolean) ?? "Novo vídeo";
  const base =
    firstLine.length > 86 ? `${firstLine.slice(0, 85).trimEnd()}…` : firstLine;
  return `${base} #Shorts`;
}

/** Teto oficial da descrição: 5000 BYTES (não chars). Margem de segurança. */
const DESCRIPTION_MAX_BYTES = 4900;

/**
 * M-139 — descrição do Short: legenda sanitizada + "\n\n#Shorts", cortada por
 * BYTES (o limite oficial é 5000 bytes; o slice antigo contava chars UTF-16 e
 * legenda PT-BR com acento/emoji perto do teto estourava invalidDescription).
 * PURA (exportada p/ teste). Corta no limite de caractere, nunca no meio de
 * um code point (Buffer.byteLength decide, slice progressivo).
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
 * Publica um Short. Retorna o videoId.
 * @param videoUrl URL pública (R2) do MP4 vertical
 * @param caption  legenda completa (vira descrição; 1ª linha vira título)
 * @param refreshToken refresh_token OAuth do canal conectado (decifrado)
 */
export async function publishShort(
  videoUrl: string,
  caption: string,
  refreshToken: string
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
      categoryId: "22", // People & Blogs (neutra)
    },
    status: {
      privacyStatus: "public",
      selfDeclaredMadeForKids: false,
    },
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
  status?: { uploadStatus?: string; rejectionReason?: string };
  contentDetails?: {
    regionRestriction?: { allowed?: string[]; blocked?: string[] };
  };
}

export interface YouTubeComplianceStatus {
  videoId: string;
  blocked: boolean;
  reason: string | null;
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
 * (videos.list part=status,contentDetails — 1 unidade de quota). Lança em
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
    `?part=status,contentDetails&id=${videoIds.slice(0, 50).join(",")}`;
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
    (data.items ?? []).map((i) => [i.id ?? "", parseYouTubeBlockage(i)])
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
