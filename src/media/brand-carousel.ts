/**
 * brand-carousel — P-0009/T-04, etapa 2 (Playbook §8.18.8, §8.13, Identidade
 * §3 a §6, §9, §11.2): o renderizador PRÓPRIO do carrossel 4:5 da marca. NÃO
 * usa o `carousel-task`, foto de banco nem o slide de fonte sintético.
 *
 *   - HTML no mesmo Chrome do reel (resolveChromePath), 1080×1350, JPEG ≥ 90;
 *   - chip (G02), fundo Tinta liso (G04), fontes da Identidade embutidas
 *     (G09; OFL, em `fontes-marca/`), selo DESLIZE na capa sem #publi (C04);
 *   - cartão Papel com a captura real, filete de 2 px, URL e "lido em" no pé,
 *     sublinhado Verde-tinta de 6 px SOB a caixa do trecho (F01, F03), sem
 *     cantos (F06) e nada de texto por cima (G14);
 *   - o relatório por elemento (§8.13.0) sai de `page.evaluate` sobre o
 *     próprio HTML: caixa, fonte, peso, tamanho, cores, palavras, linhas,
 *     transbordo e, no cartão, `captura_url` e `captura_em`.
 *
 * `htmlDoSlide` é PURO (testável); `renderizarCarrossel` abre o Chrome.
 */
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { resolveChromePath } from "./anim-reel-builder.js";
import type { SlideCarrossel } from "../brand/carrossel-demo.js";
import type { Recorte } from "./page-capture.js";

export const COR = {
  tinta: "#0B0D10",
  grafite: "#1A1F26",
  papel: "#F5F2EA",
  prata: "#A9B0BA",
  claro: "#A6F25C",
  verdeTinta: "#1E6B3E",
  ambar: "#FFB31A",
  pedra: "#4A5260",
  filete: "#D9D4C7",
} as const;

export const W = 1080;
export const H = 1350;
/** área segura 4:5 (G01; Identidade §5) */
export const AREA_SEGURA = { x0: 80, y0: 72, x1: 1000, y1: 1278 } as const;

/**
 * As fontes e o avatar do chip moram no repositório; no Trigger.dev, viajam
 * pelo `additionalFiles` do trigger.config.ts, com o mesmo caminho a partir
 * da raiz (o cwd do processo).
 */
export const PASTA_FONTES = join(process.cwd(), "src", "media", "fontes-marca");
export const AVATAR_DO_CHIP = join(process.cwd(), "src", "media", "marca-assets", "chip-avatar.png");
export const FONTES_MARCA: Array<{ arquivo: string; familia: string; peso: string; estilo: string }> = [
  { arquivo: "BricolageGrotesque-var.woff2", familia: "Bricolage Grotesque", peso: "200 800", estilo: "normal" },
  { arquivo: "IBMPlexSans-400.woff2", familia: "IBM Plex Sans", peso: "400", estilo: "normal" },
  { arquivo: "IBMPlexSans-700.woff2", familia: "IBM Plex Sans", peso: "700", estilo: "normal" },
  { arquivo: "IBMPlexMono-500.woff2", familia: "IBM Plex Mono", peso: "500", estilo: "normal" },
  { arquivo: "IBMPlexMono-700.woff2", familia: "IBM Plex Mono", peso: "700", estilo: "normal" },
  { arquivo: "IBMPlexMono-400italic.woff2", familia: "IBM Plex Mono", peso: "400", estilo: "italic" },
];

/** O CSS das fontes da Identidade, embutidas em base64 (nunca fonte de reserva). */
export async function cssDasFontes(pasta = PASTA_FONTES): Promise<string> {
  const regras: string[] = [];
  for (const f of FONTES_MARCA) {
    const b64 = (await readFile(join(pasta, f.arquivo))).toString("base64");
    regras.push(
      `@font-face{font-family:'${f.familia}';src:url(data:font/woff2;base64,${b64}) format('woff2');font-weight:${f.peso};font-style:${f.estilo};font-display:block;}`
    );
  }
  return regras.join("\n");
}

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Número no texto em Plex Mono 500 (§8.13.5). PURO. */
export function monoNosNumeros(texto: string): string {
  return esc(texto).replace(
    /(\d{2}\/\d{2}\/\d{4}|\d[\d.,]*\d%?|\d%?)/g,
    `<span style="font-family:'IBM Plex Mono';font-weight:500;">$1</span>`
  );
}

