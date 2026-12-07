/**
 * page-capture — P-0009/T-02 (Playbook §8.18.6, RB02, RB26, RB29): a captura
 * REAL da página oficial, no mesmo Chrome do reel animado (resolveChromePath).
 *
 *   - só em domínio de `fontes_oficiais` (fora da lista: recusa);
 *   - nenhuma mudança no DOM antes da leitura (não fecha aviso, não clica);
 *   - página com erro, sem texto ou atrás de login: null com o motivo, nunca
 *     captura parcial;
 *   - o DESTINO é parâmetro: `r2` em produção, `pasta` no ensaio fora da
 *     produção. Sem destino, a função recusa.
 *
 * Nesta etapa (Threads em texto) só o texto visível é usado; o print vai junto
 * para o Revisor ver o que o robô leu.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { resolveChromePath } from "./anim-reel-builder.js";

export type DestinoCaptura =
  | { tipo: "pasta"; caminho: string }
  | { tipo: "r2"; enviar: (chave: string, png: Buffer) => Promise<string> };

export interface Captura {
  url: string;
  urlFinal: string;
  capturaEm: string;
  texto: string;
  /** as tabelas da página, com a imagem de marca lida como ✓ ou ✗ (o innerText perde a marca) */
  tabelas?: string[][][];
  /**
   * Volta 3 do Revisor: o cartão de cada plano, com o texto inteiro (o preço
   * e a condição da cobrança ao lado dele) e os itens que a página marca com
   * ícone de aviso (limites, não capacidades).
   */
  cartoes?: CartaoDoPlano[];
  /** caminho local (ensaio) ou URL do R2 (produção) do print inteiro */
  arquivo: string | null;
}

/** O cartão de um plano na página de preços (volta 3 do Revisor). */
export interface CartaoDoPlano {
  /** o nome do plano, como a regra da ferramenta escreve */
  plano: string;
  /** o texto visível do cartão (até 800 caracteres) */
  texto: string;
  /** os itens do cartão que a página marca com ícone de aviso (ex.: "Has watermark") */
  avisos: string[];
}

export type ResultadoCaptura = { ok: true; captura: Captura } | { ok: false; motivo: string };

/**
 * Roda no navegador (string, como o resto). O item de lista é AVISO quando o
 * ícone dele diz aviso (alt, aria-label, title ou classe com warn, alert,
 * caution, exclam, aviso, limit, cross, close, minus) ou quando o ícone é
 * DIFERENTE do ícone da maioria dos itens da mesma lista (a lista usa o
 * mesmo ✓ em tudo; o OpusClip marca "Has watermark" com um triângulo, sem
 * texto alternativo). Define `ehItem(el)` e `itemEhAviso(item)`.
 */
const JS_AVISO_FN = `
  const SEL_ITEM = 'li,[role=listitem],[class*=list-item],[class*=listItem],[class*=feature-item]';
  const ehItem = (el) => el && el.closest ? el.closest(SEL_ITEM) : null;
  const icone = (item) => item.querySelector('svg,img,[role=img],i[class]');
  const assinatura = (ic) => { if (!ic) return '-';
    if (ic.tagName.toLowerCase() === 'svg') { const ps = [...ic.querySelectorAll('path,line,polyline,circle,rect,polygon')];
      return 'svg:' + ps.length + ':' + ps.map((p) => (p.getAttribute('d') || p.tagName).slice(0, 24)).join('|'); }
    return (ic.getAttribute('src') || ic.getAttribute('class') || ic.tagName).slice(0, 120); };
  const rotulo = (ic) => ic ? [ic.getAttribute('alt'), ic.getAttribute('aria-label'), ic.getAttribute('title'), ic.getAttribute('class'), ic.getAttribute('src'), ic.getAttribute('data-icon')].filter(Boolean).join(' ').toLowerCase() : '';
  const itemEhAviso = (item) => { const ic = icone(item); if (!ic) return false;
    if (/warn|alert|caution|exclam|aviso|aten[cç]|limit|cross|close|minus|x-mark|xmark|not-included|unavailable/.test(rotulo(ic))) return true;
    const pai = item.parentElement; if (!pai) return false;
    const irmaos = [...pai.children].filter((c) => c.matches && c.matches(SEL_ITEM));
    if (irmaos.length < 3) return false;
    const conta = new Map(); for (const i of irmaos) { const a = assinatura(icone(i)); conta.set(a, (conta.get(a) || 0) + 1); }
    let maioria = null, n = 0; for (const [a, k] of conta) if (k > n) { maioria = a; n = k; }
    return n >= 2 && assinatura(ic) !== maioria; };
`;

