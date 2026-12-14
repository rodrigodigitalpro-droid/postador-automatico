/**
 * produtor-carrossel — P-0009/T-04, etapa 2 (Playbook §8.18.8): o carrossel
 * Demo do Instagram, de ponta a ponta, com as dependências injetadas
 * (captura, recortes, Gemini, render), para rodar igual na task e no ensaio
 * fora da produção.
 *
 * Fluxo: pauta (formato `carrossel`) → página oficial lida no dia (texto) →
 * redação (1 chamada) → conferência do texto → recortes reais dos trechos →
 * sequência (§8.13.3) → render 4:5 → conferência da imagem (§8.13.0) →
 * legenda (§5). No máximo 1 reescrita (com o motivo da conferência do texto
 * ou da imagem): até 2 chamadas ao Gemini por post (§8.18.11).
 *   - RB47 (número fora da página) ou capa sem captura ⇒ troca de pauta 1 vez;
 *   - sem pauta com capa ⇒ a vaga fica vazia, com o motivo;
 *   - imagem com falha da Identidade, lei, plataforma, F02 ou lista P depois
 *     da reescrita ⇒ não sai; falha só [HIPÓTESE] ⇒ sai marcado.
 */
import type { ParametrosMarca } from "./parametros-marca.js";
import { escolherPauta, fontesDaPauta, type Pauta, type TravaDaVaga } from "./pautas.js";
import type { Gerador } from "./redacao.js";
import {
  CTA_CARROSSEL,
  lerRedacaoCarrossel,
  montarLegendaCarrossel,
  montarSequencia,
  planoConfirmado,
  promptCarrosselDemo,
  redacaoEmFraseNormal,
  textosDaRedacao,
  type RedacaoCarrossel,
  type SlideCarrossel,
} from "./carrossel-demo.js";
import { conferirRecortesCarrossel, conferirTextoCarrossel, semTravessao, type ResultadoConferencia } from "./conferencia.js";
import { linhasComONome, regraDaFerramenta, type RegraDaFerramenta } from "./ferramentas.js";
import { porMoedaDoCartao } from "./cartao-do-plano.js";
import { RESTRICAO_DA_PAUTA } from "./conferencia-sentido.js";
import { conferirImagem, type ResultadoImagem } from "./conferir-imagem.js";
import { trechoNaPagina, type CartaoDoPlano, type Recorte, type ResultadoCaptura, type ResultadoRecorte } from "../media/page-capture.js";
import type { RelatorioSlide } from "../media/brand-carousel.js";

export interface PecaCarrossel {
  pauta: Pauta | null;
  urlFonte: string | null;
  captura: { url: string; urlFinal: string; capturaEm: string; arquivo: string | null; cartoes?: CartaoDoPlano[] } | null;
  redacao: RedacaoCarrossel | null;
  slides: SlideCarrossel[];
  relatorios: RelatorioSlide[];
  legenda: string | null;
  conferenciaTexto: ResultadoConferencia | null;
  conferenciaImagem: ResultadoImagem | null;
  /** os trechos cuja captura falhou (o slide virou L1) */
  semCaptura: string[];
  bloqueado: boolean;
  /** saiu, mas com falha [HIPÓTESE] marcada para o loop */
  marcado: boolean;
  motivo: string | null;
  geminiChamadas: number;
  tentativas: string[];
  /** por que cada pauta anterior foi trocada */
  trocas: string[];
  /** as respostas cruas do Gemini (para o Revisor ver o que veio) */
  respostas: string[];
  /** T-05: o modelo que respondeu cada chamada ao Gemini, na ordem (quando o gerador diz) */
  modelos?: string[];
}

/** Falhas só de estilo: depois da reescrita, saem marcadas (não bloqueiam). */
export const ESTILO = ["palavra repetida", "frase começando com minúscula", "o nome da ferramenta escrito diferente"];

