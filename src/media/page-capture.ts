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
  /** caminho local (ensaio) ou URL do R2 (produção) do print inteiro */
  arquivo: string | null;
}

export type ResultadoCaptura = { ok: true; captura: Captura } | { ok: false; motivo: string };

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

/** PURO — o trecho está no texto da página (sem caixa, espaços normalizados)? */
export function trechoNaPagina(trecho: string, textoDaPagina: string): boolean {
  const norm = (s: string) => s.replace(/ /g, " ").replace(/\s+/g, " ").trim().toLowerCase();
  const t = norm(trecho);
  return t.length >= 3 && norm(textoDaPagina).includes(t);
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
  /** caixas do trecho (uma por linha), em fração do recorte: [x0, y0, x1, y1] */
  caixas: Array<[number, number, number, number]>;
  /** o menor tamanho de letra (px de CSS) entre os textos do recorte */
  menorTextoCssPx: number | null;
}

export type ResultadoRecorte = { ok: true; recorte: Recorte } | { ok: false; trecho: string; motivo: string };

/**
 * Roda no navegador (string, sem depender do lib "dom" no typecheck). Acha o
 * trecho num nó de texto (ou, se ele estiver partido em vários nós, no menor
 * elemento que o contém), rola até ele (rolar não muda o DOM), confere se
 * nada o cobre (aviso de cookies, login) e devolve o recorte em coordenadas
 * do documento, a caixa do trecho e o menor texto do recorte.
 */