/**
 * Roda no navegador: o cartão de cada plano. O título do plano é um elemento
 * visível, fora de tabela, cujo texto é só o nome do plano; o cartão é o maior
 * ancestral que só contém o título DESTE plano.
 */
const JS_CARTOES = `(planos) => {
  ${JS_AVISO_FN}
  const visivel = (e) => { const cs = getComputedStyle(e); return cs.visibility !== 'hidden' && cs.display !== 'none' && e.getClientRects().length > 0; };
  const titulos = [];
  for (const e of document.body.querySelectorAll('*')) {
    // aba, botão e link com o nome do plano não são o título do cartão
    if (e.closest('table,nav,footer,select,option,script,style,button,a,[role=tab],[role=tablist]')) continue;
    if (e.childElementCount > 0 && !/^H[1-6]$/.test(e.tagName)) continue;
    const t = (e.innerText || '').trim().toLowerCase();
    const p = planos.find((x) => x.toLowerCase() === t);
    if (p && visivel(e)) titulos.push([p, e]);
  }
  const out = [];
  for (const plano of planos) {
    // o mesmo nome pode aparecer em mais de um lugar (cabeçalho fixo, resumo):
    // vale o cartão com mais texto
    let cartao = null;
    for (const [p, e] of titulos) { if (p !== plano) continue;
      let c = null;
      for (let a = e.parentElement; a && a !== document.body; a = a.parentElement) {
        if (titulos.some(([q, f]) => q !== plano && a.contains(f))) break;
        c = a;
      }
      if (c && (!cartao || (c.innerText || '').length > (cartao.innerText || '').length)) cartao = c;
    }
    if (!cartao) continue;
    const texto = (cartao.innerText || '').replace(/\\u00a0/g, ' ').replace(/[ \\t]+/g, ' ').replace(/\\n+/g, ' · ').trim().slice(0, 800);
    const avisos = [...cartao.querySelectorAll(SEL_ITEM)].filter((i) => visivel(i) && itemEhAviso(i)).map((i) => (i.innerText || '').trim().replace(/\\s+/g, ' ')).filter(Boolean);
    out.push({ plano, texto, avisos: [...new Set(avisos)] });
  }
  return out;
}`;

/** PURO — o domínio está em fontes_oficiais (ou é subdomínio de um deles)? */
export function dominioOficial(url: string, fontesOficiais: readonly string[]): boolean {
  let host: string;
  try {
    const u = new URL(url);
    if (u.protocol !== "https:") return false;
    host = u.hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return false;
  }
  return fontesOficiais.some((d) => {
    const dom = d.toLowerCase().replace(/^www\./, "");
    return host === dom || host.endsWith(`.${dom}`);
  });
}

/** PURO — a página parece login, erro ou bloqueio (sem texto útil)? */
export function motivoPaginaInutil(texto: string, status: number | null): string | null {
  if (status !== null && status >= 400) return `página respondeu ${status}`;
  const t = texto.replace(/\s+/g, " ").trim();
  if (t.length < 200) return "página sem texto suficiente (login, bloqueio ou erro)";
  if (/^(sign in|faça login|entrar)\b/i.test(t) && t.length < 600) return "página atrás de login";
  return null;
}

/**
 * Abre a página: espera o `load` (até 45 s) e depois a rede acalmar por até
 * 10 s. Página que nunca para de buscar (ensaio de 06/12: elevenlabs.io
 * passou dos 45 s no `networkidle2`) segue com o que já carregou; o texto
 * curto ou a página de erro continuam barrados por `motivoPaginaInutil`.
 */