/** "lido em DD/MM/AAAA" a partir do instante ISO, no fuso de Brasília. PURO. */
export function lidoEm(iso: string): string {
  const d = new Date(new Date(iso).getTime() - 3 * 60 * 60 * 1000);
  const dd = String(d.getUTCDate()).padStart(2, "0");
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  return `${dd}/${mm}/${d.getUTCFullYear()}`;
}

/**
 * A URL do pé do cartão (ID §9): até 2 linhas de cerca de 71 caracteres;
 * acima disso, o domínio com o começo do caminho e "…" (a URL inteira vai na
 * legenda). PURO.
 */
export function urlDoPe(url: string, porLinha = 71): { linhas: string[]; encurtada: boolean } {
  const u = url.trim();
  if (u.length <= porLinha) return { linhas: [u], encurtada: false };
  if (u.length <= porLinha * 2) {
    // quebra depois de uma barra
    const corte = u.lastIndexOf("/", porLinha);
    const i = corte > 8 ? corte + 1 : porLinha;
    return { linhas: [u.slice(0, i), u.slice(i)], encurtada: false };
  }
  return { linhas: [u.slice(0, porLinha - 1) + "…"], encurtada: true };
}

function chip(avatarDataUrl: string): string {
  return `<div data-k="chip" style="position:absolute;left:80px;top:72px;height:104px;max-width:440px;border-radius:52px;
 background:rgba(26,31,38,0.8);padding:12px 28px 12px 12px;display:flex;align-items:center;gap:16px;">
 <div data-k="chip-avatar" style="width:80px;height:80px;border-radius:50%;border:4px solid ${COR.claro};overflow:hidden;flex:none;box-sizing:border-box;
  background:url(${avatarDataUrl}) center/cover;"></div>
 <div style="display:flex;flex-direction:column;gap:4px;">
  <div style="display:flex;align-items:center;gap:10px;">
   <span data-k="chip-nome" style="font-family:'IBM Plex Sans';font-weight:700;font-size:32px;line-height:1;color:${COR.papel};white-space:nowrap;">Rodrigo Felix</span>
   <span data-k="tag-ia" style="height:26px;padding:0 10px;border-radius:13px;background:${COR.claro};display:flex;align-items:center;
    font-family:'IBM Plex Mono';font-weight:700;font-size:18px;color:${COR.tinta};line-height:1;">IA</span>
  </div>
  <span data-k="chip-arroba" style="font-family:'IBM Plex Mono';font-weight:500;font-size:24px;line-height:1.2;color:${COR.prata};white-space:nowrap;">@inteligenciafelix</span>
 </div>
</div>`;
}

function seloDeslize(): string {
  return `<div data-k="selo-deslize" style="position:absolute;right:${W - 1000}px;top:102px;height:44px;padding:0 18px;border-radius:22px;
 background:rgba(26,31,38,0.8);display:flex;align-items:center;font-family:'IBM Plex Mono';font-weight:700;font-size:22px;
 letter-spacing:0.04em;color:${COR.prata};white-space:nowrap;">DESLIZE →</div>`;
}

function credito(texto: string): string {
  return `<div data-k="credito" style="position:absolute;left:80px;top:1222px;width:920px;height:32px;display:flex;align-items:center;
 font-family:'IBM Plex Sans';font-weight:400;font-size:24px;line-height:1;color:${COR.prata};white-space:nowrap;overflow:hidden;">${esc(texto)}</div>`;
}

