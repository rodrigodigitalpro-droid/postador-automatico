/**
 * Busca uma faixa de musica de fundo royalty-free do Pixabay.
 * Per D-12: busca por humor/genero conforme nicho.
 */

const NICHE_QUERIES: Record<string, string> = {
  saude: "motivational calm wellness",
  emagrecimento: "motivational calm wellness",
  health: "motivational calm wellness",
  negocios: "corporate motivational",
  empreendedorismo: "corporate motivational",
  business: "corporate motivational",
};

const DEFAULT_QUERY = "motivational background";

export async function fetchBackgroundMusic(
  niche: string
): Promise<Buffer | null> {
  const apiKey = process.env.PIXABAY_API_KEY;
  if (!apiKey) {
    console.warn(
      "[music-fetcher] PIXABAY_API_KEY nao configurada — video sem musica de fundo"
    );
    return null;
  }

  const query = NICHE_QUERIES[niche.toLowerCase()] || DEFAULT_QUERY;
  const url = `https://pixabay.com/api/?key=${encodeURIComponent(apiKey)}&media_type=music&q=${encodeURIComponent(query)}&per_page=5`;

  try {
    // Timeout (M-11): sem ele, rede lenta segura a task até o maxDuration.
    const response = await fetch(url, { signal: AbortSignal.timeout(15_000) });
    if (!response.ok) {
      console.warn(`[music-fetcher] Pixabay API retornou ${response.status}`);
      return null;
    }

    const data = (await response.json()) as {
      hits: Array<{ audio: string }>;
    };

    if (!data.hits || data.hits.length === 0) {
      console.warn("[music-fetcher] Nenhuma musica encontrada no Pixabay");
      return null;
    }

    // Selecionar faixa aleatoria entre os resultados
    const randomIndex = Math.floor(Math.random() * data.hits.length);
    const audioUrl = data.hits[randomIndex].audio;

    const audioResponse = await fetch(audioUrl, {
      signal: AbortSignal.timeout(30_000),
    });
    if (!audioResponse.ok) {
      console.warn(
        `[music-fetcher] Download de musica falhou: ${audioResponse.status}`
      );
      return null;
    }

    const arrayBuffer = await audioResponse.arrayBuffer();
    return Buffer.from(arrayBuffer);
  } catch (error) {
    console.warn(`[music-fetcher] Erro ao buscar musica: ${error}`);
    return null;
  }
}
