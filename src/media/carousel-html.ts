// src/media/carousel-html.ts
//
// Gerador PADRONIZADO de carrosséis premium como componente HTML.
//
// Dois modos de saída, com VISUAL IDÊNTICO por slide:
//   1. buildCarouselHtml(spec)  -> UM documento interativo (navegação por setas,
//      indicadores, teclado e swipe). Usado no preview do dashboard.
//   2. buildSlideDocuments(spec) -> UM documento autossuficiente POR slide,
//      full-bleed, no tamanho EXATO do formato (sem navegação), pronto para
//      rasterização HTML -> PNG por navegador headless.
//
// Helpers compartilhados (markup + CSS dos slides) evitam duplicação entre os
// dois modos. O gerador é puro (string in -> HTML string out), sem dependências.

export type CarouselFormat = "1:1" | "4:5" | "9:16";

export interface CarouselTheme {
  /** Cor inicial do gradiente de fundo. */
  bgFrom: string;
  /** Cor final do gradiente de fundo. */
  bgTo: string;
  /** Cor do texto principal. */
  text: string;
  /** Cor de destaque (accent). */
  accent: string;
  /** Cor de texto secundário/sutil. */
  muted: string;
  /** Família tipográfica (CSS font-family). */
  fontFamily?: string;
}

export interface CarouselCoverSlide {
  title: string;
  subtitle?: string;
}

export interface CarouselContentSlide {
  headline: string;
  body?: string;
  /** Emoji ou caractere usado como ícone (quando showIcons = true). */
  icon?: string;
}

export interface CarouselCtaSlide {
  headline: string;
  /** Texto do botão/CTA, ex: "Siga para mais dicas". */
  action: string;
  handle?: string;
}

export interface CarouselSpec {
  /** Rótulo curto no topo (ex: nicho). */
  kicker?: string;
  cover: CarouselCoverSlide;
  contentSlides: CarouselContentSlide[];
  cta: CarouselCtaSlide;
  brand?: string;
  format?: CarouselFormat;
  theme?: Partial<CarouselTheme>;
  /** Exibir ícones/emojis nos slides de conteúdo. */
  showIcons?: boolean;
}

const DEFAULT_THEME: CarouselTheme = {
  bgFrom: "#0f3d2e",
  bgTo: "#1e5c43",
  text: "#f4fbf7",
  accent: "#7ee0a8",
  muted: "rgba(244,251,247,0.66)",
  fontFamily:
    "'Inter', system-ui, -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
};

const ASPECT: Record<CarouselFormat, number> = {
  "1:1": 1,
  "4:5": 5 / 4,
  "9:16": 16 / 9,
};

/**
 * Dimensões em pixels por formato (Instagram).
 * Usadas pelo render estático (viewport exato) e pela rasterização PNG.
 */
export const FORMAT_DIMENSIONS: Record<
  CarouselFormat,
  { width: number; height: number }
> = {
  "1:1": { width: 1080, height: 1080 },
  "4:5": { width: 1080, height: 1350 },
  "9:16": { width: 1080, height: 1920 },
};

/** Escapa texto para inserção segura em HTML. */
function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Constrói os slides de conteúdo a partir de uma lista simples de textos
 * (formato gerado pelo motor: slides: string[]). O primeiro vira capa, o último
 * vira CTA, os do meio viram slides de conteúdo.
 */
export function carouselSpecFromSlides(
  slides: string[],
  opts: {
    kicker?: string;
    brand?: string;
    handle?: string;
    format?: CarouselFormat;
    theme?: Partial<CarouselTheme>;
    showIcons?: boolean;
    coverSubtitle?: string;
  } = {}
): CarouselSpec {
  const clean = slides.map((s) => s.trim()).filter(Boolean);
  const cover = clean[0] ?? "";
  const cta = clean.length > 1 ? clean[clean.length - 1]! : "Siga para mais.";
  const middle = clean.slice(1, -1);

  return {
    kicker: opts.kicker,
    brand: opts.brand,
    format: opts.format ?? "4:5",
    theme: opts.theme,
    showIcons: opts.showIcons ?? false,
    cover: { title: cover, subtitle: opts.coverSubtitle },
    contentSlides: middle.map((headline) => ({ headline })),
    cta: { headline: cta, action: "Siga para mais dicas", handle: opts.handle },
  };
}