async function abrir(
  page: { goto: (u: string, o: { waitUntil: "load"; timeout: number }) => Promise<{ status(): number } | null>; waitForNetworkIdle: (o: { idleTime: number; timeout: number }) => Promise<unknown> },
  url: string
): Promise<{ status(): number } | null> {
  const resp = await page.goto(url, { waitUntil: "load", timeout: 45_000 });
  await page.waitForNetworkIdle({ idleTime: 800, timeout: 10_000 }).catch(() => {});
  return resp;
}

/**
 * A largura (px de CSS) em que o carrossel lê a página e recorta os trechos:
 * a de celular. O texto que vai ao Gemini sai na MESMA largura, para ele só
 * escolher o que o recorte consegue mostrar (ensaio de 06/12: no Submagic, os
 * planos ficam em abas no celular e o Starter não aparece).
 */
export const LARGURA_DO_RECORTE = 390;

/** PURO — o trecho está no texto da página (sem caixa, espaços normalizados)? */
export function trechoNaPagina(trecho: string, textoDaPagina: string): boolean {
  const norm = (s: string) => s.replace(/ /g, " ").replace(/\s+/g, " ").trim().toLowerCase();
  const t = norm(trecho);
  return t.length >= 3 && norm(textoDaPagina).includes(t);
}

/** O contexto de um recorte: a linha da tabela, o cabeçalho, o plano e o bloco. */
export interface ContextoRecorte {
  /** as células da linha da tabela em que o trecho está (imagem de "sim" vira ✓; outra imagem vira ✗) */
  linha: string[] | null;
  /** o cabeçalho da tabela (1ª linha) */
  cabecalho: string[] | null;
  /** o plano do trecho: o cabeçalho da coluna dele, ou o cartão de plano que o contém */
  plano: string | null;
  /** o texto do bloco do trecho (até 300 caracteres) */
  bloco: string;
  /** volta 3: o item de lista do trecho tem ícone de aviso (é limite, não capacidade) */
  aviso?: boolean;
}

/** Um recorte real da página, com a caixa do trecho em fração do recorte (para o sublinhado da F03). */
export interface Recorte {
  trecho: string;
  url: string;
  urlFinal: string;
  capturaEm: string;
  /** caminho local (ensaio) ou URL do R2 (produção) */
  arquivo: string;
  larguraPx: number;
  alturaPx: number;
  /** densidade do print (px do bitmap por px de CSS) */
  densidade: number;
  /** caixas do TEXTO do trecho (uma por linha), em fração do recorte: [x0, y0, x1, y1] */
  caixas: Array<[number, number, number, number]>;
  /** o menor tamanho de letra (px de CSS) entre os textos do recorte */
  menorTextoCssPx: number | null;
  /** linhas de texto que a borda do recorte corta ao meio (tem de ser 0) */
  textoPartido?: number;
  /** T-05: a borda andou para tirar uma faixa colorida (fundo de bloco cortado pela metade) */
  faixaCortada?: boolean;
  contexto?: ContextoRecorte;
}

export type ResultadoRecorte = { ok: true; recorte: Recorte } | { ok: false; trecho: string; motivo: string };

/**
 * T-05 (volta 4 do Revisor, BP-03): a faixa colorida na borda do recorte. O
 * recorte do 1º L3 do Submagic saiu com uma faixa rosa no alto: o fundo do
 * bloco de cima do cartão entrava pela metade (o texto dele ficava fora, e a
 * regra do texto partido não pega fundo sem texto). Regra: bloco pintado com
 * fundo diferente do fundo do trecho, que CRUZA a borda de cima (ou de baixo)
 * do recorte e termina antes do trecho, empurra a borda para fora dele. O
 * trecho nunca é cortado. Roda no navegador e no teste (mesma string).
 * `faixas` = [topo, base] de cada bloco pintado, em px da janela.
 */
export const JS_FAIXA_FN = `function bordasSemFaixa(y0, y1, ty0, ty1, faixas) {
  for (let volta = 0; volta < 6; volta++) { let mudou = false;
    for (const [t, b] of faixas) {
      if (t < y0 - 0.5 && b > y0 + 0.5 && b <= ty0) { y0 = b; mudou = true; }
      if (b > y1 + 0.5 && t < y1 - 0.5 && t >= ty1) { y1 = t; mudou = true; }
    }
    if (!mudou) break; }
  return [y0, y1];
}`;

