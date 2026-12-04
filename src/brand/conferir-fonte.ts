/**
 * conferir-fonte — P-0009/T-02 (Playbook §8.18.6, RB04, RB47): todo número do
 * texto do post tem de estar no texto da página oficial capturada no mesmo
 * dia. Sem isso, o post não sai e a pauta troca. PURO.
 */

/** As formas em que um número pode aparecer na página ("10 mil" = 10000, 10,000, 10.000, 10K). */
function formas(n: number): string[] {
  const s = String(n);
  const out = new Set<string>([s]);
  if (n >= 1000) {
    out.add(n.toLocaleString("en-US"));
    out.add(n.toLocaleString("de-DE"));
    if (n % 1000 === 0) {
      out.add(`${n / 1000}k`);
      out.add(`${n / 1000} mil`);
    }
  }
  return [...out];
}

/** Os números do texto (sem os que estão dentro de URL), já normalizados. */
export function numerosDoTexto(texto: string): number[] {
  const semUrl = texto.replace(/https?:\/\/\S+/gi, " ");
  const out: number[] = [];
  const re = /(\d{1,3}(?:[.,]\d{3})+|\d+)(\s*mil\b)?/gi;
  for (const m of semUrl.matchAll(re)) {
    let n = Number(m[1].replace(/[.,]/g, ""));
    if (m[2]) n *= 1000;
    if (Number.isFinite(n)) out.push(n);
  }
  return out;
}

/**
 * Confere os números. Devolve `ok` e os que faltam na página. A página é
 * comparada sem caixa e com os espaços normalizados.
 */
export function numeroNaFonte(texto: string, textoDaPagina: string): { ok: boolean; faltando: number[] } {
  const pagina = ` ${textoDaPagina.toLowerCase().replace(/\s+/g, " ")} `;
  const faltando: number[] = [];
  for (const n of numerosDoTexto(texto)) {
    const achou = formas(n).some((f) => {
      const alvo = f.toLowerCase();
      // número inteiro, não pedaço de outro ("50" não casa "150")
      const re = new RegExp(`(^|[^0-9.,])${alvo.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^0-9]|$)`);
      return re.test(pagina);
    });
    if (!achou) faltando.push(n);
  }
  return { ok: faltando.length === 0, faltando };
}
