/**
 * conferir-imagem — P-0009/T-04, etapa 2 (Playbook §8.13.0, §8.13.13,
 * §8.18.8, §8.18.10): a conferência do carrossel pelo relatório por elemento.
 * PURO.
 *
 * Duas classes (§8.13.0):
 *   - `bloqueia`: regra da Identidade, da lei ou da plataforma, a F02 e a
 *     lista P. O robô encurta o texto e monta de novo; se ainda falhar, o
 *     post não sai (nunca espreme nem corta).
 *   - `hipotese`: regra marcada [HIPÓTESE] (número de slides, limites de
 *     palavras e de linhas, C01, C04, tolerâncias). Monta de novo 1 vez; se
 *     ainda falhar, sai marcado para o loop.
 *
 * Fora da conta das cores: a captura (é a página real, as cores dela não são
 * da marca). Tolerância de posição: ±2 px [HIPÓTESE].
 */
import type { ElementoRelatorio, RelatorioSlide } from "../media/brand-carousel.js";
import { AREA_SEGURA } from "../media/brand-carousel.js";
import { FAIXA_SLIDES_DEMO, TETO_ITENS_CARROSSEL } from "./carrossel-demo.js";

export interface ResultadoImagem {
  bloqueia: string[];
  hipotese: string[];
}

const TOL = 2;
const FONTES_OK = ["Bricolage Grotesque", "IBM Plex Sans", "IBM Plex Mono"];
/** elementos de texto (vão para a área segura, o tamanho mínimo e a fonte) */
const TEXTO = new Set(["gancho", "titulo", "texto", "cta", "credito", "pe", "selo-deslize", "chip-nome", "chip-arroba", "tag-ia"]);
const CAIXA_ALTA_OK = new Set(["selo-deslize", "selo-publi", "carimbo", "tag-ia"]);

function dentroDaArea(e: ElementoRelatorio): boolean {
  return (
    e.x0 >= AREA_SEGURA.x0 - TOL && e.x1 <= AREA_SEGURA.x1 + TOL && e.y0 >= AREA_SEGURA.y0 - TOL && e.y1 <= AREA_SEGURA.y1 + TOL
  );
}

function cruza(a: ElementoRelatorio, b: ElementoRelatorio): boolean {
  return a.x0 < b.x1 - TOL && b.x0 < a.x1 - TOL && a.y0 < b.y1 - TOL && b.y0 < a.y1 - TOL;
}

