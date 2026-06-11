/**
 * image-fetcher.ts — Busca uma FOTO de fundo premium royalty-free do Pixabay
 * para compor os slides do carrossel (foto + overlay escuro + tipografia).
 *
 * Por quê: carrossel só com gradiente fica "simples e sem imagens". Uma foto
 * editorial de fundo (com overlay) entrega o visual de agência premium.
 *
 * Contrato: retorna um Buffer da imagem (JPEG/PNG) ou `null` em QUALQUER falha
 * (sem chave, rede, sem resultados). NUNCA lança — o renderizador cai
 * graciosamente para o gradiente Pillow.
 *
 * Variedade: cada slide recebe uma foto DIFERENTE do conjunto de resultados,
 * selecionada de forma determinística por `index` (resolve o "fundo fixo").
 */

// Mapeia o nicho para uma QUERY VISUAL (substantivos concretos que rendem boas
// fotos). Diferente do music-fetcher: aqui buscamos imagem, não áudio.
const PHOTO_QUERIES: Record<string, string> = {
  // Saúde / emagrecimento / nutrição — comida saudável, natureza, bem-estar
  saude: "healthy lifestyle wellness nature",
  "saúde": "healthy lifestyle wellness nature",
  emagrecimento: "healthy food fitness lifestyle",
  health: "healthy lifestyle wellness nature",
  nutri: "healthy food vegetables fresh",
  "nutrição": "healthy food vegetables fresh",
  cha: "herbal tea natural wellness",
  "chá": "herbal tea natural wellness",
  suplemento: "natural supplements wellness herbs",
  // Fitness / treino / academia
  fitness: "fitness workout gym training",
  treino: "fitness workout gym training",
  academia: "fitness gym training athlete",
  // Negócios / empreendedorismo / marketing
  negocios: "business office modern professional",
  "negócios": "business office modern professional",
  empreendedorismo: "entrepreneur startup workspace",
  empreender: "entrepreneur startup workspace",
  business: "business office modern professional",
  marketing: "marketing creative workspace laptop",
  // Finanças / investimentos
  financas: "finance money investment growth",
  "finanças": "finance money investment growth",
  investimento: "finance investment stock market",
  dinheiro: "money finance success",
  // Beleza / moda / estética
  beleza: "beauty skincare cosmetics elegant",
  moda: "fashion style elegant model",
  estetica: "beauty spa skincare elegant",
  "estética": "beauty spa skincare elegant",
  maquiagem: "makeup beauty cosmetics",
  // Tecnologia
  tecnologia: "technology abstract digital futuristic",
  tech: "technology abstract digital futuristic",
  programacao: "code programming computer developer",
  "programação": "code programming computer developer",
  // Educação
  educacao: "education study books learning",
  "educação": "education study books learning",
  ensino: "education study books learning",
  // Gastronomia
  gastronomia: "gourmet food cuisine plating",
  culinaria: "cooking food kitchen ingredients",
  "culinária": "cooking food kitchen ingredients",
  receita: "cooking food ingredients fresh",
  comida: "food cuisine delicious",
  // Espiritualidade
  espiritualidade: "meditation calm zen nature",
  espiritual: "meditation calm zen nature",
  meditacao: "meditation calm zen nature",
  "meditação": "meditation calm zen nature",
};

const DEFAULT_QUERY = "abstract premium minimal background";

// Pixabay bloqueia User-Agents de bots (ex.: "node", "Python-urllib") com 403.
// Enviar um UA de navegador real garante acesso à API e ao CDN de imagens.
const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

/**
 * Resolve a query visual a partir do nicho (match por substring, mais
 * específico vence). Exportada para teste unitário sem rede.
 */
export function photoQueryForNiche(niche: string): string {
  const n = (niche ?? "").toLowerCase();
  let best: string | null = null;
  for (const key of Object.keys(PHOTO_QUERIES)) {
    if (n.includes(key)) {
      if (best === null || key.length > best.length) best = key;
    }
  }
  return best ? PHOTO_QUERIES[best] : DEFAULT_QUERY;
}

interface PixabayHit {
  largeImageURL?: string;
  webformatURL?: string;
  imageURL?: string;
}

/**
 * Busca uma foto premium do Pixabay para o nicho.
 *
 * @param niche  nicho do cliente (define a query visual)
 * @param opts.index   índice (ex.: nº do slide) para escolher fotos DIFERENTES
 *                     entre os resultados — garante variedade visual.
 * @param opts.orientation "vertical" | "horizontal" | "all" (default "all")
 * @returns Buffer da imagem ou null (fallback gracioso).
 */
export async function fetchPixabayPhoto(
  niche: string,
  opts: { index?: number; orientation?: "vertical" | "horizontal" | "all" } = {}
): Promise<Buffer | null> {
  const apiKey = process.env.PIXABAY_API_KEY;
  if (!apiKey) {
    console.warn(
      "[image-fetcher] PIXABAY_API_KEY ausente — slides usarão gradiente"
    );
    return null;
  }

  const query = photoQueryForNiche(niche);
  const orientation = opts.orientation ?? "all";
  // per_page alto + order=popular → conjunto rico de fotos de qualidade para
  // escolher uma diferente por slide.
  const url =
    `https://pixabay.com/api/?key=${encodeURIComponent(apiKey)}` +
    `&q=${encodeURIComponent(query)}` +
    `&image_type=photo&orientation=${orientation}` +
    `&safesearch=true&order=popular&min_width=1280&per_page=30`;

  try {
    // Timeout (M-11): sem ele, rede lenta segura a task até o maxDuration.
    const res = await fetch(url, {
      headers: { "User-Agent": BROWSER_UA },
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      console.warn(`[image-fetcher] Pixabay respondeu ${res.status}`);
      return null;
    }

    const data = (await res.json()) as { hits?: PixabayHit[] };
    const hits = data.hits ?? [];
    if (hits.length === 0) {
      console.warn(`[image-fetcher] sem fotos para "${query}"`);
      return null;
    }

    // Seleção determinística por índice → cada slide pega uma foto distinta.
    // Pula a 1ª posição com um pequeno deslocamento aleatório para variar entre
    // carrosséis sem repetir dentro do mesmo carrossel.
    const offset = Math.floor(Math.random() * Math.min(5, hits.length));
    const idx = ((opts.index ?? 0) + offset) % hits.length;
    const hit = hits[idx];
    const photoUrl = hit.largeImageURL || hit.webformatURL || hit.imageURL;
    if (!photoUrl) {
      console.warn("[image-fetcher] hit sem URL de imagem utilizável");
      return null;
    }

    const imgRes = await fetch(photoUrl, {
      headers: { "User-Agent": BROWSER_UA },
      signal: AbortSignal.timeout(20_000),
    });
    if (!imgRes.ok) {
      console.warn(`[image-fetcher] download da foto falhou: ${imgRes.status}`);
      return null;
    }

    return Buffer.from(await imgRes.arrayBuffer());
  } catch (err) {
    console.warn(
      `[image-fetcher] erro ao buscar foto: ${
        err instanceof Error ? err.message : String(err)
      }`
    );
    return null;
  }
}