function caixaTexto(k: string, x: number, y: number, w: number, h: number, html: string, fonte: string, peso: number, tam: number, cor: string, entre = 1.0): string {
  return `<div data-k="${k}" style="position:absolute;left:${x}px;top:${y}px;width:${w}px;height:${h}px;overflow:hidden;
 font-family:'${fonte}';font-weight:${peso};font-size:${tam}px;line-height:${entre};color:${cor};">${html}</div>`;
}

const PE_LINHA_PX = 25; // 20 px, entrelinha 1,25

/**
 * O cartão de prova (F01, F03, F06; ID §9): captura real com filete de 2 px,
 * sublinhado sob o trecho, URL e "lido em" no pé. PURO (a imagem chega em data URL).
 */
export function htmlCartao(x0: number, y0: number, x1: number, y1: number, rec: Recorte, imgDataUrl: string): string {
  const w = x1 - x0;
  const h = y1 - y0;
  const pe = urlDoPe(rec.url);
  const linhasPe = [...pe.linhas, `lido em ${lidoEm(rec.capturaEm)}`];
  const peH = linhasPe.length * PE_LINHA_PX;
  const areaH = h - 64 - peH - 16;
  const largUtil = w - 64 - 4; // o filete dos dois lados
  // nunca amplia o bitmap (borra); cabe na largura útil e na altura da área
  const e = Math.min(1, largUtil / rec.larguraPx, (areaH - 4) / rec.alturaPx);
  const iw = Math.floor(rec.larguraPx * e);
  const ih = Math.floor(rec.alturaPx * e);
  const subs = rec.caixas
    .map(([a, , c, d]) => {
      // o sublinhado mora SOB a caixa do texto do trecho (F03); a conferência
      // mede a posição de volta pela imagem, não por este cálculo
      const left = a * iw;
      const top = d * ih;
      const width = (c - a) * iw;
      return `<div data-k="sublinhado" data-caixa="${a},${d},${c}" style="position:absolute;left:${left.toFixed(1)}px;top:${top.toFixed(1)}px;width:${width.toFixed(1)}px;height:6px;background:${COR.verdeTinta};"></div>`;
    })
    .join("");
  const peHtml = linhasPe
    .map(
      (l) =>
        `<div data-k="pe" style="font-family:'IBM Plex Mono';font-style:italic;font-weight:400;font-size:20px;line-height:1.25;color:${COR.pedra};white-space:nowrap;">${esc(l)}</div>`
    )
    .join("");
  return `<div data-k="cartao" data-captura-url="${esc(rec.urlFinal || rec.url)}" data-captura-em="${esc(rec.capturaEm)}" data-escala="${e.toFixed(4)}"
 data-densidade="${rec.densidade}" data-menor-css="${rec.menorTextoCssPx ?? ""}" data-texto-partido="${rec.textoPartido ?? ""}" data-plano="${esc(rec.contexto?.plano ?? "")}"
 style="position:absolute;left:${x0}px;top:${y0}px;width:${w}px;height:${h}px;background:${COR.papel};border-radius:28px;padding:32px;
 display:flex;flex-direction:column;justify-content:space-between;box-sizing:border-box;">
 <div style="height:${areaH}px;display:flex;align-items:center;justify-content:center;">
  <div style="position:relative;line-height:0;">
   <img data-k="captura" src="${imgDataUrl}" style="display:block;box-sizing:content-box;width:${iw}px;height:${ih}px;border:2px solid ${COR.filete};"/>
   <div style="position:absolute;left:2px;top:2px;width:${iw}px;height:${ih}px;">${subs}</div>
  </div>
 </div>
 <div style="height:${peH}px;display:flex;flex-direction:column;justify-content:flex-end;">${peHtml}</div>
</div>`;
}

/** O topo do gancho da capa (base em 1190, 92 px por linha). PURO. */
export function topoDoGancho(linhas: number): number {
  return 1190 - 92 * linhas;
}