// ---------------------------------------------------------------------------
// Helpers compartilhados de markup (um <section class="slide ...">) por slide.
// Reutilizados pelo carrossel interativo E pelos documentos estáticos para
// garantir VISUAL IDÊNTICO em ambos os modos.
// ---------------------------------------------------------------------------

/** Markup do slide de capa. */
function coverSlideHtml(spec: CarouselSpec, index: number): string {
  return `
    <section class="slide slide--cover" data-index="${index}">
      ${spec.kicker ? `<div class="kicker"><span class="kicker__bar"></span>${esc(spec.kicker)}</div>` : ""}
      <div class="cover__mark">&ldquo;</div>
      <h1 class="cover__title">${esc(spec.cover.title)}</h1>
      ${spec.cover.subtitle ? `<p class="cover__subtitle">${esc(spec.cover.subtitle)}</p>` : ""}
      <div class="cover__rule"></div>
      <div class="swipe-hint">arraste &rarr;</div>
    </section>`;
}

/** Markup de um slide de conteúdo. `position` é 0-based dentro de contentSlides. */
function contentSlideHtml(
  spec: CarouselSpec,
  slide: CarouselContentSlide,
  position: number,
  index: number
): string {
  const num = String(position + 1).padStart(2, "0");
  return `
    <section class="slide slide--content" data-index="${index}">
      <div class="content__num">${num}</div>
      ${spec.showIcons && slide.icon ? `<div class="content__icon">${esc(slide.icon)}</div>` : ""}
      <h2 class="content__headline">${esc(slide.headline)}</h2>
      ${slide.body ? `<p class="content__body">${esc(slide.body)}</p>` : ""}
    </section>`;
}

/** Markup do slide final de CTA. */
function ctaSlideHtml(spec: CarouselSpec, index: number): string {
  return `
    <section class="slide slide--cta" data-index="${index}">
      <h2 class="cta__headline">${esc(spec.cta.headline)}</h2>
      <div class="cta__button">${esc(spec.cta.action)}</div>
      ${spec.cta.handle ? `<div class="cta__handle">@${esc(spec.cta.handle)}</div>` : ""}
    </section>`;
}

/** Constrói o markup de TODOS os slides na ordem (capa, conteúdos..., CTA). */
function buildSlideSections(spec: CarouselSpec): string[] {
  const total = 1 + spec.contentSlides.length + 1;
  const sections: string[] = [];
  sections.push(coverSlideHtml(spec, 0));
  spec.contentSlides.forEach((s, i) => {
    sections.push(contentSlideHtml(spec, s, i, i + 1));
  });
  sections.push(ctaSlideHtml(spec, total - 1));
  return sections;
}

/** <link> para a fonte Inter (Google Fonts). Compartilhado entre modos. */
const FONT_LINKS = `<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600;800;900&display=swap" rel="stylesheet">`;

/**
 * Bloco CSS compartilhado com a aparência dos slides (tipografia, cores,
 * espaçamentos). Idêntico entre o interativo e o estático. As regras de
 * layout do CONTÊINER (carrossel x slide full-bleed) são adicionadas por cada
 * modo separadamente.
 */
