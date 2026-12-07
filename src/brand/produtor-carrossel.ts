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
import { escolherPauta, fontesDaPauta, type Pauta } from "./pautas.js";
import type { Gerador } from "./redacao.js";
import {
  CTA_CARROSSEL,
  lerRedacaoCarrossel,
  montarLegendaCarrossel,
  montarSequencia,
  promptCarrosselDemo,
  redacaoEmFraseNormal,
  textosDaRedacao,
  type RedacaoCarrossel,
  type SlideCarrossel,
} from "./carrossel-demo.js";
import { conferirTextoCarrossel, semTravessao, type ResultadoConferencia } from "./conferencia.js";
import { conferirImagem, type ResultadoImagem } from "./conferir-imagem.js";
import { trechoNaPagina, type Recorte, type ResultadoCaptura, type ResultadoRecorte } from "../media/page-capture.js";
import type { RelatorioSlide } from "../media/brand-carousel.js";

export interface PecaCarrossel {
  pauta: Pauta | null;
  urlFonte: string | null;
  captura: { url: string; urlFinal: string; capturaEm: string; arquivo: string | null } | null;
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
  /** as respostas cruas do Gemini (para o Revisor ver o que veio) */
  respostas: string[];
}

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

export async function montarCarrosselDemo(input: {
  params: ParametrosMarca;
  pautas: readonly Pauta[];
  ferramentasRecentes?: readonly string[];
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
  };
  const excluir = [...(input.excluir ?? [])];
  const d = input.deps;

  for (let troca = 0; troca < 2; troca++) {
    const pauta = escolherPauta(input.pautas, {
      linha: "demo",
      formato: "carrossel",
      ferramentasRecentes: input.ferramentasRecentes,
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
    peca.captura = { url: cap.captura.url, urlFinal: cap.captura.urlFinal, capturaEm: cap.captura.capturaEm, arquivo: cap.captura.arquivo };
    const textoDaPagina = cap.captura.texto;

    let motivoReescrita: string | null = null;
    let trocar = false;
    for (let escrita = 0; escrita < 2; escrita++) {
      peca.geminiChamadas++;
      let red: RedacaoCarrossel | null;
      try {
        const bruto = await d.gerar(promptCarrosselDemo({ pauta, textoDaPagina, urlFonte: url, motivoReescrita }));
        peca.respostas.push(bruto);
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
      red = normal;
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
        capaTrecho: red.capaTrecho,
      });
      if (caixaAcertada) confT.marca.push("ID §2: o motor acertou a caixa (maiúscula no começo e o nome da ferramenta)");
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
      if (confT.remonta.length) {
        peca.motivo = `texto ainda falha depois da reescrita: ${confT.remonta.join("; ")}`;
        return peca;
      }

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
      const seq = montarSequencia({ redacao: red, ferramenta: pauta.ferramenta, recortes: mapa });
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