/** A mesma regra em TypeScript (para o teste). PURO. */
export const bordasSemFaixa = new Function(`${JS_FAIXA_FN}; return bordasSemFaixa;`)() as (
  y0: number,
  y1: number,
  ty0: number,
  ty1: number,
  faixas: ReadonlyArray<readonly [number, number]>
) => [number, number];

/**
 * Roda no navegador (string, sem depender do lib "dom" no typecheck).
 *   1. acha o trecho no texto visível, mesmo partido em vários nós ("60
 *      credits" + ícone + "per month"), e mede as caixas do TEXTO dele;
 *   2. recusa o trecho que atravessa células de tabela ou que algo cobre
 *      (aviso de cookies, login); rolar não muda o DOM;
 *   3. lê o contexto: a linha da tabela (imagem de marca vira ✓ ou ✗), o
 *      cabeçalho, o plano (a coluna ou o cartão de plano) e o bloco;
 *   4. o recorte: na largura do cartão de plano (ou da tela), 120 px acima e
 *      90 abaixo, e as bordas andam até não cortarem nenhuma linha de texto.
 */
const JS_RECORTE = `(cfg) => {
  ${JS_AVISO_FN}
  const norm = (s) => s.replace(/\\u00a0/g, ' ').replace(/\\s+/g, ' ').trim().toLowerCase();
  const alvo = norm(cfg.trecho);
  if (alvo.length < 2) return { erro: 'trecho vazio' };
  const visivel = (n) => { const e = n.parentElement; if (!e) return false;
    const cs = getComputedStyle(e); if (cs.visibility === 'hidden' || cs.display === 'none') return false;
    return e.getClientRects().length > 0; };
  // 1. o texto visível, com o mapa de cada letra (nó, posição)
  const mapa = []; let s = ''; let espaco = true;
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (w.nextNode()) { const n = w.currentNode; if (!visivel(n)) continue;
    const d = n.data;
    for (let i = 0; i < d.length; i++) { const c = d[i] === '\\u00a0' ? ' ' : d[i];
      if (/\\s/.test(c)) { if (!espaco) { s += ' '; mapa.push([n, i]); espaco = true; } }
      else { s += c.toLowerCase(); mapa.push([n, i]); espaco = false; } }
    if (!espaco) { s += ' '; mapa.push([n, d.length]); espaco = true; } }
  const ini = s.indexOf(alvo);
  if (ini < 0) return { erro: 'trecho não encontrado no texto visível da página' };
  const [n0, o0] = mapa[ini]; const [n1, o1] = mapa[ini + alvo.length - 1];
  const rg = document.createRange(); rg.setStart(n0, o0); rg.setEnd(n1, Math.min(o1 + 1, n1.data.length));
  let comum = rg.commonAncestorContainer; if (comum.nodeType === 3) comum = comum.parentElement;
  if (['TR', 'TBODY', 'THEAD', 'TABLE'].includes(comum.tagName)) return { erro: 'trecho atravessa células da tabela (copie o texto de uma célula só)' };
  const el = comum;
  el.scrollIntoView({ block: 'center' });
  // caixas do texto do trecho, juntas por linha
  const linhasRect = [];
  for (const r of rg.getClientRects()) { if (r.width <= 0 || r.height <= 0) continue;
    const l = linhasRect.find((q) => Math.abs((q[1] + q[3]) / 2 - (r.top + r.bottom) / 2) < r.height / 2);
    if (l) { l[0] = Math.min(l[0], r.left); l[2] = Math.max(l[2], r.right); l[1] = Math.min(l[1], r.top); l[3] = Math.max(l[3], r.bottom); }
    else linhasRect.push([r.left, r.top, r.right, r.bottom]); }
  if (!linhasRect.length) return { erro: 'trecho sem caixa visível' };
  const ty0 = Math.min(...linhasRect.map((c) => c[1])), ty1 = Math.max(...linhasRect.map((c) => c[3]));
  const tx0 = Math.min(...linhasRect.map((c) => c[0])), tx1 = Math.max(...linhasRect.map((c) => c[2]));
  if (!(ty1 > 0 && ty0 < window.innerHeight)) return { erro: 'trecho escondido ou fora da tela (aba fechada, menu)' };
  // 2. nada cobre o trecho
  for (const [x0, y0, x1, y1] of linhasRect) {
    const topo = document.elementFromPoint((x0 + x1) / 2, (y0 + y1) / 2);
    if (!topo || !(topo === el || el.contains(topo) || topo.contains(el))) return { erro: 'trecho coberto por outra camada (aviso ou login)' };
  }
  // 3. o contexto
  const celTexto = (c) => { const t = (c.innerText || '').trim().replace(/\\s+/g, ' ');
    if (t) return t;
    const im = c.querySelector('img,svg,[role=img]'); if (!im) return '';
    const alt = (im.getAttribute('alt') || im.getAttribute('aria-label') || '').toLowerCase();
    return /sele|check|inclu|yes|sim|dispon[ií]vel/.test(alt) && !/n[aã]o|indispon/.test(alt) ? '✓' : '✗'; };
  let linha = null, cabecalho = null, plano = null;
  const tr = el.closest('tr');
  if (tr) { const tab = tr.closest('table'); linha = [...tr.cells].map(celTexto);
    if (tab && tab.rows.length) { cabecalho = [...tab.rows[0].cells].map(celTexto);
      const td = el.closest('td,th'); if (td && td.cellIndex > 0 && cabecalho[td.cellIndex]) plano = cabecalho[td.cellIndex]; } }
  let cartao = null;
  if (!plano && cfg.planos && cfg.planos.length) {
    for (let a = el; a && a !== document.body; a = a.parentElement) {
      const linhas = (a.innerText || '').split('\\n').map((x) => x.trim()).filter(Boolean);
      const achados = cfg.planos.filter((p) => linhas.some((l) => l.toLowerCase() === p.toLowerCase() || l.toLowerCase().startsWith(p.toLowerCase() + ' ')));
      if (achados.length === 1) { plano = achados[0]; cartao = a; break; }
      if (achados.length > 1) break;
    }
  }
  const bloco = ((el.closest('li,p,td,th,div') || el).innerText || '').trim().replace(/\\s+/g, ' ').slice(0, 300);
  // volta 3: o item de lista que a página marca com ícone de aviso é limite, não capacidade
  const itemDoTrecho = ehItem(el);
  const aviso = itemDoTrecho ? itemEhAviso(itemDoTrecho) : false;
  // 4. o recorte, em coordenadas da janela
  const vw = document.documentElement.clientWidth;
  let x0 = 0, x1 = vw;
  if (cartao) { const r = cartao.getBoundingClientRect(); if (r.width < vw * 0.98) { x0 = Math.max(0, r.left - 6); x1 = Math.min(vw, r.right + 6); } }
  let y0 = Math.max(0, ty0 - cfg.acima), y1 = Math.min(window.innerHeight, ty1 + cfg.abaixo);
  const textos = [];
  const w2 = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (w2.nextNode()) { const n = w2.currentNode; if (!n.data.trim() || !visivel(n)) continue;
    const r2 = document.createRange(); r2.selectNodeContents(n);
    for (const r of r2.getClientRects()) if (r.width > 0 && r.height > 0) textos.push([r.left, r.top, r.right, r.bottom, parseFloat(getComputedStyle(n.parentElement).fontSize)]); }
  const partidos = () => textos.filter(([a, b, c, d]) => {
    const cruzaX = a < x1 && c > x0, cruzaY = b < y1 && d > y0;
    if (!cruzaX || !cruzaY) return false;
    return a < x0 - 0.5 || c > x1 + 0.5 || b < y0 - 0.5 || d > y1 + 0.5; });
  const semPartidos = () => { for (let volta = 0; volta < 12; volta++) {
    const p = partidos(); if (!p.length) break;
    for (const [a, b, c, d] of p) {
      if (c > x1 + 0.5 && a < x1) { if (a > tx1) x1 = a - 2; else x1 = Math.min(vw, c + 2); }
      if (a < x0 - 0.5 && c > x0) { if (c < tx0) x0 = c + 2; else x0 = Math.max(0, a - 2); }
      if (d > y1 + 0.5 && b < y1) { if (b > ty1) y1 = b - 1; else y1 = Math.min(window.innerHeight, d + 2); }
      if (b < y0 - 0.5 && d > y0) { if (d < ty0) y0 = d + 1; else y0 = Math.max(0, b - 2); }
    }
  } };
  semPartidos();
  // T-05: a faixa colorida na borda (fundo de bloco sem texto, cortado pela metade)
  ${JS_FAIXA_FN}
  const corDe = (e) => { for (let a = e; a; a = a.parentElement) { const bg = getComputedStyle(a).backgroundColor;
    if (bg && !/rgba\\(\\s*0,\\s*0,\\s*0,\\s*0\\s*\\)|transparent/.test(bg)) return bg; } return 'rgb(255, 255, 255)'; };
  const fundoDoTrecho = corDe(el);
  const faixas = [];
  for (const e of document.body.querySelectorAll('*')) {
    if (e === el || e.contains(el) || el.contains(e)) continue;
    const cs = getComputedStyle(e);
    const pintado = (cs.backgroundColor && !/rgba\\(\\s*0,\\s*0,\\s*0,\\s*0\\s*\\)|transparent/.test(cs.backgroundColor) && cs.backgroundColor !== fundoDoTrecho) || (cs.backgroundImage && cs.backgroundImage !== 'none');
    if (!pintado) continue;
    const q = e.getBoundingClientRect();
    if (q.width <= 0 || q.height <= 0 || q.right <= x0 || q.left >= x1) continue;
    if ((q.top < y0 && q.bottom > y0) || (q.top < y1 && q.bottom > y1)) faixas.push([q.top, q.bottom]);
  }
  const yAntes = [y0, y1];
  [y0, y1] = bordasSemFaixa(y0, y1, ty0, ty1, faixas);
  const faixaCortada = y0 !== yAntes[0] || y1 !== yAntes[1];
  semPartidos();
  const textoPartido = partidos().length;
  // px inteiros: o print arredonda o recorte, e a caixa do trecho tem de bater com o bitmap
  x0 = Math.floor(x0); y0 = Math.floor(y0); x1 = Math.ceil(x1); y1 = Math.ceil(y1);
  const clip = { x: x0, y: y0, width: Math.max(1, x1 - x0), height: Math.max(1, y1 - y0) };
  let menor = null;
  for (const [a, b, c, d, f] of textos) { const cx = (a + c) / 2, cy = (b + d) / 2;
    if (cx > clip.x && cx < clip.x + clip.width && cy > clip.y && cy < clip.y + clip.height && (menor === null || f < menor)) menor = f; }
  const caixas = linhasRect.map(([a, b, c, d]) => [(a - clip.x) / clip.width, (b - clip.y) / clip.height, (c - clip.x) / clip.width, (d - clip.y) / clip.height]);
  if (caixas.some((c) => c[0] < -0.001 || c[1] < -0.001 || c[2] > 1.001 || c[3] > 1.001)) return { erro: 'o trecho não coube inteiro no recorte' };
  return { clipVp: clip, scroll: [window.scrollX, window.scrollY], caixas, menor, textoPartido, faixaCortada, contexto: { linha, cabecalho, plano, bloco, aviso } };
}`;