function slideStyles(theme: CarouselTheme, aspect: number): string {
  return `
  :root{
    --bg-from:${theme.bgFrom}; --bg-to:${theme.bgTo};
    --text:${theme.text}; --accent:${theme.accent}; --muted:${theme.muted};
    --font:${theme.fontFamily};
    --aspect:${aspect};
  }
  *{box-sizing:border-box;margin:0;padding:0}
  .slide{
    position:relative;min-width:100%;height:100%;
    padding:8% 8% 11%;
    display:flex;flex-direction:column;justify-content:center;gap:14px;
  }
  .slide::after{content:"";position:absolute;inset:0;background:radial-gradient(120% 80% at 50% 0%,rgba(255,255,255,.06),transparent 60%);pointer-events:none}
  .kicker{position:absolute;top:7%;left:8%;display:flex;align-items:center;gap:10px;font-size:13px;font-weight:800;letter-spacing:.14em;color:var(--accent);text-transform:uppercase}
  .kicker__bar{width:4px;height:18px;background:var(--accent);border-radius:2px}
  .cover__mark{font-size:88px;line-height:.5;color:var(--accent);font-weight:900;margin-top:8%}
  .cover__title{font-size:clamp(28px,7vw,44px);font-weight:900;line-height:1.08;letter-spacing:-.02em}
  .cover__subtitle{font-size:clamp(15px,3.4vw,19px);color:var(--muted);font-weight:600;line-height:1.4}
  .cover__rule{width:64px;height:5px;border-radius:3px;background:var(--accent);margin-top:8px}
  .swipe-hint{position:absolute;right:8%;bottom:7%;font-size:13px;font-weight:700;color:var(--accent);opacity:.85}
  .content__num{font-size:15px;font-weight:900;color:var(--accent);letter-spacing:.1em}
  .content__icon{font-size:54px;line-height:1}
  .content__headline{font-size:clamp(24px,5.6vw,36px);font-weight:800;line-height:1.16;letter-spacing:-.01em}
  .content__body{font-size:clamp(15px,3.4vw,18px);color:var(--muted);font-weight:500;line-height:1.5}
  .slide--cta{align-items:center;text-align:center}
  .cta__headline{font-size:clamp(24px,6vw,38px);font-weight:900;line-height:1.14}
  .cta__button{margin-top:6px;background:var(--accent);color:#0a2a1c;font-weight:800;padding:14px 26px;border-radius:999px;font-size:17px}
  .cta__handle{margin-top:14px;color:var(--muted);font-weight:700;font-size:15px}`;
}

/**
 * Gera um documento HTML completo, autossuficiente e interativo do carrossel.
 */
export function buildCarouselHtml(spec: CarouselSpec): string {
  const theme: CarouselTheme = { ...DEFAULT_THEME, ...(spec.theme ?? {}) };
  const format = spec.format ?? "4:5";
  const aspect = ASPECT[format];
  const total = 1 + spec.contentSlides.length + 1;

  const slidesHtml = buildSlideSections(spec);

  const dots = Array.from({ length: total })
    .map((_, i) => `<button class="dot${i === 0 ? " dot--active" : ""}" data-go="${i}" aria-label="Slide ${i + 1}"></button>`)
    .join("");

  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(spec.kicker ?? "Carrossel")} — Postador Automático</title>