/** A conferência de um slide. PURO. */
export function conferirSlide(s: RelatorioSlide, total: number): ResultadoImagem {
  const r: ResultadoImagem = { bloqueia: [], hipotese: [] };
  const p = `slide ${s.indice}`;
  const els = s.elementos;
  const textos = els.filter((e) => TEXTO.has(e.k));

  // P02 — o chip, igual e no mesmo lugar (x 80 a 520, y 72 a 176)
  const chip = els.find((e) => e.k === "chip");
  if (!chip) r.bloqueia.push(`P02 ${p}: sem o chip`);
  else if (Math.abs(chip.x0 - 80) > TOL || Math.abs(chip.y0 - 72) > TOL || Math.abs(chip.y1 - 176) > TOL || chip.x1 > 520 + TOL) {
    r.bloqueia.push(`P02 ${p}: chip fora do lugar (${chip.x0},${chip.y0} a ${chip.x1},${chip.y1})`);
  }
  if (!els.some((e) => e.k === "tag-ia")) r.bloqueia.push(`G02 ${p}: chip sem a tag "IA"`);

  // P01 — texto, selo e cartão na área segura
  for (const e of [...textos, ...els.filter((x) => x.k === "cartao")]) {
    if (!dentroDaArea(e)) r.bloqueia.push(`P01 ${p}: ${e.k} fora da área segura (${e.x0},${e.y0} a ${e.x1},${e.y1})`);
  }
  // texto cortado: o robô encurta, nunca espreme nem corta (§8.13.0)
  for (const e of textos) if (e.transborda) r.bloqueia.push(`§8.13.0 ${p}: ${e.k} não cabe na caixa (encurtar)`);

  // P13 — fonte e tamanho (a tag "IA" tem a exceção registrada da G10)
  for (const e of textos) {
    if (!FONTES_OK.some((f) => e.fonte.startsWith(f))) r.bloqueia.push(`P13 ${p}: ${e.k} em fonte fora da Identidade (${e.fonte})`);
    if (e.k !== "tag-ia" && e.tamanhoPx < 20) r.bloqueia.push(`P13 ${p}: ${e.k} com ${e.tamanhoPx} px (mínimo 20)`);
  }
  const precisa = ["Bricolage Grotesque", "IBM Plex Sans", "IBM Plex Mono"];
  for (const f of precisa) {
    if (!s.fontesCarregadas.some((c) => c.startsWith(f))) r.bloqueia.push(`P13 ${p}: a fonte ${f} não carregou (fonte de reserva)`);
  }

  // P03 e P04 — Claro e Âmbar fora do lugar
  if (s.corForaDoLugar.claro > 0) r.bloqueia.push(`P03 ${p}: ${s.corForaDoLugar.claro} px de Claro fora do chip`);
  if (s.corForaDoLugar.ambar > 0) r.bloqueia.push(`P04 ${p}: ${s.corForaDoLugar.ambar} px de Âmbar fora do selo de dinheiro`);

  // P11 / G11 — caixa alta só nos selos
  for (const e of textos) {
    if (CAIXA_ALTA_OK.has(e.k)) continue;
    const gritos = (e.texto.match(/\b[A-ZÁÉÍÓÚÂÊÔÃÕÇ]{5,}\b/g) ?? []).filter((w) => !/^(HTTPS?|PDF|HTML)$/.test(w));
    if (gritos.length) r.bloqueia.push(`P11 ${p}: caixa alta fora dos selos (${gritos.join(", ")})`);
  }
  // P12 — numeração de slide
  if (textos.some((e) => /^\s*\d+\s*\/\s*\d+\s*$/.test(e.texto))) r.bloqueia.push(`P12 ${p}: numeração de slide`);

  // F01, F02, F03, G14, P06 — o cartão
  const cartoes = els.filter((e) => e.k === "cartao");
  const capturas = els.filter((e) => e.k === "captura");
  for (const c of cartoes) {
    if (!c.capturaUrl || !c.capturaEm) r.bloqueia.push(`F02 ${p}: cartão sem captura_url e captura_em`);
    const pe = els.filter((e) => e.k === "pe" && e.y0 >= c.y0 && e.y1 <= c.y1 + TOL);
    if (!pe.some((e) => /lido em \d{2}\/\d{2}\/\d{4}/.test(e.texto))) r.bloqueia.push(`F01 ${p}: cartão sem "lido em DD/MM/AAAA"`);
    if (!pe.some((e) => /^https?:\/\//.test(e.texto))) r.bloqueia.push(`F01 ${p}: cartão sem a URL no pé`);
    if (pe.length && Math.max(...pe.map((e) => e.y1)) - Math.min(...pe.map((e) => e.y0)) > 120 + TOL) {
      r.bloqueia.push(`F01 ${p}: pé do cartão com mais de 120 px`);
    }
    // volta 2 do Revisor: nenhuma linha de texto cortada pela borda do recorte
    if (c.textoPartido && c.textoPartido > 0) r.bloqueia.push(`F01 ${p}: o recorte corta ${c.textoPartido} linha(s) de texto na borda`);
    // o texto da captura também respeita o mínimo de 20 px (ID §4)
    if (c.menorCss && c.escala && c.densidade) {
      const arte = c.menorCss * c.densidade * c.escala;
      if (arte < 20) r.bloqueia.push(`ID §4 ${p}: o menor texto da captura fica com ${arte.toFixed(1)} px (mínimo 20)`);
      if (c.escala > 1.001) r.bloqueia.push(`${p}: captura ampliada além da densidade (borra)`);
    }
  }
  for (const cap of capturas) {
    for (const e of textos) if (cruza(e, cap)) r.bloqueia.push(`G14 ${p}: ${e.k} por cima da captura`);
  }
  for (const sub of els.filter((e) => e.k === "sublinhado")) {
    if (!sub.alvo) {
      r.bloqueia.push(`F03 ${p}: sublinhado sem a caixa do trecho`);
      continue;
    }
    if (!capturas.some((cap) => sub.x0 >= cap.x0 - TOL && sub.x1 <= cap.x1 + TOL && sub.y0 >= cap.y0 - TOL && sub.y1 <= cap.y1 + TOL)) {
      r.bloqueia.push(`F03 ${p}: sublinhado fora da captura`);
    }
    const [ax0, ay, ax1] = sub.alvo;
    const desvio = Math.max(Math.abs(sub.x0 - ax0), Math.abs(sub.x1 - ax1), Math.abs(sub.y0 - ay));
    if (desvio > TOL) r.bloqueia.push(`F03 ${p}: sublinhado ${desvio.toFixed(1)} px fora da caixa do trecho`);
    if (Math.abs(sub.y1 - sub.y0 - 6) > 1) r.bloqueia.push(`F03 ${p}: sublinhado sem 6 px`);
  }

  // por layout
  if (s.layout === "capa") {
    if (!cartoes.length) r.bloqueia.push(`F02 ${p}: capa sem prova`);
    const g = els.find((e) => e.k === "gancho");
    if (!g) r.bloqueia.push(`${p}: capa sem gancho`);
    else {
      if (g.linhas > 4) r.bloqueia.push(`ID §4 ${p}: gancho com ${g.linhas} linhas (máximo 4)`);
      if (g.linhas < 2) r.hipotese.push(`C01 ${p}: gancho com ${g.linhas} linha (padrão 2 a 3)`);
      // volta 2 do Revisor: 4 linhas é o teto; o motor reescreve 1 vez e, se ficar, sai marcado
      if (g.linhas === 4) r.hipotese.push(`C01 ${p}: gancho com 4 linhas (padrão 2 a 3); encurte o gancho`);
      if (Math.abs(g.y1 - 1190) > TOL) r.bloqueia.push(`§8.13.4 ${p}: a base do gancho não está em 1190 (${g.y1})`);
      if (g.y0 < 822 - TOL) r.hipotese.push(`C01 ${p}: topo do gancho acima de 822 (${g.y0})`);
      const linhas = g.texto.split(/\n/).map((l) => l.trim()).filter(Boolean);
      const longas = linhas.filter((l) => l.length > 24);
      if (longas.length) r.hipotese.push(`C01 ${p}: linha do gancho com mais de 24 caracteres (${longas.join(" | ")})`);
      if (g.palavras > 14) r.hipotese.push(`C01 ${p}: gancho com ${g.palavras} palavras (até 14)`);
      if (g.tamanhoPx !== 92) r.bloqueia.push(`ID §4 ${p}: gancho com ${g.tamanhoPx} px (92)`);
      for (const c of cartoes) if (c.y1 > g.y0 - 16 + TOL) r.bloqueia.push(`G15 ${p}: cartão a menos de 16 px do gancho`);
    }
    if (!els.some((e) => e.k === "credito")) r.bloqueia.push(`§8.13.4 ${p}: capa Demo sem o crédito`);
    if (!els.some((e) => e.k === "selo-deslize")) r.hipotese.push(`C04 ${p}: capa sem o selo de deslize`);
  }
  if (s.layout === "L1" || s.layout === "L3" || s.layout === "L6") {
    const t = els.find((e) => e.k === "titulo");
    if (!t) r.bloqueia.push(`${p}: sem título`);
    else {
      if (t.linhas > 2) r.bloqueia.push(`ID §4 ${p}: título com ${t.linhas} linhas (1 a 2)`);
      if (t.palavras > 10 && s.layout !== "L6") r.hipotese.push(`§8.13.5 ${p}: título com ${t.palavras} palavras (até 10)`);
    }
  }
  if (s.layout === "L1") {
    const t = els.find((e) => e.k === "texto");
    if (t && t.palavras > 45) r.bloqueia.push(`ID §4 ${p}: texto com ${t.palavras} palavras (até 45)`);
  }
  if (s.layout === "L3") {
    if (!cartoes.length) r.bloqueia.push(`F02 ${p}: L3 sem captura`);
    if (els.some((e) => e.k === "texto")) r.bloqueia.push(`§8.13.5 ${p}: L3 com texto corrido`);
  }
  if (s.layout === "L6") {
    const t = els.find((e) => e.k === "texto");
    if (t && t.palavras > 35) r.hipotese.push(`§8.13.8 ${p}: texto final com ${t.palavras} palavras (até 35)`);
    const cta = els.find((e) => e.k === "cta");
    if (!cta) r.bloqueia.push(`P17 ${p}: slide final sem o CTA`);
    else if (cta.palavras > 6) r.hipotese.push(`§8.13.8 ${p}: CTA com ${cta.palavras} palavras (até 6)`);
    if (s.indice !== total) r.bloqueia.push(`P17 ${p}: slide depois do final`);
  }
  if (s.layout !== "capa" && els.some((e) => e.k === "selo-deslize")) r.bloqueia.push(`§8.13.10 ${p}: selo de deslize fora da capa`);
  return r;
}

/** A conferência do carrossel inteiro. PURO. */
export function conferirImagem(slides: readonly RelatorioSlide[]): ResultadoImagem {
  const r: ResultadoImagem = { bloqueia: [], hipotese: [] };
  const n = slides.length;
  if (n === 0) return { bloqueia: ["carrossel sem slides"], hipotese: [] };
  if (slides[0].layout !== "capa") r.bloqueia.push("§8.13.3: o 1º slide não é a capa com prova");
  if (slides[n - 1].layout !== "L6") r.bloqueia.push("P17: o último slide não é o final (L6)");
  if (slides.filter((s) => s.layout === "L6").length !== 1) r.bloqueia.push("P17: mais de um slide final");
  if (n > TETO_ITENS_CARROSSEL) r.bloqueia.push(`plataforma: ${n} slides (teto de ${TETO_ITENS_CARROSSEL} até confirmar)`);
  if (n < FAIXA_SLIDES_DEMO.minimo || n > FAIXA_SLIDES_DEMO.maximo) {
    r.hipotese.push(`§8.13.2: ${n} slides (faixa da Demo de uma ferramenta, ${FAIXA_SLIDES_DEMO.minimo} a ${FAIXA_SLIDES_DEMO.maximo})`);
  }
  for (const s of slides) {
    const c = conferirSlide(s, n);
    r.bloqueia.push(...c.bloqueia);
    r.hipotese.push(...c.hipotese);
  }
  return r;
}
