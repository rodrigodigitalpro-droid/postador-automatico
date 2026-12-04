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
    const resp = await page.goto(url, { waitUntil: "networkidle2", timeout: 45_000 });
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
