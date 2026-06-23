/**
 * tool-image-fetcher.ts — busca o LOGO REAL de uma ferramenta/marca via logo.dev
 * para usar como elemento dos slides quando o post cita ferramentas nomeadas.
 *
 * Por quê: um slide sobre "Canva Magic Studio" merece a cara real do Canva, não
 * um gradiente genérico — valida coerência e qualidade do que é postado (pedido
 * do fundador). Ver [[adaptacao-por-plataforma]] / doutrina de footage real.
 *
 * FONTE PRIMÁRIA = logo.dev (https://img.logo.dev/{domain}). 100% AUTOMÁTICO:
 * só precisa do token publicável LOGO_DEV_TOKEN (env, configurado UMA vez — não
 * é upload por post). Decisão do fundador: um processo automático não pode ficar
 * refém de envios de arquivo. Por isso:
 *   - logo.dev é a fonte padrão (zero trabalho manual recorrente);
 *   - screenshot da homepage e acervo próprio no R2 ficam FORA da sequência
 *     padrão (opcionais, gated, por último) — implementados depois se desejado.
 *
 * Contrato: retorna Buffer (PNG) ou `null` em QUALQUER falha (sem token, domínio
 * inválido, 404 = marca desconhecida, rede). NUNCA lança — o chamador cai
 * graciosamente para a cadeia atual (IA → Pixabay → gradiente).
 */

const LOGO_DEV_BASE = "https://img.logo.dev";

/** Logo real habilitado? Depende só do token publicável (config 1x). */
export function toolImageEnabled(): boolean {
  return !!process.env.LOGO_DEV_TOKEN;
}

/**
 * Normaliza um domínio bruto ("https://www.Canva.com/br", "canva.com") para a
 * forma que o logo.dev espera ("canva.com"). Retorna null se não parecer um
 * domínio plausível (evita chamar a API com lixo). PURA.
 */
export function sanitizeDomain(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const d = raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .replace(/\/.*$/, "")
    .replace(/\s+/g, "");
  // domínio plausível: rótulos + TLD de >=2 letras, sem espaços.
  return /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(d) ? d : null;
}

/**
 * Busca o logo PNG de uma marca pelo DOMÍNIO oficial (caminho confiável — por
 * nome o logo.dev pode trazer a marca errada). `fallback=404` faz domínios
 * desconhecidos retornarem 404 → tratamos como "sem logo" e caímos no fallback.
 *
 * @param domain domínio oficial da ferramenta (ex.: "canva.com").
 * @returns Buffer PNG do logo, ou null (fallback gracioso).
 */
export async function fetchToolLogo(
  domain: string | null | undefined
): Promise<Buffer | null> {
  const token = process.env.LOGO_DEV_TOKEN;
  if (!token) return null;
  const clean = sanitizeDomain(domain);
  if (!clean) return null;

  try {
    const url =
      `${LOGO_DEV_BASE}/${encodeURIComponent(clean)}` +
      `?token=${encodeURIComponent(token)}` +
      `&format=png&size=512&retina=true&fallback=404`;
    const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) return null; // 404 (marca desconhecida) / erro → sem logo
    const buf = Buffer.from(await res.arrayBuffer());
    return buf.length > 0 ? buf : null;
  } catch {
    return null;
  }
}

const MICROLINK_BASE = "https://api.microlink.io/";

/**
 * Screenshot da homepage habilitado? AUTOMÁTICO (sem upload), mas o free tier do
 * Microlink é ~50/dia — então fica GATED por TOOL_SCREENSHOT (default off) p/ o
 * fundador ligar quando quiser. Ausente/off → o slide usa logo+gradiente/IA.
 */
export function toolScreenshotEnabled(): boolean {
  return ["on", "1", "true", "yes"].includes(
    (process.env.TOOL_SCREENSHOT ?? "off").toLowerCase()
  );
}

/**
 * Busca um SCREENSHOT da homepage OFICIAL da ferramenta (Microlink) para usar
 * como FUNDO do slide — mostra a UI real e atualizada ("a ferramenta em uso").
 * 100% automático (sem upload). Free tier ~50/dia → gated por TOOL_SCREENSHOT +
 * fallback null (cai p/ IA/gradiente). MICROLINK_API_KEY é opcional (free não
 * exige; com key sobe o limite). NUNCA lança.
 *
 * @param domain domínio oficial da ferramenta (ex.: "canva.com").
 * @returns Buffer PNG do screenshot, ou null (fallback gracioso).
 */
export async function fetchToolScreenshot(
  domain: string | null | undefined,
  opts?: { vertical?: boolean }
): Promise<Buffer | null> {
  if (!toolScreenshotEnabled()) return null;
  const clean = sanitizeDomain(domain);
  if (!clean) return null;

  try {
    const target = encodeURIComponent(`https://${clean}`);
    const apiKey = process.env.MICROLINK_API_KEY;
    // vertical=true → viewport MOBILE retrato: encaixa no 9:16 do reel e mostra a
    // UI mobile real da ferramenta. Default = desktop (fundo de slide/carrossel).
    const vp = opts?.vertical
      ? "&viewport.isMobile=true&viewport.width=412&viewport.height=915"
      : "";
    const api = `${MICROLINK_BASE}?url=${target}&screenshot=true&meta=false${vp}`;
    const res = await fetch(api, {
      headers: apiKey ? { "x-api-key": apiKey } : {},
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      status?: string;
      data?: { screenshot?: { url?: string } };
    };
    const shotUrl = data?.data?.screenshot?.url;
    if (data.status !== "success" || !shotUrl) return null;

    const img = await fetch(shotUrl, { signal: AbortSignal.timeout(30_000) });
    if (!img.ok) return null;
    const buf = Buffer.from(await img.arrayBuffer());
    return buf.length > 0 ? buf : null;
  } catch {
    return null;
  }
}