/** O HTML de um slide. PURO. */
export function htmlDoSlide(
  slide: SlideCarrossel,
  ctx: { fontesCss: string; avatarDataUrl: string; imagens: ReadonlyMap<string, string> }
): string {
  let corpo = chip(ctx.avatarDataUrl);
  if (slide.layout === "capa") {
    const n = slide.gancho.length;
    const topo = topoDoGancho(n);
    if (slide.deslize) corpo += seloDeslize();
    corpo += htmlCartao(80, 216, 1000, topo - 16, slide.recorte, ctx.imagens.get(slide.recorte.arquivo) ?? "");
    const linhas = slide.gancho.map((l) => `<div style="white-space:nowrap;">${esc(l)}</div>`).join("");
    corpo += caixaTexto("gancho", 80, topo, 920, 92 * n, linhas, "Bricolage Grotesque", 800, 92, COR.papel, 1.0);
    corpo += credito(slide.credito);
  } else if (slide.layout === "L1") {
    corpo += caixaTexto("titulo", 80, 216, 920, 112, esc(slide.titulo), "Bricolage Grotesque", 800, 56, COR.papel, 1.0);
    corpo += caixaTexto("texto", 80, 368, 920, 822, monoNosNumeros(slide.texto), "IBM Plex Sans", 400, 38, COR.papel, 1.35);
  } else if (slide.layout === "L3") {
    corpo += caixaTexto("titulo", 80, 216, 920, 112, esc(slide.titulo), "Bricolage Grotesque", 800, 56, COR.papel, 1.0);
    corpo += htmlCartao(80, 368, 1000, 1190, slide.recorte, ctx.imagens.get(slide.recorte.arquivo) ?? "");
    corpo += credito(slide.credito);
  } else {
    corpo += caixaTexto("titulo", 80, 216, 920, 112, esc(slide.titulo), "Bricolage Grotesque", 800, 56, COR.papel, 1.0);
    corpo += caixaTexto("texto", 80, 368, 920, 614, monoNosNumeros(slide.texto), "IBM Plex Sans", 400, 38, COR.papel, 1.35);
    corpo += `<div data-k="cta" style="position:absolute;left:80px;top:998px;width:920px;height:192px;background:${COR.grafite};border-radius:28px;
 padding:32px;display:flex;align-items:center;box-sizing:border-box;overflow:hidden;font-family:'Bricolage Grotesque';font-weight:800;font-size:56px;line-height:1.0;color:${COR.papel};">${esc(slide.cta)}</div>`;
  }
  return `<!doctype html><html><head><meta charset="utf-8"><style>${ctx.fontesCss}
html,body{margin:0;width:${W}px;height:${H}px;overflow:hidden;background:${COR.tinta};}*{box-sizing:border-box;}</style></head><body>${corpo}</body></html>`;
}

/** Um elemento do relatório (§8.13.0). */
export interface ElementoRelatorio {
  k: string;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  fonte: string;
  peso: string;
  estilo: string;
  tamanhoPx: number;
  cor: string;
  fundo: string;
  palavras: number;
  linhas: number;
  transborda: boolean;
  texto: string;
  capturaUrl: string | null;
  capturaEm: string | null;
  /** cartão: escala da captura, densidade e menor texto da página (px CSS) */
  escala: number | null;
  densidade: number | null;
  menorCss: number | null;
  /** sublinhado: a caixa do trecho (x0, y-base, x1) em px do slide, medida pela imagem */
  alvo: [number, number, number] | null;
  /** cartão: linhas de texto cortadas pela borda do recorte (tem de ser 0) */
  textoPartido?: number | null;
  /** cartão: o plano do recorte (a coluna ou o cartão de plano da página) */
  plano?: string | null;
}

export interface RelatorioSlide {
  indice: number;
  layout: SlideCarrossel["layout"];
  arquivo: string | null;
  elementos: ElementoRelatorio[];
  fontesCarregadas: string[];
  /** pixels de Claro e de Âmbar fora do lugar permitido (G06, G07), fora das capturas */
  corForaDoLugar: { claro: number; ambar: number };
}