const JS_RECORTE = `(cfg) => {
  const norm = (s) => s.replace(/\\u00a0/g, ' ').replace(/\\s+/g, ' ').trim().toLowerCase();
  const alvo = norm(cfg.trecho);
  let rects = null, el = null;
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (w.nextNode()) {
    const n = w.currentNode; const d = n.data.replace(/\\u00a0/g, ' ');
    const i = d.toLowerCase().indexOf(cfg.trecho.toLowerCase());
    if (i >= 0 && n.parentElement && n.parentElement.getClientRects().length) {
      const rg = document.createRange(); rg.setStart(n, i); rg.setEnd(n, i + cfg.trecho.length);
      const rs = [...rg.getClientRects()].filter(r => r.width > 0 && r.height > 0);
      if (rs.length) { rects = rs; el = n.parentElement; break; }
    }
  }
  if (!rects) {
    const cands = [...document.querySelectorAll('body *')].filter(e => {
      const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && norm(e.innerText || '').includes(alvo); });
    if (!cands.length) return { erro: 'trecho não encontrado na página' };
    el = cands.sort((a, b) => (a.innerText || '').length - (b.innerText || '').length)[0];
    rects = [el.getBoundingClientRect()];
  }
  el.scrollIntoView({ block: 'center' });
  const caixasVp = [];
  {
    // depois da rolagem, as caixas mudam: mede de novo
    const w2 = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); let achou = false;
    while (w2.nextNode()) { const n = w2.currentNode; const d = n.data.replace(/\\u00a0/g, ' ');
      const i = d.toLowerCase().indexOf(cfg.trecho.toLowerCase());
      if (i >= 0) { const rg = document.createRange(); rg.setStart(n, i); rg.setEnd(n, i + cfg.trecho.length);
        for (const r of rg.getClientRects()) if (r.width > 0 && r.height > 0) caixasVp.push([r.left, r.top, r.right, r.bottom]);
        achou = true; break; } }
    // trecho partido em vários nós ("60 credits" + ícone + "per month"): a extensão do TEXTO do elemento
    if (!achou) { const rg = document.createRange(); rg.selectNodeContents(el); const r = rg.getBoundingClientRect();
      caixasVp.push([r.left, r.top, r.right, r.bottom]); }
  }
  // nada pode cobrir o trecho (aviso de cookies, convite de login): o centro de cada caixa tem de ser o próprio texto
  for (const [x0, y0, x1, y1] of caixasVp) {
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    const topo = document.elementFromPoint(cx, cy);
    if (!topo || !(topo === el || el.contains(topo) || topo.contains(el))) return { erro: 'trecho coberto por outra camada (aviso ou login)' };
  }
  const sx = window.scrollX, sy = window.scrollY;
  if (!caixasVp.length) return { erro: 'trecho sem caixa visível' };
  const ty0 = Math.min(...caixasVp.map(c => c[1])), ty1 = Math.max(...caixasVp.map(c => c[3]));
  if (!(ty1 > 0 && ty0 < window.innerHeight)) return { erro: 'trecho escondido ou fora da tela (aba fechada, menu)' };
  const vw = document.documentElement.clientWidth;
  const clip = { x: 0, y: Math.max(0, ty0 - cfg.acima), width: vw, height: 0 };
  const yFim = Math.min(ty1 + cfg.abaixo, window.innerHeight);
  clip.height = Math.max(1, yFim - clip.y);
  // o menor texto cujo centro cai no recorte
  let menor = null;
  const w3 = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (w3.nextNode()) { const n = w3.currentNode; if (!n.data.trim() || !n.parentElement) continue;
    const rg = document.createRange(); rg.selectNodeContents(n);
    for (const r of rg.getClientRects()) { const cx = (r.left + r.right) / 2, cy = (r.top + r.bottom) / 2;
      if (r.width > 0 && cx > clip.x && cx < clip.x + clip.width && cy > clip.y && cy < clip.y + clip.height) {
        const f = parseFloat(getComputedStyle(n.parentElement).fontSize); if (menor === null || f < menor) menor = f; } } }
  const caixas = caixasVp.map(([x0, y0, x1, y1]) => [(x0 - clip.x) / clip.width, (y0 - clip.y) / clip.height,
    (x1 - clip.x) / clip.width, (y1 - clip.y) / clip.height]);
  return { clipVp: clip, scroll: [sx, sy], caixas, menor };
}`;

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
  }
): Promise<{ ok: true; urlFinal: string; recortes: ResultadoRecorte[] } | { ok: false; motivo: string }> {
  if (!opts.destino) return { ok: false, motivo: "captura sem destino (r2 ou pasta)" };
  if (!dominioOficial(url, opts.fontesOficiais)) return { ok: false, motivo: `domínio fora de fontes_oficiais: ${url}` };
  const chrome = resolveChromePath();
  if (!chrome) return { ok: false, motivo: "Chrome não encontrado" };
  const largura = opts.larguraCss ?? 390;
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
      const cfg = { trecho, acima: opts.acimaCss ?? 120, abaixo: opts.abaixoCss ?? 90 };
      const r = (await page.evaluate(`(${JS_RECORTE})(${JSON.stringify(cfg)})`)) as
        | { erro: string }
        | { clipVp: { x: number; y: number; width: number; height: number }; scroll: [number, number]; caixas: Array<[number, number, number, number]>; menor: number | null };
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
          larguraPx: Math.round(r.clipVp.width * densidade),
          alturaPx: Math.round(r.clipVp.height * densidade),
          densidade,
          caixas: r.caixas,
          menorTextoCssPx: r.menor,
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
  opts: { fontesOficiais: readonly string[]; destino?: DestinoCaptura; nomeArquivo?: string }
): Promise<ResultadoCaptura> {
  if (!opts.destino) return { ok: false, motivo: "captura sem destino (r2 ou pasta)" };
  if (!dominioOficial(url, opts.fontesOficiais)) return { ok: false, motivo: `domínio fora de fontes_oficiais: ${url}` };
  const chrome = resolveChromePath();
  if (!chrome) return { ok: false, motivo: "Chrome não encontrado" };
  const puppeteer = (await import("puppeteer-core")).default;
  const browser = await puppeteer.launch({ executablePath: chrome, headless: true, args: ["--no-sandbox", "--lang=pt-BR"] });
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 1600, deviceScaleFactor: 1 });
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
    return { ok: true, captura: { url, urlFinal: page.url(), capturaEm, texto, arquivo } };
  } catch (err) {
    return { ok: false, motivo: `falha ao abrir a página: ${err instanceof Error ? err.message : String(err)}` };
  } finally {
    await browser.close().catch(() => {});
  }
}