/** A página de vários produtos precisa de pelo menos 3 linhas com o nome da ferramenta. */
export const MIN_LINHAS_COM_O_NOME = 3;
/** Com menos de 2 L3 com recorte, o carrossel fica abaixo da faixa (6 slides) e a pauta troca. */
export const MIN_L3 = 2;

export interface DepsCarrossel {
  capturar: (url: string, pauta: Pauta) => Promise<ResultadoCaptura>;
  recortar: (
    url: string,
    trechos: readonly string[],
    pauta: Pauta,
    rodada: number
  ) => Promise<{ ok: true; urlFinal: string; recortes: ResultadoRecorte[] } | { ok: false; motivo: string }>;
  renderizar: (slides: readonly SlideCarrossel[], pauta: Pauta, rodada: number) => Promise<RelatorioSlide[]>;
  gerar: Gerador;
}

function limparRedacao(r: RedacaoCarrossel): RedacaoCarrossel {
  return {
    ...r,
    gancho: r.gancho.map(semTravessao),
    oQueE: { titulo: semTravessao(r.oQueE.titulo), texto: semTravessao(r.oQueE.texto) },
    capacidades: r.capacidades.map((c) => ({ ...c, titulo: semTravessao(c.titulo), texto: semTravessao(c.texto) })),
    limite: semTravessao(r.limite),
    fecho: semTravessao(r.fecho),
    legenda1aLinha: semTravessao(r.legenda1aLinha),
  };
}

/**
 * Volta 4 (decisão do dono, 07/12): o preço sem moeda ganha a moeda do cartão
 * do plano, em todos os textos que a IA escreveu (nunca nos trechos, que são
 * cópia da página). PURO.
 */
export function redacaoComMoeda(
  r: RedacaoCarrossel,
  cartoes: readonly CartaoDoPlano[],
  regra: RegraDaFerramenta
): { redacao: RedacaoCarrossel; trocas: string[] } {
  const trocas: string[] = [];
  const m = (s: string) => {
    const x = porMoedaDoCartao(s, cartoes, regra);
    trocas.push(...x.trocas);
    return x.texto;
  };
  const redacao: RedacaoCarrossel = {
    ...r,
    gancho: r.gancho.map(m),
    oQueE: { titulo: m(r.oQueE.titulo), texto: m(r.oQueE.texto) },
    capacidades: r.capacidades.map((c) => ({ ...c, titulo: m(c.titulo), texto: m(c.texto) })),
    limite: m(r.limite),
    fecho: m(r.fecho),
    legenda1aLinha: m(r.legenda1aLinha),
  };
  return { redacao, trocas };
}

