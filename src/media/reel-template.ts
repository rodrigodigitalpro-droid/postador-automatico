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

import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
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
  /**
   * M-112 #video-de-fundo — CONTRATO V5: vídeo de fundo REAL da cena (b-roll
   * Pexels/Pixabay grátis). Aqui no template é o NOME DE ARQUIVO RELATIVO ao HTML
   * (ex.: "scene_0.mp4"); o builder recebe o CAMINHO ABSOLUTO do chamador, copia o
   * mp4 pro dir temp como scene_<i>.mp4 e reescreve este campo pro nome relativo
   * ANTES do render. Presente → o <video> roda full-bleed atrás de TUDO (prioridade
   * sobre image/wordmark/ícone); ausente → comportamento atual (imagem/ícone/gradiente).
   */
  video?: string;
  /** M-102 — nome do ícone Lucide (piso quando não há imagem/screenshot). */
  icon?: string;
  /**
   * M-107 #4 — WORDMARK: nome da ferramenta citada na fala (ex.: "Canva"). Quando
   * presente e a cena NÃO tem imagem/screenshot, renderiza o NOME grande no lugar
   * do ícone genérico — âncora de reconhecimento > ícone abstrato. Vem do
   * roteador visual (domínio de brollDomains sem TLD, capitalizado).
   */
  wordmark?: string;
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
  /**
   * M-106 #5a — narração COMPLETA falada em cada cena (alinhada por índice a
   * `scenes`), insumo da legenda KARAOKÊ aproximada (palavras distribuídas
   * proporcionalmente na janela da cena). Ausente → sem legenda (comportamento
   * anterior).
   */
  narrations?: string[];
  /** M-106 #7a — tarja VERMELHA no kicker do hook (doutrina M-54). Default on. */
  redHook?: boolean;
  /**
   * M-107 #5 — NAME-REVEAL: palavra/nome GIGANTE renderizado na ÚLTIMA cena
   * (acima da pill de CTA), em cor de accent com glow e scale-in por mola —
   * cartão de memorização (nome da ferramenta citada ou o @handle). Ausente →
   * sem reveal (comportamento anterior).
   */
  reveal?: string;
}