${FONT_LINKS}
<style>
${slideStyles(theme, aspect)}
  body{
    font-family:var(--font);
    background:#0a0a0a;color:var(--text);
    min-height:100vh;display:flex;align-items:center;justify-content:center;
    padding:24px;
  }
  .carousel{
    position:relative;
    width:min(540px,92vw);
    aspect-ratio:1 / var(--aspect);
    border-radius:22px;overflow:hidden;
    box-shadow:0 30px 80px rgba(0,0,0,.55);
    background:linear-gradient(155deg,var(--bg-from),var(--bg-to));
  }
  .track{position:absolute;inset:0;display:flex;transition:transform .45s cubic-bezier(.4,0,.2,1)}
  /* navegação */
  .nav{position:absolute;top:50%;transform:translateY(-50%);width:46px;height:46px;border-radius:50%;border:0;cursor:pointer;background:rgba(0,0,0,.32);color:#fff;font-size:22px;display:grid;place-items:center;backdrop-filter:blur(4px);transition:background .2s,opacity .2s;z-index:3}
  .nav:hover{background:rgba(0,0,0,.55)}
  .nav--prev{left:12px}.nav--next{right:12px}
  .nav:disabled{opacity:.25;cursor:default}
  .dots{position:absolute;bottom:4.5%;left:0;right:0;display:flex;gap:8px;justify-content:center;z-index:3}
  .dot{width:8px;height:8px;border-radius:50%;border:0;background:rgba(255,255,255,.32);cursor:pointer;padding:0;transition:width .25s,background .25s}
  .dot--active{width:24px;border-radius:5px;background:var(--accent)}
  .counter{position:absolute;top:7%;right:8%;font-size:13px;font-weight:800;color:var(--muted);letter-spacing:.08em;z-index:3}
</style>
</head>
<body>
  <div class="carousel" id="carousel">
    <div class="counter"><span id="cur">01</span> / ${String(total).padStart(2, "0")}</div>
    <div class="track" id="track">
      ${slidesHtml.join("\n")}
    </div>
    <button class="nav nav--prev" id="prev" aria-label="Anterior">&#8249;</button>
    <button class="nav nav--next" id="next" aria-label="Próximo">&#8250;</button>
    <div class="dots" id="dots">${dots}</div>
  </div>
<script>
(function(){
  var total=${total},i=0;
  var track=document.getElementById('track');
  var prev=document.getElementById('prev'),next=document.getElementById('next');
  var cur=document.getElementById('cur');
  var dots=Array.prototype.slice.call(document.querySelectorAll('.dot'));
  function render(){
    track.style.transform='translateX('+(-i*100)+'%)';
    cur.textContent=String(i+1).padStart(2,'0');
    prev.disabled=i===0;next.disabled=i===total-1;
    dots.forEach(function(d,k){d.classList.toggle('dot--active',k===i);});
  }
  function go(n){i=Math.max(0,Math.min(total-1,n));render();}
  prev.onclick=function(){go(i-1)};next.onclick=function(){go(i+1)};
  dots.forEach(function(d){d.onclick=function(){go(+d.dataset.go)};});
  document.addEventListener('keydown',function(e){if(e.key==='ArrowRight')go(i+1);if(e.key==='ArrowLeft')go(i-1);});
  var x0=null;
  var c=document.getElementById('carousel');
  c.addEventListener('touchstart',function(e){x0=e.touches[0].clientX;},{passive:true});
  c.addEventListener('touchend',function(e){if(x0===null)return;var dx=e.changedTouches[0].clientX-x0;if(Math.abs(dx)>40)go(dx<0?i+1:i-1);x0=null;});
  render();
})();
</script>
</body>
</html>`;
}

/**
 * Envolve o markup de UM slide num documento HTML autossuficiente, full-bleed,
 * no tamanho EXATO do formato (sem navegação, sem scroll, sem margens). Pronto
 * para `page.setContent()` + screenshot por navegador headless.
 */
function wrapSlideDocument(
  spec: CarouselSpec,
  theme: CarouselTheme,
  aspect: number,
  slideSection: string,
  index: number
): string {
  const { width, height } = FORMAT_DIMENSIONS[spec.format ?? "4:5"];
  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(spec.kicker ?? "Carrossel")} — slide ${index + 1}</title>
${FONT_LINKS}
<style>
${slideStyles(theme, aspect)}
  html,body{margin:0;padding:0;width:${width}px;height:${height}px;overflow:hidden}
  body{
    font-family:var(--font);
    color:var(--text);
    background:linear-gradient(155deg,var(--bg-from),var(--bg-to));
  }
  /* Slide estático ocupa 100% do viewport (full-bleed), sem o contêiner do carrossel. */
  .slide{width:${width}px;height:${height}px;min-width:${width}px}
</style>
</head>
<body>
${slideSection}
</body>
</html>`;
}

/**
 * Retorna UM documento HTML autossuficiente por slide (capa, cada conteúdo, CTA),
 * SEM navegação/setas/dots, ocupando 100% do viewport no tamanho EXATO do
 * formato. O visual de cada slide é IDÊNTICO ao do carrossel interativo (mesmo
 * markup/CSS compartilhado). Ordem: capa, conteúdos..., CTA.
 */
export function buildSlideDocuments(spec: CarouselSpec): string[] {
  const theme: CarouselTheme = { ...DEFAULT_THEME, ...(spec.theme ?? {}) };
  const format = spec.format ?? "4:5";
  const aspect = ASPECT[format];
  const sections = buildSlideSections(spec);
  return sections.map((section, i) =>
    wrapSlideDocument(spec, theme, aspect, section, i)
  );
}
