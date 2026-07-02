/**
 * reel-template.ts — TEMPLATE do reel ANIMADO (M-91/M-95) como STRING.
 *
 * Por que é um módulo TS e não um .html lido por fs: o bundle do Trigger.dev
 * (esbuild) NÃO inclui assets .html lidos em runtime → em produção o caminho
 * do arquivo não existe. Embutindo o markup como string exportada ele viaja
 * GARANTIDAMENTE no bundle, sem fragilidade de path.
 *
 * Renderização determinística: `window.seek(t)` deixa o estado visual = função
 * PURA do tempo (sem requestAnimationFrame), então o renderizador captura cada
 * frame chamando seek(t) e tirando screenshot — frames perfeitamente
 * reproduzíveis e sincronizáveis com a narração.
 *
 * INJEÇÃO DE DADOS: o builder substitui o marcador <!--DATA_INJECTION--> por
 * `<script>window.__DATA__=...JSON...</script>` ANTES do script principal, que
 * lê `window.__DATA__` (com fallback de preview embutido). Determinístico — não
 * depende do timing de evaluateOnNewDocument do puppeteer.
 *
 * O <script> principal é escrito SEM template literals (backticks) de
 * propósito: assim o markup inteiro cabe num template literal TS sem escapes.
 */

import { REEL_ICONS } from "./reel-icons.js";

/** Marcador que o builder troca pelo <script> com window.__DATA__. */
export const REEL_DATA_MARKER = "<!--DATA_INJECTION-->";

/** Forma de cada cena do reel animado (= window.__DATA__.scenes[i]). */
export interface AnimScene {
  /** stat = número grande animado; list = bullets; cta = pílula+frase; statement = manchete. */
  type: "stat" | "list" | "cta" | "statement";
  /** rótulo curto em caixa alta acima do conteúdo (ex.: "A VERDADE"). */
  kicker?: string;
  /** stat: o número que sobe de 0 ao alvo (ex.: "80%", "3x", "10 mil"). */
  number?: string;
  /** stat/cta/statement: frase de apoio; **negrito** vira destaque colorido. */
  text?: string;
  /** list/statement: título da cena; **negrito** vira destaque. */
  title?: string;
  /** list: itens (cada um com emoji opcional); **negrito** vira destaque. */
  items?: string[];
  /** cta: rótulo da pílula (ex.: "Comece hoje"). */
  pill?: string;
  /** imagem de fundo (data URI) — opcional, posta pelo builder. */
  image?: string;
  /** M-102 — nome do ícone Lucide (piso quando não há imagem/screenshot). */
  icon?: string;
  /** duração da cena em ms — o builder seta = duração da narração da cena. */
  durationMs?: number;
}

/** Payload completo injetado em window.__DATA__. */
export interface AnimReelData {
  /** cor de acento (hex) — derivada do nicho/marca. */
  accent: string;
  /** @handle exibido no rodapé. */
  handle: string;
  scenes: AnimScene[];
}

