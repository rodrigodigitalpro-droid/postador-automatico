// P-0011/T-09 (etapa A2.4) — a CONTA da carga de pautas em brand_pautas. PURO
// (sem banco, sem arquivo): o script p0011-carga-pautas.mjs lê o JSON e o
// banco e chama `classificarCarga`; o teste p0011-a2 chama direto.
//
// Cada pauta do arquivo sai numa classe:
//   nova           grava no --aplicar (status do arquivo, ou `aguarda_dominio`)
//   ja_existe      o mesmo `id` já está no banco: não grava
//   repetida       o mesmo `id` aparece 2 vezes no arquivo: a 2ª não grava
//   quase_igual    mesma ferramenta, mesma fonte principal e gancho parecido
//                  (ou o mesmo gancho) de uma pauta ativa: não grava
//   recusada       tem [INVENTADO] em algum texto, ou falta campo: não grava
// Domínio: fonte fora da `fontes_oficiais` ⇒ a pauta nova entra com
// `status = 'aguarda_dominio'` (o robô nunca usa: escolherPauta só pega `ativa`).
//
// "Mesma fonte" sozinha NÃO é quase-igual: o Banco aprovado tem pautas
// diferentes na mesma página (ex.: BP-03 legenda e BP-35 corte, ambos na
// página de preço do Submagic). A coluna `mesma_fonte_de` mostra para o Revisor.

/** @typedef {{ id: string, linha: string, formatos: string[], molde: string|null, gancho: string|null, sementeTipo: string|null, sementeUrl: string|null, fontes: string[], ferramenta: string|null, textoThreads: string|null, fecho: string|null, status: string }} PautaCarga */

export const LIMIAR_PARECIDO = 0.6;
const PALAVRAS_VAZIAS = new Set(
  "a o as os e de da do das dos em no na nos nas um uma por para com sem que se mas ou ao à é do seu sua".split(" ")
);

/** URL sem esquema, sem www, sem âncora e sem barra no fim, em minúsculas. */
export function normalizarUrl(url) {
  return String(url ?? "")
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .replace(/#.*$/, "")
    .replace(/\/+$/, "");
}

/** O host de uma URL (sem www). */
export function hostDe(url) {
  return normalizarUrl(url).split(/[/?]/)[0];
}

/** O host está na lista (igual ou subdomínio de um item)? */
export function dominioLiberado(url, fontesOficiais) {
  const h = hostDe(url);
  return (fontesOficiais ?? []).some((d) => {
    const x = String(d).toLowerCase().replace(/^www\./, "");
    return h === x || h.endsWith(`.${x}`);
  });
}

function palavras(texto) {
  return new Set(
    String(texto ?? "")
      .toLowerCase()
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/[^a-z0-9 ]+/g, " ")
      .split(/\s+/)
      .filter((p) => p && !PALAVRAS_VAZIAS.has(p))
  );
}

/** Parecença de 2 ganchos (Jaccard das palavras com sentido), de 0 a 1. */
export function parecenca(a, b) {
  const A = palavras(a);
  const B = palavras(b);
  if (A.size === 0 || B.size === 0) return 0;
  let comum = 0;
  for (const p of A) if (B.has(p)) comum++;
  return comum / (A.size + B.size - comum);
}

function fontePrincipal(p) {
  return normalizarUrl(p.sementeUrl ?? p.fontes?.[0] ?? "");
}
function todasAsFontes(p) {
  return [...new Set([...(p.fontes ?? []), ...(p.sementeUrl ? [p.sementeUrl] : [])].filter(Boolean))];
}
const TEXTOS = ["gancho", "textoThreads", "fecho"];

/**
 * @param {PautaCarga[]} doArquivo
 * @param {PautaCarga[]} doBanco  as pautas que já estão em brand_pautas
 * @param {string[]} fontesOficiais  a lista de hoje (parametros_marca.fontes_oficiais)
 */
