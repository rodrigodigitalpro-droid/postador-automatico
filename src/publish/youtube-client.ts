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

/** Título do Short a partir da legenda: 1ª linha, ≤95 chars, com #Shorts. */
export function buildShortTitle(caption: string | null): string {
  const firstLine =
    (caption ?? "").split("\n").map((l) => l.trim()).find(Boolean) ??
    "Novo vídeo";
  const base =
    firstLine.length > 86 ? `${firstLine.slice(0, 85).trimEnd()}…` : firstLine;
  return `${base} #Shorts`;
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
      description: `${caption}\n\n#Shorts`.slice(0, 4900),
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