/** Roda no navegador: o relatório por elemento. */
const JS_RELATORIO = `(() => {
  const out = [];
  document.querySelectorAll('[data-k]').forEach(e => {
    const r = e.getBoundingClientRect();
    const cs = getComputedStyle(e);
    const fs = parseFloat(cs.fontSize);
    const lh = cs.lineHeight === 'normal' ? fs * 1.2 : parseFloat(cs.lineHeight);
    const nowrapCortado = [...e.querySelectorAll('div,span')].some(d => getComputedStyle(d).whiteSpace === 'nowrap' && d.scrollWidth > d.clientWidth + 1);
    const ehTexto = ['gancho','titulo','texto','cta','credito','pe','selo-deslize','chip-nome','chip-arroba','tag-ia'].includes(e.dataset.k);
    // F03: a caixa do trecho medida de volta pela IMAGEM exibida (conteúdo dentro do filete de 2 px)
    let alvoAbs = null;
    if (e.dataset.caixa) { const f = e.dataset.caixa.split(',').map(Number);
      const img = e.closest('[data-k=cartao]').querySelector('img'); const q = img.getBoundingClientRect();
      const cl = q.left + img.clientLeft, ct = q.top + img.clientTop, cw = img.clientWidth, ch = img.clientHeight;
      alvoAbs = [cl + f[0] * cw, ct + f[1] * ch, cl + f[2] * cw]; }
    out.push({
      k: e.dataset.k, x0: r.left, y0: r.top, x1: r.right, y1: r.bottom,
      fonte: cs.fontFamily.replace(/["']/g, ''), peso: cs.fontWeight, estilo: cs.fontStyle, tamanhoPx: fs,
      cor: cs.color, fundo: cs.backgroundColor,
      palavras: ehTexto ? (e.innerText || '').trim().split(/\\s+/).filter(Boolean).length : 0,
      linhas: ehTexto && lh > 0 ? Math.round((e.dataset.k === 'gancho' ? e.children.length * lh : e.scrollHeight) / lh) : 0,
      transborda: ehTexto && ((e.scrollHeight > e.clientHeight + 0.3 * fs) || (e.scrollWidth > e.clientWidth + 1) || nowrapCortado),
      texto: ehTexto ? (e.innerText || '').trim() : '',
      capturaUrl: e.dataset.capturaUrl || null, capturaEm: e.dataset.capturaEm || null,
      escala: e.dataset.escala ? Number(e.dataset.escala) : null,
      densidade: e.dataset.densidade ? Number(e.dataset.densidade) : null,
      menorCss: e.dataset.menorCss ? Number(e.dataset.menorCss) : null,
      textoPartido: e.dataset.textoPartido ? Number(e.dataset.textoPartido) : null,
      plano: e.dataset.plano || null,
      alvo: alvoAbs,
    });
  });
  const fontes = [...document.fonts].filter(f => f.status === 'loaded').map(f => f.family.replace(/["']/g, '') + ' ' + f.weight + ' ' + f.style);
  return { out, fontes };
})()`;

/** Roda no navegador: conta os pixels de Claro e Âmbar fora das caixas permitidas. */
const JS_CORES = `(async (cfg) => {
  const img = new Image(); img.src = cfg.png; await img.decode();
  const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
  const g = c.getContext('2d'); g.drawImage(img, 0, 0);
  const d = g.getImageData(0, 0, c.width, c.height).data;
  const dentro = (x, y, caixas) => caixas.some(b => x >= b[0] && x < b[2] && y >= b[1] && y < b[3]);
  const perto = (i, rgb) => Math.abs(d[i]-rgb[0]) <= 6 && Math.abs(d[i+1]-rgb[1]) <= 6 && Math.abs(d[i+2]-rgb[2]) <= 6;
  let claro = 0, ambar = 0;
  for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) {
    const i = (y * c.width + x) * 4;
    if (dentro(x, y, cfg.ignorar)) continue;
    if (perto(i, cfg.claro) && !dentro(x, y, cfg.claroOk)) claro++;
    if (perto(i, cfg.ambar) && !dentro(x, y, cfg.ambarOk)) ambar++;
  }
  return { claro, ambar };
})`;