export function classificarCarga(doArquivo, doBanco, fontesOficiais) {
  const idsBanco = new Set(doBanco.map((p) => p.id));
  const vistas = new Set();
  /** as pautas ativas contra as quais se compara: as do banco e as novas já aceitas */
  const referencia = doBanco.filter((p) => p.status === "ativa");
  const linhas = [];
  for (const p of doArquivo) {
    const fontes = todasAsFontes(p);
    const foraDaLista = fontes.filter((u) => !dominioLiberado(u, fontesOficiais)).map(hostDe);
    const base = {
      id: p.id,
      linha: p.linha,
      formatos: p.formatos,
      ferramenta: p.ferramenta,
      gancho: p.gancho,
      fontes,
      dominio: fontes.length === 0 ? "sem fonte web" : foraDaLista.length ? `fora: ${[...new Set(foraDaLista)].join(", ")}` : "na lista",
      mesma_fonte_de: [],
      parecido_com: null,
    };
    const faltando = ["id", "linha"].filter((k) => !p[k]).concat(Array.isArray(p.formatos) && p.formatos.length ? [] : ["formatos"]);
    if (faltando.length) {
      linhas.push({ ...base, classe: "recusada", motivo: `falta ${faltando.join(", ")}`, statusAoGravar: null });
      continue;
    }
    if (TEXTOS.some((k) => /\[INVENTADO\]/i.test(p[k] ?? ""))) {
      linhas.push({ ...base, classe: "recusada", motivo: "tem [INVENTADO]: nunca vai ao robô", statusAoGravar: null });
      continue;
    }
    if (vistas.has(p.id)) {
      linhas.push({ ...base, classe: "repetida", motivo: "o mesmo id já apareceu no arquivo", statusAoGravar: null });
      continue;
    }
    vistas.add(p.id);
    if (idsBanco.has(p.id)) {
      linhas.push({ ...base, classe: "ja_existe", motivo: "o id já está em brand_pautas", statusAoGravar: null });
      continue;
    }
    const fp = fontePrincipal(p);
    const ferr = (p.ferramenta ?? "").trim().toLowerCase();
    let quase = null;
    for (const r of referencia) {
      const mesmaFerramenta = ferr && (r.ferramenta ?? "").trim().toLowerCase() === ferr;
      const mesmaFonte = fp && fontePrincipal(r) === fp;
      if (mesmaFonte) base.mesma_fonte_de.push(r.id);
      const s = parecenca(p.gancho, r.gancho);
      const mesmoGancho = s === 1;
      if ((mesmaFerramenta && mesmaFonte && s >= LIMIAR_PARECIDO) || mesmoGancho) {
        quase = { id: r.id, parecenca: Math.round(s * 100) / 100 };
        break;
      }
    }
    if (quase) {
      linhas.push({ ...base, classe: "quase_igual", parecido_com: quase, motivo: `quase igual à ${quase.id} (gancho ${quase.parecenca})`, statusAoGravar: null });
      continue;
    }
    const statusAoGravar = foraDaLista.length ? "aguarda_dominio" : p.status || "ativa";
    linhas.push({ ...base, classe: "nova", motivo: null, statusAoGravar });
    if (statusAoGravar === "ativa") referencia.push(p);
  }
  const conta = (c) => linhas.filter((l) => l.classe === c).length;
  return {
    linhas,
    resumo: {
      total: linhas.length,
      novas: conta("nova"),
      ja_existe: conta("ja_existe"),
      repetidas: conta("repetida"),
      quase_iguais: conta("quase_igual"),
      recusadas: conta("recusada"),
      duplicadas: conta("ja_existe") + conta("repetida") + conta("quase_igual"),
      aguarda_dominio: linhas.filter((l) => l.statusAoGravar === "aguarda_dominio").length,
      pausadas: linhas.filter((l) => l.statusAoGravar === "pausada").length,
      ativas: linhas.filter((l) => l.statusAoGravar === "ativa").length,
    },
  };
}

/** O que o --aplicar grava: só as novas, com o status calculado. */
export function aGravar(resultado, doArquivo) {
  const porId = new Map(doArquivo.map((p) => [p.id, p]));
  return resultado.linhas.filter((l) => l.classe === "nova").map((l) => ({ ...porId.get(l.id), status: l.statusAoGravar }));
}

/** A tabela em Markdown, para o relatório da simulação. */
export function tabelaMarkdown(resultado) {
  const cab = "| id | linha | formato | ferramenta | classe | status ao gravar | domínio | mesma fonte de | motivo |\n|---|---|---|---|---|---|---|---|---|";
  const corpo = resultado.linhas
    .map(
      (l) =>
        `| ${l.id} | ${l.linha} | ${(l.formatos ?? []).join(", ")} | ${l.ferramenta ?? "-"} | ${l.classe} | ${l.statusAoGravar ?? "não grava"} | ${l.dominio} | ${l.mesma_fonte_de.join(", ") || "-"} | ${l.motivo ?? "-"} |`
    )
    .join("\n");
  return `${cab}\n${corpo}`;
}