export const REEL_TEMPLATE_HTML = `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8" />
<style>
  /*__FONTS__*/
  * { margin: 0; padding: 0; box-sizing: border-box; }
  html, body { width: 1080px; height: 1920px; overflow: hidden; background: #07070c; }
  #stage {
    position: relative; width: 1080px; height: 1920px;
    /* M-106 #4 — Inter PRIMEIRO (com @font-face embutido): antes o Segoe UI do
       Windows vencia e o reel saía com tipografia diferente do carrossel. */
    font-family: 'Inter', 'Segoe UI', 'Arial', sans-serif;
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
  /* M-112 #video-de-fundo — VÍDEO REAL full-bleed atrás da cena (b-roll grátis).
     object-fit:cover pra preencher 9:16 sem barra. muted+preload pra seek rápido. */
  .vidwrap { position: absolute; inset: 0; overflow: hidden; z-index: 0; }
  .vidwrap video { width: 100%; height: 100%; object-fit: cover; }
  /* SCRIM de legibilidade sobre o vídeo: mais escuro embaixo (~55% legenda/CTA) e
     leve em cima (~25% hook), pra o karaokê amarelo e a tarja lerem sobre qualquer
     clipe. Duas camadas separadas = controle fino do topo x base. */
  .vidscrim { position: absolute; inset: 0;
              background:
                linear-gradient(180deg, rgba(7,7,12,.30) 0%, rgba(7,7,12,.12) 22%,
                                        rgba(7,7,12,.34) 38%, rgba(7,7,12,.34) 62%,
                                        rgba(7,7,12,.58) 82%, rgba(7,7,12,.75) 100%); }
  .scene > *:not(.imgwrap):not(.vidwrap) { position: relative; z-index: 1; }
  /* M-112 — cena com vídeo de fundo: sombra dura em todo texto (prova com
     clipes saturados mostrou kicker/título sem contraste; com footage real o
     scrim ajuda, a sombra GARANTE). */
  .scene.has-video .kicker, .scene.has-video .title, .scene.has-video .stext,
  .scene.has-video .item, .scene.has-video .bignum, .scene.has-video .reveal-name {
    text-shadow: 0 2px 14px rgba(0,0,0,.85), 0 0 3px rgba(0,0,0,.9); }
  .kicker { font-size: 38px; font-weight: 800; letter-spacing: 6px; text-transform: uppercase;
            color: var(--accent,#ff9a3c); margin-bottom: 26px; }
  .bignum { font-size: 340px; font-weight: 900; line-height: .9; letter-spacing: -8px;
            background: linear-gradient(180deg,#ffe6b0 0%, var(--accent,#ff7a18) 68%, #ff3d2e 100%);
            -webkit-background-clip: text; background-clip: text; color: transparent; }
  /* M-106 #4 — manchetes na MESMA família do carrossel (Archivo Black). */
  .big, .bignum { font-family: 'Archivo Black', 'Inter', 'Segoe UI', sans-serif; }
  /* M-106 #7a — TARJA VERMELHA do hook (doutrina M-54 @odanilogato): o kicker da
     cena 0 vira pílula vermelha — cor PRÓPRIA (não o accent da marca) porque a
     função é interrupção de scroll, não identidade. Gated por DATA.redHook. */
  .redkick { display: inline-block; background: #e11d2e; color: #fff;
             padding: 12px 30px; border-radius: 14px; }
  /* M-106 #5a — legenda KARAOKÊ (palavra acesa acompanha a narração).
     M-107 #10 (régua concorrentes): base BRANCA, palavra ATIVA em AMARELO vivo
     (#FFE600) com CONTORNO PRETO forte em TODA a legenda (leitura sem som);
     reposicionada mais ao centro-baixo (bottom 420px) e maior (54px). 3/4 dos
     reels de referência usam exatamente amarelo+contorno no centro. */
  .cap { position: absolute; left: 60px; right: 60px; bottom: 420px; z-index: 3;
         text-align: center; font-size: 54px; font-weight: 900; line-height: 1.25;
         color: #ffffff;
         -webkit-text-stroke: 2px #000;
         text-shadow: 0 3px 0 #000, 0 -3px 0 #000, 3px 0 0 #000, -3px 0 0 #000,
                      3px 3px 0 #000, -3px -3px 0 #000, 3px -3px 0 #000, -3px 3px 0 #000,
                      0 4px 18px rgba(0,0,0,.9); }
  .cap .on { color: #FFE600; transform: scale(1.08); display: inline-block; }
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
  /* M-107 #4 — WORDMARK: nome da ferramenta grande no lugar do ícone (âncora de
     reconhecimento). Archivo, branco com stroke fino na cor de accent. */
  .wordmark { font-family: 'Archivo Black', 'Inter', 'Segoe UI', sans-serif;
              font-size: 90px; font-weight: 900; line-height: 1; letter-spacing: -1px;
              color: #fff; -webkit-text-stroke: 3px var(--accent,#7c5cff);
              margin-bottom: 46px; opacity: 0; will-change: transform;
              text-shadow: 0 0 30px color-mix(in srgb, var(--accent,#7c5cff) 55%, transparent); }
  /* M-107 #5 — NAME-REVEAL gigante no frame final (acima da pill de CTA):
     ~86% da largura, Archivo Black, accent com glow forte, scale-in por mola. */
  .reveal { font-family: 'Archivo Black', 'Inter', 'Segoe UI', sans-serif;
            font-size: 168px; font-weight: 900; line-height: .92; letter-spacing: -4px;
            color: var(--accent,#7c5cff); text-transform: uppercase;
            margin-bottom: 40px; opacity: 0; will-change: transform;
            text-shadow: 0 0 44px color-mix(in srgb, var(--accent,#7c5cff) 75%, transparent),
                         0 0 90px color-mix(in srgb, var(--accent,#7c5cff) 45%, transparent);
            max-width: 960px; white-space: nowrap; }
</style>
</head>
<body>
<div id="stage"><div class="progress" id="prog"></div><div class="cap" id="cap"></div><div class="handle" id="handle"></div></div>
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
    var isLast = (i === DATA.scenes.length - 1);
    var el = document.createElement('div'); el.className = sc.video ? 'scene has-video' : 'scene'; el.dataset.type = sc.type;
    if (sc.type === 'stat') {
      el.innerHTML = '<div class="kicker">'+(sc.kicker||'')+'</div>'
        + '<div class="bignum" data-num="'+(sc.number||'')+'">0</div>'
        + '<div class="line">'+hl(sc.text)+'</div><div class="accent"></div>';
    } else if (sc.type === 'list') {
      el.innerHTML = '<div class="kicker">'+(sc.kicker||'')+'</div>'
        + '<div class="big">'+hl(sc.title)+'</div>'
        + (sc.items||[]).map(function(it){ return '<div class="item">'+hl(it)+'</div>'; }).join('');
    } else if (sc.type === 'cta') {
      // M-107 #5 — NAME-REVEAL gigante ACIMA da pill quando DATA.reveal existe
      // (só na última cena, que é a de CTA). Cartão de memorização da keyword.
      // M-112d — tamanho auto-ajustado pra UMA linha (168px até ~9 chars;
      // handles longos tipo "@inteligenciafelix" encolhem proporcionalmente,
      // com piso de 64px). Determinístico: função só do comprimento.
      var rvTxt = String(DATA.reveal || '');
      var rvSize = Math.max(64, Math.min(168, Math.floor(1500 / Math.max(1, rvTxt.length))));
      var revealHtml = (isLast && DATA.reveal)
        ? '<div class="reveal" style="font-size:'+rvSize+'px">'+rvTxt+'</div>' : '';
      el.innerHTML = revealHtml
        + '<div class="pill">'+(sc.pill||'')+'</div>'
        + '<div class="line" style="margin-top:40px">'+hl(sc.text)+'</div>';
    } else {
      el.innerHTML = '<div class="kicker">'+(sc.kicker||'')+'</div><div class="big">'+hl(sc.title||sc.text)+'</div>';
    }
    // M-106 #7a — hook com TARJA VERMELHA (doutrina M-54): kicker da cena 0
    // vira pílula vermelha; DATA.redHook===false desliga (decisão de marca).
    if (i === 0 && DATA.redHook !== false) {
      var kk = el.querySelector('.kicker'); if (kk) kk.classList.add('redkick');
    }
    // M-112 #video-de-fundo — VÍDEO REAL de fundo tem PRIORIDADE ABSOLUTA (a arquitetura
    // V5 inverte: cada cena é um clipe de PROVA, texto por cima). muted+playsinline+
    // preload=auto pra o seek local ser instantâneo; o scrim garante legibilidade.
    // window.seek posiciona o currentTime deste <video> por cena ATIVA (com loop).
    if (sc.video) el.insertAdjacentHTML('afterbegin',
      '<div class="vidwrap"><video muted playsinline preload="auto" src="'+sc.video+'"></video><div class="vidscrim"></div></div>');
    // imagem de fundo gratis (opcional) ATRAS do conteudo + veu escuro
    else if (sc.image) el.insertAdjacentHTML('afterbegin',
      '<div class="imgwrap"><img src="'+sc.image+'" alt=""><div class="imgveil"></div></div>');
    // M-107 #4 — WORDMARK (a fala cita ferramenta e nao houve screenshot/imagem):
    // o NOME grande vira o visual central, no lugar do icone abstrato. Prioridade
    // sobre o icone (âncora de reconhecimento > glifo generico). Nao no stat.
    else if (sc.wordmark && sc.type !== 'stat' && sc.type !== 'cta')
      el.insertAdjacentHTML('afterbegin',
        '<div class="wordmark">'+String(sc.wordmark)+'</div>');
    // M-102 — ICONE (piso sem cota) quando nao ha imagem/wordmark e nao e stat (o numero e o visual)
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

  // ── M-106 #5a — KARAOKÊ aproximado (sem cota, sem rede): distribui as
  // palavras da NARRAÇÃO de cada cena proporcionalmente ao tamanho da palavra
  // dentro da janela da cena. Aproximação determinística (±100-200ms) que vale
  // para QUALQUER voz (Charon/Edge) — não depende de word boundaries do TTS.
  var CAPS = [];
  (DATA.narrations || []).forEach(function(txt, i){
    var win = WIN[i];
    if (!win || !txt) { CAPS.push(null); return; }
    var ws = String(txt).trim().split(/\\s+/).filter(Boolean);
    if (!ws.length) { CAPS.push(null); return; }
    var tot = 0; ws.forEach(function(w){ tot += w.length + 1; });
    var start = win[0] + 120, span = Math.max(400, (win[1]-win[0]) - 360), acc = 0;
    CAPS.push(ws.map(function(w){
      var d = (w.length + 1) / tot * span; var s = start + acc; acc += d;
      return { w: w, a: s, b: s + d };
    }));
  });
  var capEl = document.getElementById('cap');
  var capKey = '';

  window.seek = function(tt){
    document.getElementById('prog').style.width = (cl(tt/TOTAL)*1080)+'px';
    for (var j=0;j<dots.length;j++){ var dd=dots[j]; var ph=+dd.dataset.ph;
      dd.style.transform = 'translateY('+(Math.sin(tt*W1+ph)*14)+'px)';
      dd.style.opacity = 0.18 + 0.22*Math.abs(Math.sin(tt*W2+ph)); }

    // legenda karaokê: acha a cena ativa e acende a palavra corrente (chunks de 6)
    var ci = -1;
    for (var q=0;q<WIN.length;q++){ if (tt>=WIN[q][0] && tt<WIN[q][1]) { ci=q; break; } }
    // review M-112 — publica a cena ativa pro __seeking() checar SÓ o vídeo dela.
    window.__currentScene = ci;
    var words = (ci>=0) ? CAPS[ci] : null;
    if (words && words.length) {
      var wi = 0;
      for (var u=0;u<words.length;u++){ if (tt>=words[u].a) wi=u; else break; }
      var cs = wi - (wi % 6);
      var key = ci + ':' + cs + ':' + wi;
      if (key !== capKey) {
        capKey = key;
        capEl.innerHTML = words.slice(cs, cs+6).map(function(x, k){
          return '<span'+((cs+k)===wi?' class="on"':'')+'>'+x.w+'</span>';
        }).join(' ');
      }
      capEl.style.opacity = 1;
    } else if (capKey !== '') { capKey=''; capEl.innerHTML=''; }

    els.forEach(function(el,i){
      var win = WIN[i]; var a=win[0], b=win[1];
      var isLast = (i === els.length - 1);
      var enter = cl((tt-a)/320), exit = cl((tt-(b-280))/320);
      // M-100 — HOOK VIVO: a cena 0 entra 100% em t=0 (SEM fade-in que queima os
      // 1,5s mais valiosos). M-106 #4 — a ÚLTIMA cena NÃO faz fade-out: segura o
      // CTA em 100% até o fim (antes o reel morria em ~1s de tela preta; no
      // replay o corte seco pro hook vira transição natural).
      if (i===0) {
        el.style.opacity = isLast ? 1 : cl(1 - ease(exit));
      } else if (isLast) {
        el.style.opacity = cl(ease(enter));
      } else {
        el.style.opacity = sceneOpacity(win, tt);
      }
      // M-106 #5c — WHIP: cena entra deslizando de +90px e sai para -70px
      // (transição com DIREÇÃO, não só fade). Sem blur (caro por frame).
      var wx = (1-spring(enter))*90 - (isLast?0:ease(exit)*70);
      var breathe = (i===0) ? ' scale('+(1+0.012*Math.sin(tt/1400))+') translateY('+(2*Math.sin(tt/1700))+'px)' : '';
      el.style.transform = 'translateX('+wx+'px)' + breathe;
      // M-106 #5b — micro-BEATS a cada ~2,5s: régua @odanilogato manda nada
      // parado >2,5s. beat alterna a direção do pan/sway (determinístico em t).
      var beat = Math.floor(Math.max(0, tt-a)/2500);
      var pb = spring(cl(((Math.max(0,tt-a))%2500)/450));
      var dir = (beat%2===0)?1:-1;
      var bg = el.querySelector('.imgwrap img'); // Ken Burns + pan por beat
      if (bg) bg.style.transform = 'scale('+(1.02 + 0.08*cl((tt-a)/Math.max(1,(b-a))))+') translateX('+(dir*14*pb)+'px)';
      // M-112 #video-de-fundo — SEEK DETERMINÍSTICO do clipe de fundo: posiciona o
      // currentTime = (t - início da cena)/1000, com LOOP (modulo pela duração do
      // clipe) se o vídeo for mais curto que a cena. Só na cena ATIVA (i===ci) —
      // as outras ficam pausadas no frame 0 (barato e evita seeks fantasmas). O
      // builder aguarda !__seeking() antes do screenshot pra o frame já estar pronto.
      var vid = el.querySelector('.vidwrap video');
      if (vid) {
        if (i === ci && vid.readyState >= 1 && vid.duration > 0) {
          var want = Math.max(0, (tt - a) / 1000);
          var vd = vid.duration; // isFinite garantido por readyState>=1 + duration>0
          if (isFinite(vd) && vd > 0.05) want = want % vd; // LOOP
          // só re-seeka se moveu o bastante (evita spam de seeks idênticos entre frames)
          if (Math.abs(vid.currentTime - want) > 0.008) vid.currentTime = want;
        }
      }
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
        // M-107 #5 — NAME-REVEAL: entra ANTES da pill (p ~0), scale-in por mola de
        // 0.4→1 com glow ja no CSS. Segura em 100% ate o fim (cena final sem fade).
        var rv = el.querySelector('.reveal');
        if (rv) { var pr = cl((tt-a-60)/560);
          rv.style.opacity = ease(pr);
          rv.style.transform = 'scale('+(0.4+0.6*spring(pr))+')'; }
      }
      // M-102 — ícone da cena: entra com mola (scale + settle da rotação) e flutua
      // sutil. M-106 #5b: sway lateral por beat (acompanha o ritmo de 2,5s).
      var ic = el.querySelector('.iconsvg');
      if (ic) { var pi = cl((tt-a-100)/520);
        ic.style.opacity = ease(pi);
        ic.style.transform = 'scale('+(0.55+0.45*spring(pi))+') rotate('+((1-spring(pi))*-10)+'deg) translateY('+(5*Math.sin(tt/1100))+'px) translateX('+(dir*10*pb)+'px)'; }
      // M-107 #4 — WORDMARK: entra com mola (scale 0.6→1) e sway por beat, como o
      // ícone (mesmo ritmo). É o visual central da cena quando a fala cita ferramenta.
      var wm = el.querySelector('.wordmark');
      if (wm) { var pw = cl((tt-a-100)/520);
        wm.style.opacity = ease(pw);
        wm.style.transform = 'scale('+(0.6+0.4*spring(pw))+') translateY('+(4*Math.sin(tt/1200))+'px) translateX('+(dir*10*pb)+'px)'; }
    });
  };
  // M-112 #video-de-fundo — SINCRONIA com o builder (captura frame a frame):
  //  • __videosReady(): TODAS as <video> têm readyState>=2 (HAVE_CURRENT_DATA) —
  //    o builder espera isso ANTES do loop (teto 10s) pra o 1º frame já ter pixel;
  //  • __seeking(): ALGUMA <video> está com seeking===true — o builder aguarda
  //    !__seeking() (poll ~10ms, teto 500ms/frame) DEPOIS de seek(t) e ANTES do
  //    screenshot, garantindo que o frame capturado reflete o currentTime pedido.
  var __vids = Array.prototype.slice.call(document.querySelectorAll('.vidwrap video'));
  window.__videosReady = function(){
    return __vids.every(function(v){ return v.readyState >= 2; });
  };
  window.__seeking = function(){
    // review M-112 — só o vídeo da CENA ATIVA importa: esperar seek de vídeo
    // invisível desperdiçava até 500ms/frame. Sem cena ativa → checa todos
    // (estado inicial, antes do 1º seek).
    var ci = window.__currentScene;
    if (ci == null || ci < 0) {
      return __vids.some(function(v){ return v.seeking === true; });
    }
    var sc = document.querySelectorAll('.scene')[ci];
    if (!sc) return false;
    var v = sc.querySelector('.vidwrap video');
    return v ? v.seeking === true : false;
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
  ).replace("/*__FONTS__*/", embeddedFontsCss());
}

// ── M-106 #4 — FONTES DA MARCA EMBUTIDAS (Inter + Archivo Black) ──
// Sem @font-face, o Chrome do puppeteer renderizava a pilha no Segoe UI da
// máquina — tipografia diferente do carrossel (que usa os .ttf no Pillow).
// Os .ttf já são empacotados no deploy (additionalFiles do trigger.config);
// aqui viram data URI base64 no <style>. Falha → CSS vazio (cai na pilha
// de sistema, nunca quebra o render). Cache de módulo (lê o disco 1x).
let FONTS_CSS_CACHE: string | null = null;
function embeddedFontsCss(): string {
  if (FONTS_CSS_CACHE !== null) return FONTS_CSS_CACHE;
  try {
    const candidates = [
      join(process.cwd(), "src", "python", "fonts"),
      join(process.cwd(), "python", "fonts"),
      join(process.cwd(), "fonts"),
    ];
    const dir = candidates.find((d) => existsSync(join(d, "Inter-Bold.ttf")));
    if (!dir) {
      console.warn("[reel-template] fonts .ttf não encontradas — usando pilha de sistema");
      FONTS_CSS_CACHE = "";
      return FONTS_CSS_CACHE;
    }
    const b64 = (f: string) => readFileSync(join(dir, f)).toString("base64");
    FONTS_CSS_CACHE =
      `@font-face{font-family:'Inter';src:url(data:font/ttf;base64,${b64("Inter-Bold.ttf")}) format('truetype');font-weight:100 900;}` +
      `@font-face{font-family:'Archivo Black';src:url(data:font/ttf;base64,${b64("ArchivoBlack-Regular.ttf")}) format('truetype');}`;
  } catch (err) {
    console.warn(
      `[reel-template] falha ao embutir fontes: ${err instanceof Error ? err.message : String(err)}`
    );
    FONTS_CSS_CACHE = "";
  }
  return FONTS_CSS_CACHE;
}
