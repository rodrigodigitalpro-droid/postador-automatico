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