/** Roda no navegador: as tabelas da página, com a imagem de marca lida como ✓ ou ✗. */
export const JS_TABELAS = `(() => {
  const celTexto = (c) => { const t = (c.innerText || '').trim().replace(/\\s+/g, ' ');
    if (t) return t;
    const im = c.querySelector('img,svg,[role=img]'); if (!im) return '';
    const alt = (im.getAttribute('alt') || im.getAttribute('aria-label') || '').toLowerCase();
    return /sele|check|inclu|yes|sim|dispon[ií]vel/.test(alt) && !/n[aã]o|indispon/.test(alt) ? '✓' : '✗'; };
  return [...document.querySelectorAll('table')].map((t) => [...t.rows].map((tr) => [...tr.cells].map(celTexto))).filter((t) => t.length > 1);
})()`;

/** As tabelas em texto, para o prompt (uma linha por linha da tabela). PURO. */
export function tabelasEmTexto(tabelas: readonly string[][][]): string {
  return tabelas
    .map((t, i) => [`Tabela ${i + 1}:`, ...t.map((l) => `| ${l.join(" | ")} |`)].join("\n"))
    .join("\n\n");
}


/**
 * Os recortes reais dos trechos pedidos (Playbook §8.18.6, F01, F03): uma
 * leitura da página em largura de celular, com densidade 3, um recorte por
 * trecho. Nenhuma mudança no DOM (só rolagem). Trecho que não está na página,
 * ou coberto por outra camada, volta com o motivo e nunca vira print parcial.
 */