export async function montarCarrosselDemo(input: {
  params: ParametrosMarca;
  pautas: readonly Pauta[];
  ferramentasRecentes?: readonly string[];
  /** grade v1.3: a trava de pauta por rede (com ela, `ferramentasRecentes` não vale) */
  trava?: TravaDaVaga;
  /** a pauta da agenda para esta vaga (preferência) */
  preferida?: string | null;
  /** as pautas da agenda para as próximas vagas da rede */
  reservadas?: readonly string[];
  excluir?: readonly string[];
  deps: DepsCarrossel;
}): Promise<PecaCarrossel> {
  const peca: PecaCarrossel = {
    pauta: null,
    urlFonte: null,
    captura: null,
    redacao: null,
    slides: [],
    relatorios: [],
    legenda: null,
    conferenciaTexto: null,
    conferenciaImagem: null,
    semCaptura: [],
    bloqueado: true,
    marcado: false,
    motivo: null,
    geminiChamadas: 0,
    tentativas: [],
    respostas: [],
    trocas: [],
  };
  const excluir = [...(input.excluir ?? [])];
  const d = input.deps;

  for (let troca = 0; troca < 2; troca++) {
    if (troca > 0 && peca.motivo) peca.trocas.push(peca.motivo);
    const pauta = escolherPauta(input.pautas, {
      linha: "demo",
      formato: "carrossel",
      ferramentasRecentes: input.ferramentasRecentes,
      trava: input.trava,
      preferida: input.preferida,
      reservadas: input.reservadas,
      excluir,
    });
    if (!pauta) {
      peca.motivo = peca.motivo ?? "sem pauta ativa de carrossel na linha Demo";
      return peca;
    }
    excluir.push(pauta.id);
    peca.tentativas.push(pauta.id);
    peca.pauta = pauta;
    peca.slides = [];
    peca.relatorios = [];
    // a página lida no dia: a 1ª fonte da MESMA ferramenta que abrir
    const urls = fontesDaPauta(pauta);
    let cap: ResultadoCaptura | null = null;
    let url = urls[0] ?? null;
    const falhas: string[] = [];
    for (const u of urls) {
      const c = await d.capturar(u, pauta);
      if (c.ok) {
        cap = c;
        url = u;
        break;
      }
      falhas.push(c.motivo);
    }
    peca.urlFonte = url;
    if (!cap || !cap.ok || !url) {
      peca.captura = null;
      peca.motivo = `${pauta.id}: ${falhas.join("; ") || "sem fonte oficial"}`;
      continue;
    }
    peca.captura = { url: cap.captura.url, urlFinal: cap.captura.urlFinal, capturaEm: cap.captura.capturaEm, arquivo: cap.captura.arquivo, cartoes: cap.captura.cartoes ?? [] };
    const textoDaPagina = cap.captura.texto;
    const tabelas = cap.captura.tabelas ?? [];
    const cartoes = cap.captura.cartoes ?? [];
    const regra = regraDaFerramenta(pauta.ferramenta);
    // volta 2 do Revisor: página de vários produtos (ex.: a ajuda do app
    // Gemini) só rende o carrossel se tiver pelo menos 3 linhas com o nome
    // da ferramenta; senão, troca de pauta sem gastar a chamada ao Gemini.
    if (regra.nomeNaLinha) {
      const n = linhasComONome(textoDaPagina, regra.nomeNaLinha);
      if (n < MIN_LINHAS_COM_O_NOME) {
        peca.motivo = `${pauta.id}: a página só tem ${n} linha(s) com "${regra.nomeNaLinha.join('" ou "')}"; não rende a capa e os L3 da ferramenta; troca de pauta`;
        continue;
      }
    }

    let motivoReescrita: string | null = null;
    let trocar = false;
    for (let escrita = 0; escrita < 2; escrita++) {
      peca.geminiChamadas++;
      let red: RedacaoCarrossel | null;
      try {
        const bruto = await d.gerar(promptCarrosselDemo({ pauta, textoDaPagina, urlFonte: url, tabelas, cartoes, motivoReescrita }));
        peca.respostas.push(bruto);
        if (d.gerar.ultimoModelo) (peca.modelos ??= []).push(d.gerar.ultimoModelo);
        red = lerRedacaoCarrossel(bruto);
      } catch (err) {
        peca.motivo = `${pauta.id}: redação falhou (${err instanceof Error ? err.message : String(err)})`;
        return peca;
      }
      if (!red) {
        motivoReescrita = "a resposta não veio no JSON pedido, com todos os campos";
        peca.motivo = `${pauta.id}: redação fora do formato`;
        continue;
      }
      red = limparRedacao(red);
      const normal = redacaoEmFraseNormal(red, pauta.ferramenta);
      const caixaAcertada = JSON.stringify(normal) !== JSON.stringify(red);
      const comMoeda = redacaoComMoeda(normal, cartoes, regra);
      red = comMoeda.redacao;
      peca.redacao = red;
      const legenda = montarLegendaCarrossel({ primeiraLinha: red.legenda1aLinha, urls: [url], ferramenta: pauta.ferramenta, fecho: red.fecho });
      peca.legenda = legenda;
      const trechos = [red.capaTrecho, ...red.capacidades.map((c) => c.trecho)];
      const confT = conferirTextoCarrossel({
        textoIA: textosDaRedacao(red),
        trechos,
        legenda,
        urlFonte: url,
        textoDaPagina,
        ferramenta: pauta.ferramenta,
        linha: "demo",
        noticiaLigada: input.params.noticia_ligada,
        commercial: "nenhum",
        cta: CTA_CARROSSEL,
        ctaDoSlide: CTA_CARROSSEL,
        trechoNaPagina,
        frases: [red.gancho[0], red.oQueE.titulo, red.oQueE.texto, ...red.capacidades.flatMap((c) => [c.titulo, c.texto]), red.limite, red.legenda1aLinha],
        gancho: red.gancho.join(" "),
        ganchoLinhas: red.gancho,
        capaTrecho: red.capaTrecho,
        titulos: red.capacidades.map((c) => c.titulo),
        titulosETrechos: red.capacidades.map((c) => [c.titulo, c.trecho] as const),
        limite: red.limite,
        limiteTrecho: red.limiteTrecho ?? "",
        cartoes,
        regra,
        restricao: RESTRICAO_DA_PAUTA[pauta.id] ?? null,
        fecho: red.fecho,
      });
      // T-05: o modelo que escreveu (o principal ou a reserva), para o Revisor ver
      if (d.gerar.ultimoModelo) confT.marca.push(`escrito por ${d.gerar.ultimoModelo}`);
      if (caixaAcertada) confT.marca.push("ID §2: o motor acertou a caixa (maiúscula no começo, o nome da ferramenta e do plano) ou tirou a barra solta do gancho");
      for (const t of [...new Set(comMoeda.trocas)]) confT.marca.push(`o motor pôs a moeda do cartão: ${t}`);
      peca.conferenciaTexto = confT;
      if (confT.bloqueia.some((b) => b.startsWith("RB47"))) {
        peca.motivo = `${pauta.id}: ${confT.bloqueia.join("; ")}`;
        trocar = true;
        break;
      }
      if (confT.bloqueia.length) {
        peca.motivo = confT.bloqueia.join("; ");
        return peca;
      }
      if (confT.remonta.length && escrita === 0) {
        motivoReescrita = confT.remonta.join("; ");
        peca.motivo = motivoReescrita;
        continue;
      }
      // depois da reescrita, o que é só de estilo (a mesma raiz repetida) sai marcado; o resto não sai
      const graves = confT.remonta.filter((m) => !ESTILO.some((e) => m.startsWith(e)));
      if (graves.length) {
        peca.motivo = `texto ainda falha depois da reescrita: ${graves.join("; ")}`;
        return peca;
      }
      for (const m of confT.remonta) confT.marca.push(`estilo, sai marcado: ${m}`);

      // os recortes reais (a capa precisa do dela; os outros podem cair para L1)
      const rec = await d.recortar(url, trechos, pauta, escrita + 1);
      if (!rec.ok) {
        peca.motivo = `${pauta.id}: recortes falharam (${rec.motivo})`;
        trocar = true;
        break;
      }
      const mapa = new Map<string, Recorte>();
      const falhasRec: string[] = [];
      for (const r of rec.recortes) {
        if (r.ok) mapa.set(r.recorte.trecho, r.recorte);
        else falhasRec.push(`"${r.trecho}": ${r.motivo}`);
      }
      // o contexto de cada recorte: a linha da tabela, o plano, o produto
      const confR = conferirRecortesCarrossel({
        gancho: red.gancho.join(" "),
        textoIA: textosDaRedacao(red),
        capaTrecho: red.capaTrecho,
        capacidades: red.capacidades,
        recortes: mapa,
        tabelas,
        regra,
        cartoes,
      });
      peca.conferenciaTexto = {
        bloqueia: [...confT.bloqueia, ...confR.bloqueia],
        remonta: [...confT.remonta, ...confR.remonta],
        marca: [...confT.marca, ...confR.marca],
      };
      // volta 4 (decisão do dono): recurso cujo plano o recorte não confirma sai da sequência e não conta
      const semPlano = red.capacidades.filter((c) => mapa.has(c.trecho) && !confR.recusados.includes(c.trecho) && !planoConfirmado(mapa.get(c.trecho)!, regra)).map((c) => c.trecho);
      const validos = red.capacidades.filter((c) => mapa.has(c.trecho) && !confR.recusados.includes(c.trecho) && !semPlano.includes(c.trecho)).length;
      // trecho que o robô não conseguiu recortar por culpa do texto (atravessa
      // células, não está igual na página) pede reescrita; camada por cima é da página
      const doTexto = falhasRec.filter((f) => /atravessa|não encontrado|não coube/.test(f));
      const capaFalhou = !mapa.has(red.capaTrecho);
      const motivoSemPlano = semPlano.length
        ? [`recurso sem plano confirmado no recorte (${semPlano.map((t) => `"${t}"`).join(", ")}): o trecho não está dentro do cartão ou da coluna de um plano; escolha itens que estão no cartão ou na coluna de um plano`]
        : [];
      if (escrita === 0 && (confR.remonta.length || ((validos < MIN_L3 || capaFalhou) && (doTexto.length || semPlano.length)))) {
        motivoReescrita = [...confR.remonta, ...doTexto.map((f) => `recorte falhou: ${f}`), ...(validos < MIN_L3 ? motivoSemPlano : [])].join("; ");
        peca.motivo = motivoReescrita;
        continue;
      }
      if (validos < MIN_L3) {
        peca.motivo = `${pauta.id}: só ${validos} L3 com recorte da ferramenta (mínimo ${MIN_L3}); ${[...falhasRec, ...confR.remonta, ...motivoSemPlano].join("; ")}; troca de pauta`;
        trocar = true;
        break;
      }
      if (confR.remonta.some((m) => m.startsWith("a capa") || m.startsWith("a tabela"))) {
        peca.motivo = `${pauta.id}: a capa ainda não prova o fato depois da reescrita (${confR.remonta.join("; ")}); troca de pauta`;
        trocar = true;
        break;
      }
      const seq = montarSequencia({ redacao: red, ferramenta: pauta.ferramenta, recortes: mapa, recusados: confR.recusados, avisos: confR.avisos });
      for (const a of confR.avisos) peca.conferenciaTexto.marca.push(`item de aviso fora dos L3 (é limite): "${a}"`);
      for (const t of seq.titulosComPlano) peca.conferenciaTexto.marca.push(`o motor pôs o plano no título: "${t}"`);
      for (const t of seq.semPlano) peca.conferenciaTexto.marca.push(`recurso sem plano confirmado no recorte saiu da sequência: "${t}"`);
      if (confR.remonta.length) peca.conferenciaTexto.marca.push(`sai com o que sobrou depois da reescrita: ${confR.remonta.join("; ")}`);
      if (seq.capaSemCaptura) {
        peca.motivo = `${pauta.id}: capa sem captura (${falhasRec.join("; ")}); troca de pauta`;
        trocar = true;
        break;
      }
      peca.slides = seq.slides;
      peca.semCaptura = seq.semCaptura;
      peca.relatorios = await d.renderizar(seq.slides, pauta, escrita + 1);
      const confI = conferirImagem(peca.relatorios);
      peca.conferenciaImagem = confI;
      if (confI.bloqueia.length === 0 && confI.hipotese.length === 0) {
        peca.bloqueado = false;
        peca.marcado = false;
        peca.motivo = null;
        return peca;
      }
      if (escrita === 0) {
        motivoReescrita = [...confI.bloqueia, ...confI.hipotese].join("; ");
        peca.motivo = motivoReescrita;
        continue; // monta de novo 1 vez, encurtando
      }
      if (confI.bloqueia.length) {
        peca.motivo = `imagem ainda falha depois da reescrita: ${confI.bloqueia.join("; ")}`;
        return peca;
      }
      peca.bloqueado = false;
      peca.marcado = true;
      peca.motivo = `sai marcado [HIPÓTESE]: ${confI.hipotese.join("; ")}`;
      return peca;
    }
    if (trocar) continue;
    return peca;
  }
  return peca;
}
