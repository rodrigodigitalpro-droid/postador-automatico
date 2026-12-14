/**
 * produtor-threads — P-0009/T-02, etapa 1 (Playbook §8.18.7): o texto do
 * Threads da linha Demo, de ponta a ponta, com as dependências injetadas
 * (captura, Gemini), para rodar igual na task e no ensaio fora da produção.
 *
 * Fluxo: pauta → captura real da página oficial → redação (1 chamada) →
 * legenda (§5) → conferência (§8.18.10). Reescreve no máximo 1 vez, com o
 * motivo. Sem página lida, ou com número fora da página (RB47), troca de pauta
 * 1 vez; sem outra, a vaga fica vazia com o motivo.
 */
import type { ParametrosMarca } from "./parametros-marca.js";
import { escolherPauta, fontesDaPauta, type Pauta, type TravaDaVaga } from "./pautas.js";
import { lerRedacao, promptThreadsDemo, type Gerador } from "./redacao.js";
import { montarLegendaThreads } from "./legenda.js";
import { conferirThreadsDemo, semTravessao, type ResultadoConferencia } from "./conferencia.js";
import type { ResultadoCaptura } from "../media/page-capture.js";

export interface PecaThreads {
  pauta: Pauta | null;
  urlFonte: string | null;
  captura: { url: string; urlFinal: string; capturaEm: string; arquivo: string | null } | null;
  corpo: string | null;
  principal: string | null;
  resposta: string | null;
  conferencia: ResultadoConferencia | null;
  bloqueado: boolean;
  motivo: string | null;
  geminiChamadas: number;
  tentativas: string[];
}

export async function montarThreadsDemo(input: {
  params: ParametrosMarca;
  pautas: readonly Pauta[];
  ferramentasRecentes?: readonly string[];
  /** grade v1.3: a trava de pauta por rede (com ela, `ferramentasRecentes` não vale) */
  trava?: TravaDaVaga;
  /** a pauta da agenda para esta vaga (preferência) */
  preferida?: string | null;
  /** as pautas da agenda para as próximas vagas da rede */
  reservadas?: readonly string[];
  respostaPropria: boolean;
  capturar: (url: string, pauta: Pauta) => Promise<ResultadoCaptura>;
  gerar: Gerador;
  anteriores?: readonly string[];
  quaseClone?: (texto: string, anteriores: readonly string[]) => string | null;
  /** pautas que não podem ser usadas nesta vaga (ex.: já tentadas) */
  excluir?: readonly string[];
}): Promise<PecaThreads> {
  const peca: PecaThreads = {
    pauta: null,
    urlFonte: null,
    captura: null,
    corpo: null,
    principal: null,
    resposta: null,
    conferencia: null,
    bloqueado: true,
    motivo: null,
    geminiChamadas: 0,
    tentativas: [],
  };
  const excluir = [...(input.excluir ?? [])];

  for (let troca = 0; troca < 2; troca++) {
    const pauta = escolherPauta(input.pautas, {
      linha: "demo",
      formato: "threads_texto",
      ferramentasRecentes: input.ferramentasRecentes,
      trava: input.trava,
      preferida: input.preferida,
      reservadas: input.reservadas,
      excluir,
    });
    if (!pauta) {
      peca.motivo = peca.motivo ?? "sem pauta ativa de Threads na linha Demo";
      return peca;
    }
    excluir.push(pauta.id);
    peca.tentativas.push(pauta.id);
    peca.pauta = pauta;
    // As fontes oficiais da pauta, na ordem: a 1ª que abrir é a página lida
    // no dia (e a URL que vai no texto). Só fontes da MESMA ferramenta (volta
    // 1 do Revisor, item 5). Nenhuma abriu: troca de pauta.
    const urls = fontesDaPauta(pauta);
    if (urls.length === 0) {
      peca.motivo = `${pauta.id}: sem fonte oficial`;
      continue;
    }
    let cap: Awaited<ReturnType<typeof input.capturar>> | null = null;
    let url = urls[0];
    const falhas: string[] = [];
    for (const u of urls) {
      const c = await input.capturar(u, pauta);
      if (c.ok) {
        cap = c;
        url = u;
        break;
      }
      falhas.push(c.motivo);
    }
    peca.urlFonte = url;
    if (!cap || !cap.ok) {
      peca.motivo = `${pauta.id}: ${falhas.join("; ")}`;
      peca.captura = null;
      continue; // sem página lida, o texto não sai (no Threads não há L1)
    }
    peca.captura = {
      url: cap.captura.url,
      urlFinal: cap.captura.urlFinal,
      capturaEm: cap.captura.capturaEm,
      arquivo: cap.captura.arquivo,
    };

    let motivoReescrita: string | null = null;
    let trocar = false;
    for (let escrita = 0; escrita < 2; escrita++) {
      peca.geminiChamadas++;
      let red;
      try {
        red = lerRedacao(await input.gerar(promptThreadsDemo({ pauta, textoDaPagina: cap.captura.texto, urlFonte: url, motivoReescrita })));
      } catch (err) {
        peca.motivo = `${pauta.id}: redação falhou (${err instanceof Error ? err.message : String(err)})`;
        return peca;
      }
      if (!red) {
        motivoReescrita = "a resposta não veio no JSON pedido";
        peca.motivo = `${pauta.id}: redação fora do formato`;
        continue;
      }
      const corpo = semTravessao(red.corpo);
      const leg = montarLegendaThreads({
        corpo,
        urlFonte: url,
        ferramenta: pauta.ferramenta,
        fecho: semTravessao(red.fecho),
        respostaPropria: input.respostaPropria,
      });
      const conf = conferirThreadsDemo({
        principal: leg.principal,
        resposta: leg.resposta,
        corpo,
        urlFonte: url,
        textoDaPagina: cap.captura.texto,
        linha: "demo",
        ferramenta: pauta.ferramenta,
        noticiaLigada: input.params.noticia_ligada,
        commercial: "nenhum",
        anteriores: input.anteriores,
        quaseClone: input.quaseClone,
        respostaPropria: input.respostaPropria,
      });
      if (/[—–]/.test(red.corpo + red.fecho)) conf.marca.push("RB52: travessão trocado por vírgula");
      peca.corpo = corpo;
      peca.principal = leg.principal;
      peca.resposta = leg.resposta;
      peca.conferencia = conf;
      if (conf.bloqueia.some((b) => b.startsWith("RB47"))) {
        peca.motivo = `${pauta.id}: ${conf.bloqueia.join("; ")}`;
        trocar = true;
        break;
      }
      if (conf.bloqueia.length > 0) {
        peca.motivo = conf.bloqueia.join("; ");
        peca.bloqueado = true;
        return peca;
      }
      if (conf.remonta.length > 0) {
        motivoReescrita = conf.remonta.join("; ");
        peca.motivo = motivoReescrita;
        continue; // reescreve 1 vez; na 2ª, ainda falhando, bloqueia
      }
      peca.bloqueado = false;
      peca.motivo = null;
      return peca;
    }
    if (trocar) continue;
    // 2 escritas e ainda com remonta: bloqueia (o texto acima de 500 nunca sai cortado).
    peca.bloqueado = true;
    return peca;
  }
  peca.bloqueado = true;
  return peca;
}