export const REEL_TEMPLATE_HTML = `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8" />
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  html, body { width: 1080px; height: 1920px; overflow: hidden; background: #07070c; }
  #stage {
    position: relative; width: 1080px; height: 1920px;
    font-family: 'Segoe UI', 'Inter', 'Arial', sans-serif;
    background: radial-gradient(120% 80% at 50% 16%, var(--bg2,#14142a) 0%, #07070c 62%);
    color: #fff; overflow: hidden;
  }
  .dot { position: absolute; width: 6px; height: 6px; border-radius: 50%; background: var(--accent,#ff7a18); }
  .scene { position: absolute; inset: 0; display: flex; flex-direction: column;
           align-items: center; justify-content: center; padding: 0 90px; opacity: 0; text-align: center; }
  /* imagem de fundo por cena (grátis: Pixabay/Gemini) + véu escuro p/ legibilidade */
  .imgwrap { position: absolute; inset: 0; overflow: hidden; z-index: 0; }
  .imgwrap img { width: 100%; height: 100%; object-fit: cover; will-change: transform; }
  .imgveil { position: absolute; inset: 0;
             background: linear-gradient(180deg, rgba(7,7,12,.48) 0%, rgba(7,7,12,.72) 55%, rgba(7,7,12,.90) 100%); }
  .scene > *:not(.imgwrap) { position: relative; z-index: 1; }
  .kicker { font-size: 38px; font-weight: 800; letter-spacing: 6px; text-transform: uppercase;
            color: var(--accent,#ff9a3c); margin-bottom: 26px; }
  .bignum { font-size: 340px; font-weight: 900; line-height: .9; letter-spacing: -8px;
            background: linear-gradient(180deg,#ffe6b0 0%, var(--accent,#ff7a18) 68%, #ff3d2e 100%);
            -webkit-background-clip: text; background-clip: text; color: transparent; }
  .line { font-size: 70px; font-weight: 800; line-height: 1.14; margin-top: 18px; }
  .big  { font-size: 92px; font-weight: 900; line-height: 1.08; }
  .hl   { color: var(--accent,#ffb52e); }
  .accent { width: 120px; height: 9px; border-radius: 6px; background: var(--accent,#ff7a18); margin-top: 40px; }
  .pill { display: inline-block; background: var(--accent,#ff2e2e); color: #0a0a0f; font-weight: 900;
          font-size: 56px; padding: 16px 34px; border-radius: 16px; text-transform: uppercase; letter-spacing: 1px; }
  .item { font-size: 60px; font-weight: 800; margin: 14px 0; opacity: 0; }
  .handle { position: absolute; bottom: 70px; left: 0; right: 0; text-align: center;
            font-size: 36px; font-weight: 700; color: #cfd0e8; }
  .progress { position: absolute; top: 0; left: 0; height: 10px; background: var(--accent,#ff7a18); width: 0; }
  /* M-102 — ícone Lucide como visual da cena (piso sem cota). Acima do texto,
     com halo suave na cor de accent. */
  .iconwrap { display: flex; justify-content: center; margin-bottom: 46px; }
  .iconsvg { width: 210px; height: 210px; opacity: 0; will-change: transform;
             filter: drop-shadow(0 0 26px color-mix(in srgb, var(--accent,#7c5cff) 60%, transparent)); }
</style>
</head>
<body>
<div id="stage"><div class="progress" id="prog"></div><div class="handle" id="handle"></div></div>
${REEL_DATA_MARKER}
<script>
  // dados: injetados pelo renderizador via window.__DATA__ (marcador acima) ou default p/ preview
  var DATA = window.__DATA__ || {
    accent: "#ff7a18", handle: "@inteligenciafelix",
    scenes: [
      { type: "stat", kicker: "A verdade", number: "80%", text: "do seu tempo criando conteudo e **desperdicado**", durationMs: 2600 },
      { type: "list", kicker: "A virada", title: "**3 IAs** fazem o trabalho pesado por voce", items: ["roteiro em segundos","visual sem ser designer","video editado sozinho"], durationMs: 3200 },
      { type: "cta", pill: "Comece hoje", text: "e veja sua produtividade **disparar**", durationMs: 2000 }
    ]
  };
  var stage = document.getElementById('stage');
  document.documentElement.style.setProperty('--accent', DATA.accent || '#ff7a18');
  document.getElementById('handle').textContent = DATA.handle || '';

  // **negrito** -> <span class="hl">
  function hl(s){ return (s || '').replace(/\\*\\*(.+?)\\*\\*/g, '<span class="hl">$1</span>'); }

  // particulas deterministicas
  var dots = [];
  for (var i = 0; i < 34; i++) {
    var d = document.createElement('div'); d.className = 'dot';
    var x = (i*137.5)%1080, y = (i*211.3)%1680+120, ph = (i*0.7)%6.283;
    d.dataset.y = y; d.dataset.ph = ph; d.style.left = x+'px'; d.style.top = y+'px';
    stage.appendChild(d); dots.push(d);
  }

  // monta as cenas + janelas de tempo (cumulativo das durationMs)
  var t = 0; var WIN = []; var els = [];
  DATA.scenes.forEach(function(sc, i){
    var a = t, b = t + (sc.durationMs || 2500); t = b; WIN.push([a,b]);
    var el = document.createElement('div'); el.className = 'scene'; el.dataset.type = sc.type;
    if (sc.type === 'stat') {
      el.innerHTML = '<div class="kicker">'+(sc.kicker||'')+'</div>'
        + '<div class="bignum" data-num="'+(sc.number||'')+'">0</div>'
        + '<div class="line">'+hl(sc.text)+'</div><div class="accent"></div>';
    } else if (sc.type === 'list') {
      el.innerHTML = '<div class="kicker">'+(sc.kicker||'')+'</div>'
        + '<div class="big">'+hl(sc.title)+'</div>'
        + (sc.items||[]).map(function(it){ return '<div class="item">'+hl(it)+'</div>'; }).join('');
    } else if (sc.type === 'cta') {
      el.innerHTML = '<div class="pill">'+(sc.pill||'')+'</div>'
        + '<div class="line" style="margin-top:40px">'+hl(sc.text)+'</div>';
    } else {
      el.innerHTML = '<div class="kicker">'+(sc.kicker||'')+'</div><div class="big">'+hl(sc.title||sc.text)+'</div>';
    }
    // imagem de fundo gratis (opcional) ATRAS do conteudo + veu escuro
    if (sc.image) el.insertAdjacentHTML('afterbegin',
      '<div class="imgwrap"><img src="'+sc.image+'" alt=""><div class="imgveil"></div></div>');
    // M-102 — ICONE (piso sem cota) quando nao ha imagem e nao e stat (o numero e o visual)
    else if (sc.icon && sc.type !== 'stat' && DATA.icons && DATA.icons[sc.icon])
      el.insertAdjacentHTML('afterbegin',
        '<div class="iconwrap"><svg class="iconsvg" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">'+DATA.icons[sc.icon]+'</svg></div>');
    stage.appendChild(el); els.push(el);
  });
  var TOTAL = t;
  // M-100 (loop invisível): frequências das partículas casadas com a duração
  // total → o estado no fim ≈ estado no início, então o replay automático do
  // Instagram parece contínuo (infla watch time sem custo).
  var W1 = 2*Math.PI*Math.max(1, Math.round(TOTAL/4400))/TOTAL;
  var W2 = 2*Math.PI*Math.max(1, Math.round(TOTAL/5600))/TOTAL;

  function ease(x){ return x<0?0:(x>1?1:1-Math.pow(1-x,3)); }
  function cl(x){ return Math.max(0, Math.min(1, x)); }
  // M-100 — MOLA/overshoot: o elemento passa ~15% do alvo e assenta com física de
  // mola (movimento com massa = "colocado por alguém", não fade chapado de template).
  // Usar SÓ em transform (translate/scale), NUNCA em opacity (senão pisca).
  function spring(x){ if(x<=0)return 0; if(x>=1)return 1; var z=0.35,w=8,wd=w*Math.sqrt(1-z*z);
    return 1-Math.exp(-z*w*x)*(Math.cos(wd*x)+(z/Math.sqrt(1-z*z))*Math.sin(wd*x)); }
  function sceneOpacity(win, tt){ var a=win[0], b=win[1]; if(tt<a-300||tt>b+250) return 0;
    return cl(Math.min(ease((tt-a)/320), 1-ease((tt-(b-280))/320))); }

  window.seek = function(tt){
    document.getElementById('prog').style.width = (cl(tt/TOTAL)*1080)+'px';
    for (var j=0;j<dots.length;j++){ var dd=dots[j]; var ph=+dd.dataset.ph;
      dd.style.transform = 'translateY('+(Math.sin(tt*W1+ph)*14)+'px)';
      dd.style.opacity = 0.18 + 0.22*Math.abs(Math.sin(tt*W2+ph)); }
    els.forEach(function(el,i){
      var win = WIN[i]; var a=win[0], b=win[1];
      // M-100 — HOOK VIVO: a cena 0 entra 100% em t=0 (SEM fade-in que queima os
      // 1,5s mais valiosos), só faz o fade-OUT no fim; e respira (micro-scale) pra
      // não parecer print parado. Demais cenas: fade normal.
      if (i===0) {
        el.style.opacity = cl(1 - ease((tt-(b-280))/320));
        el.style.transform = 'scale('+(1+0.012*Math.sin(tt/1400))+') translateY('+(2*Math.sin(tt/1700))+'px)';
      } else {
        el.style.opacity = sceneOpacity(win, tt);
      }
      var bg = el.querySelector('.imgwrap img'); // Ken Burns sutil na imagem
      if (bg) bg.style.transform = 'scale('+(1.0 + 0.08*cl((tt-a)/Math.max(1,(b-a))))+')';
      if (el.dataset.type === 'stat') {
        var num = el.querySelector('.bignum'); var target = num.dataset.num;
        var m = String(target).match(/^(\\D*)(\\d+(?:[.,]\\d+)?)(\\D*)$/);
        var p = cl((tt-a-200)/1300);
        if (m) num.textContent = m[1] + Math.round(ease(p)*parseFloat(m[2].replace(',','.'))) + m[3];
        else num.textContent = target;
        num.style.transform = 'translateY('+((1-spring(p))*26)+'px) scale('+(0.92+0.08*ease(p))+')';
      } else if (el.dataset.type === 'list') {
        var items = el.querySelectorAll('.item');
        for (var k=0;k<items.length;k++){ var it=items[k];
          var pp = cl((tt-(a+650+k*420))/420);
          it.style.opacity = ease(pp); it.style.transform = 'translateX('+((1-spring(pp))*-40)+'px)'; }
      } else if (el.dataset.type === 'cta') {
        var p2 = cl((tt-a)/450); var pulse = 1+0.04*Math.sin(Math.max(0,tt-a)/200);
        el.querySelector('.pill').style.transform = 'scale('+((0.82+0.18*spring(p2))*pulse)+')';
      }
      // M-102 — ícone da cena: entra com mola (scale + settle da rotação) e flutua sutil.
      var ic = el.querySelector('.iconsvg');
      if (ic) { var pi = cl((tt-a-100)/520);
        ic.style.opacity = ease(pi);
        ic.style.transform = 'scale('+(0.55+0.45*spring(pi))+') rotate('+((1-spring(pi))*-10)+'deg) translateY('+(5*Math.sin(tt/1100))+'px)'; }
    });
  };
  window.__TOTAL_MS__ = TOTAL;
  window.seek(0); window.__ready = true;
</script>
</body>
</html>`;

/**
 * Injeta o payload de dados no template (substitui o marcador por um
 * `<script>window.__DATA__=...</script>`). Determinístico, prod-safe.
 */
export function renderTemplateWithData(data: AnimReelData): string {
  // M-102 — injeta também os ícones Lucide (piso de visual por cena sem cota).
  const payload = { ...data, icons: REEL_ICONS };
  const json = JSON.stringify(payload).replace(/<\/script>/gi, "<\\/script>");
  return REEL_TEMPLATE_HTML.replace(
    REEL_DATA_MARKER,
    `<script>window.__DATA__=${json};</script>`
  );
}