export async function capturarRecortes(
  url: string,
  trechos: readonly string[],
  opts: {
    fontesOficiais: readonly string[];
    destino?: DestinoCaptura;
    prefixoArquivo: string;
    larguraCss?: number;
    densidade?: number;
    acimaCss?: number;
    abaixoCss?: number;
    /** os nomes dos planos da página (para achar o cartão de plano de cada trecho) */
    planos?: readonly string[];
  }
): Promise<{ ok: true; urlFinal: string; recortes: ResultadoRecorte[] } | { ok: false; motivo: string }> {
  if (!opts.destino) return { ok: false, motivo: "captura sem destino (r2 ou pasta)" };
  if (!dominioOficial(url, opts.fontesOficiais)) return { ok: false, motivo: `domínio fora de fontes_oficiais: ${url}` };
  const chrome = resolveChromePath();
  if (!chrome) return { ok: false, motivo: "Chrome não encontrado" };
  const largura = opts.larguraCss ?? LARGURA_DO_RECORTE;
  const densidade = opts.densidade ?? 3;
  const puppeteer = (await import("puppeteer-core")).default;
  const browser = await puppeteer.launch({ executablePath: chrome, headless: true, args: ["--no-sandbox", "--lang=pt-BR"] });
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: largura, height: 1400, deviceScaleFactor: densidade });
    await page.setExtraHTTPHeaders({ "Accept-Language": "pt-BR,pt;q=0.9,en;q=0.8" });
    const resp = await abrir(page, url);
    const status = resp ? resp.status() : null;
    const texto = String(await page.evaluate("document.body ? document.body.innerText : ''"));
    const inutil = motivoPaginaInutil(texto, status);
    if (inutil) return { ok: false, motivo: inutil };
    const recortes: ResultadoRecorte[] = [];
    for (let i = 0; i < trechos.length; i++) {
      const trecho = trechos[i];
      const cfg = { trecho, acima: opts.acimaCss ?? 120, abaixo: opts.abaixoCss ?? 90, planos: opts.planos ?? [] };
      const r = (await page.evaluate(`(${JS_RECORTE})(${JSON.stringify(cfg)})`)) as
        | { erro: string }
        | {
            clipVp: { x: number; y: number; width: number; height: number };
            scroll: [number, number];
            caixas: Array<[number, number, number, number]>;
            menor: number | null;
            textoPartido: number;
            faixaCortada?: boolean;
            contexto: ContextoRecorte;
          };
      if ("erro" in r) {
        recortes.push({ ok: false, trecho, motivo: r.erro });
        continue;
      }
      await new Promise((res) => setTimeout(res, 400));
      if (!(r.clipVp.height >= 8 && r.clipVp.width >= 8)) {
        recortes.push({ ok: false, trecho, motivo: "recorte sem altura (trecho escondido)" });
        continue;
      }
      // o puppeteer lê o recorte em coordenadas do DOCUMENTO: soma a rolagem
      const clipDoc = { x: r.clipVp.x + r.scroll[0], y: r.clipVp.y + r.scroll[1], width: r.clipVp.width, height: r.clipVp.height };
      let png: Buffer;
      try {
        png = Buffer.from(await page.screenshot({ type: "png", clip: clipDoc }));
      } catch (err) {
        recortes.push({ ok: false, trecho, motivo: `print falhou: ${err instanceof Error ? err.message : String(err)}` });
        continue;
      }
      const capturaEm = new Date().toISOString();
      const nome = `${opts.prefixoArquivo}-${i + 1}.png`;
      let arquivo: string;
      if (opts.destino.tipo === "pasta") {
        await mkdir(opts.destino.caminho, { recursive: true });
        arquivo = join(opts.destino.caminho, nome);
        await writeFile(arquivo, png);
      } else {
        arquivo = await opts.destino.enviar(`capturas/${nome}`, png);
      }
      recortes.push({
        ok: true,
        recorte: {
          trecho,
          url,
          urlFinal: page.url(),
          capturaEm,
          arquivo,
          // o tamanho real do PNG (cabeçalho IHDR), não o calculado
          larguraPx: png.readUInt32BE(16),
          alturaPx: png.readUInt32BE(20),
          densidade,
          caixas: r.caixas,
          menorTextoCssPx: r.menor,
          textoPartido: r.textoPartido,
          faixaCortada: r.faixaCortada ?? false,
          contexto: r.contexto,
        },
      });
    }
    return { ok: true, urlFinal: page.url(), recortes };
  } catch (err) {
    return { ok: false, motivo: `falha ao abrir a página: ${err instanceof Error ? err.message : String(err)}` };
  } finally {
    await browser.close().catch(() => {});
  }
}