function rgb(hex: string): [number, number, number] {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
}

/**
 * Renderiza os slides: JPEG 1080×1350 (qualidade 92) e o relatório por
 * elemento de cada um. `destino` é a pasta (ensaio) ou o envio ao R2.
 */
export async function renderizarCarrossel(
  slides: readonly SlideCarrossel[],
  opts: {
    avatarPng: Buffer;
    destino: { tipo: "pasta"; caminho: string } | { tipo: "r2"; enviar: (chave: string, jpg: Buffer) => Promise<string> };
    prefixoArquivo: string;
    lerImagem?: (arquivo: string) => Promise<Buffer>;
    qualidade?: number;
  }
): Promise<RelatorioSlide[]> {
  const chrome = resolveChromePath();
  if (!chrome) throw new Error("Chrome não encontrado");
  const fontesCss = await cssDasFontes();
  const avatarDataUrl = `data:image/png;base64,${opts.avatarPng.toString("base64")}`;
  const imagens = new Map<string, string>();
  const ler = opts.lerImagem ?? ((a: string) => readFile(a));
  for (const s of slides) {
    if (s.layout === "capa" || s.layout === "L3") {
      if (!imagens.has(s.recorte.arquivo)) {
        imagens.set(s.recorte.arquivo, `data:image/png;base64,${(await ler(s.recorte.arquivo)).toString("base64")}`);
      }
    }
  }
  const puppeteer = (await import("puppeteer-core")).default;
  const browser = await puppeteer.launch({ executablePath: chrome, headless: true, args: ["--no-sandbox"] });
  const relatorios: RelatorioSlide[] = [];
  try {
    for (let i = 0; i < slides.length; i++) {
      const s = slides[i];
      const page = await browser.newPage();
      await page.setViewport({ width: W, height: H, deviceScaleFactor: 1 });
      await page.setContent(htmlDoSlide(s, { fontesCss, avatarDataUrl, imagens }), { waitUntil: "load" });
      await page.evaluate("document.fonts.ready.then(() => 1)");
      await new Promise((r) => setTimeout(r, 120));
      const { out, fontes } = (await page.evaluate(JS_RELATORIO)) as { out: ElementoRelatorio[]; fontes: string[] };
      const elementos = out.map((e) => ({ ...e, x0: Math.round(e.x0), y0: Math.round(e.y0), x1: Math.round(e.x1), y1: Math.round(e.y1) }));
      const caixa = (k: string) => elementos.filter((e) => e.k === k).map((e) => [e.x0, e.y0, e.x1, e.y1]);
      const png = Buffer.from(await page.screenshot({ type: "png" }));
      const cores = (await page.evaluate(
        `(${JS_CORES})(${JSON.stringify({
          png: `data:image/png;base64,${png.toString("base64")}`,
          claro: rgb(COR.claro),
          ambar: rgb(COR.ambar),
          // a captura é a página real: as cores dela não são da marca
          ignorar: caixa("captura"),
          claroOk: [...caixa("chip-avatar"), ...caixa("tag-ia")],
          ambarOk: caixa("selo-publi"),
        })})`
      )) as { claro: number; ambar: number };
      const jpg = Buffer.from(await page.screenshot({ type: "jpeg", quality: opts.qualidade ?? 92 }));
      await page.close();
      const nome = `${opts.prefixoArquivo}-slide-${String(i + 1).padStart(2, "0")}.jpg`;
      let arquivo: string;
      if (opts.destino.tipo === "pasta") {
        await mkdir(opts.destino.caminho, { recursive: true });
        arquivo = join(opts.destino.caminho, nome);
        await writeFile(arquivo, jpg);
      } else {
        arquivo = await opts.destino.enviar(nome, jpg);
      }
      relatorios.push({ indice: i + 1, layout: s.layout, arquivo, elementos, fontesCarregadas: fontes, corForaDoLugar: cores });
    }
  } finally {
    await browser.close().catch(() => {});
  }
  return relatorios;
}