export async function capturarPagina(
  url: string,
  opts: {
    fontesOficiais: readonly string[];
    destino?: DestinoCaptura;
    nomeArquivo?: string;
    larguraCss?: number;
    /** os nomes dos planos da página (para ler o cartão de cada plano) */
    planos?: readonly string[];
  }
): Promise<ResultadoCaptura> {
  if (!opts.destino) return { ok: false, motivo: "captura sem destino (r2 ou pasta)" };
  if (!dominioOficial(url, opts.fontesOficiais)) return { ok: false, motivo: `domínio fora de fontes_oficiais: ${url}` };
  const chrome = resolveChromePath();
  if (!chrome) return { ok: false, motivo: "Chrome não encontrado" };
  const puppeteer = (await import("puppeteer-core")).default;
  const browser = await puppeteer.launch({ executablePath: chrome, headless: true, args: ["--no-sandbox", "--lang=pt-BR"] });
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: opts.larguraCss ?? 1280, height: 1600, deviceScaleFactor: 1 });
    await page.setExtraHTTPHeaders({ "Accept-Language": "pt-BR,pt;q=0.9,en;q=0.8" });
    const resp = await abrir(page, url);
    const status = resp ? resp.status() : null;
    // Só leitura do texto visível (nenhuma mudança no DOM). A função roda no
    // navegador; a string evita depender do lib "dom" no typecheck do motor.
    const texto = String(await page.evaluate("document.body ? document.body.innerText : ''"));
    const inutil = motivoPaginaInutil(texto, status);
    if (inutil) return { ok: false, motivo: inutil };
    const png = Buffer.from(await page.screenshot({ fullPage: true, type: "png" }));
    const capturaEm = new Date().toISOString();
    let arquivo: string | null = null;
    const nome = opts.nomeArquivo ?? `captura-${Date.now()}.png`;
    if (opts.destino.tipo === "pasta") {
      await mkdir(opts.destino.caminho, { recursive: true });
      arquivo = join(opts.destino.caminho, nome);
      await writeFile(arquivo, png);
    } else {
      arquivo = await opts.destino.enviar(`capturas/${nome}`, png);
    }
    const tabelas = (await page.evaluate(JS_TABELAS).catch(() => [])) as string[][][];
    const cartoes = opts.planos?.length
      ? ((await page.evaluate(`(${JS_CARTOES})(${JSON.stringify(opts.planos)})`).catch(() => [])) as CartaoDoPlano[])
      : [];
    return { ok: true, captura: { url, urlFinal: page.url(), capturaEm, texto, tabelas, cartoes, arquivo } };
  } catch (err) {
    return { ok: false, motivo: `falha ao abrir a página: ${err instanceof Error ? err.message : String(err)}` };
  } finally {
    await browser.close().catch(() => {});
  }
}
