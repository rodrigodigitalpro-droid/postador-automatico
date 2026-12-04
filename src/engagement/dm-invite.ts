/**
 * dm-invite — P-0008/T-05, passo 6: convite, palavra, DM e o link /r/
 * (Playbook de @inteligenciafelix RB84 a RB88; §11.3.2 a §11.3.4).
 * Montado pelo MOTOR com os modelos da §11, sem IA, a R$ 0. PURO.
 */
import type { SocialSellingConfig } from "./social-selling-config.js";
import { travaAberta, programaLiberado } from "./dm-guard.js";
import {
  CONVITES,
  DM_AFILIADO,
  DM_SEM_AFILIADO,
  conferirTexto,
  dominio,
  preencher,
  type Modelo,
} from "./brand-reply-templates.js";

/** A última linha fixa de todo post (§5.3). O convite entra ANTES dela. */
export const LINHA_FINAL_MARCA = "Feito por IA. Avisado. Com fonte.";

/** Palavras que nunca viram a palavra do convite (além das proibidas). */
const VAZIAS = new Set([
  "para", "pra", "com", "sem", "sobre", "como", "mais", "menos", "voce", "seu", "sua", "seus", "suas",
  "este", "esta", "esse", "essa", "isso", "aqui", "todo", "toda", "todos", "todas", "lista", "post",
  "material", "link", "pagina", "oficial", "site", "gratis", "gratuito", "gratuita",
]);

const semAcento = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "");

/**
 * RB85 — a palavra do post (§11.3.2): diz o material, uma palavra de 4 a 12
 * letras, sem acento, em caixa alta, fora das proibidas e das usadas nos
 * últimos 30 dias. Tira do material primeiro, depois da ferramenta. Sem
 * palavra válida → null (post sem convite).
 */
export function derivarPalavra(input: {
  dmMaterial: string | null | undefined;
  ferramenta: string | null | undefined;
  proibidas: readonly string[];
  usadas30d: readonly string[];
}): string | null {
  const proibidas = new Set(input.proibidas.map((p) => p.toUpperCase()));
  const usadas = new Set(input.usadas30d.map((p) => p.toUpperCase()));
  for (const fonte of [input.dmMaterial, input.ferramenta]) {
    const tokens = semAcento(fonte ?? "")
      .toLowerCase()
      .split(/[^a-z]+/)
      .filter((w) => w.length >= 4 && w.length <= 12 && !VAZIAS.has(w));
    for (const t of tokens) {
      const p = t.toUpperCase();
      if (!proibidas.has(p) && !usadas.has(p)) return p;
    }
  }
  return null;
}

/** O link /r/<código> (o clique conta em link_clicks). Sem base pública → null. */
export function linkRedirect(appUrl: string | null | undefined, shortCode: string | null | undefined): string | null {
  const base = (appUrl ?? "").trim().replace(/\/+$/, "");
  if (!base || !shortCode || /localhost|127\.0\.0\.1/i.test(base)) return null;
  return `${base}/r/${shortCode}`;
}

/**
 * RB86 — põe o convite na legenda: antes da última linha "Feito por IA.
 * Avisado. Com fonte." quando a legenda termina com ela; senão, no fim.
 * Idempotente (não duplica numa regeneração).
 */
export function inserirConvite(caption: string, convite: string): string {
  const base = (caption ?? "").trimEnd();
  if (base.includes(convite)) return base;
  if (base.endsWith(LINHA_FINAL_MARCA)) {
    const antes = base.slice(0, base.length - LINHA_FINAL_MARCA.length).trimEnd();
    return `${antes}\n\n${convite}\n\n${LINHA_FINAL_MARCA}`;
  }
  return `${base}\n\n${convite}`;
}

export interface DecisaoConvite {
  caption: string;
  dmKeyword: string | null;
  dmConfirmacao: boolean;
  ctaTipo: string | null;
  /** por que não entrou convite (log e ensaio) */
  motivo: string | null;
  templateId: string | null;
}

/**
 * RB82 + RB84 a RB86 — decide o convite de UM post no enqueue. Só com o bloco
 * social_selling; sem convite, a legenda volta intacta.
 */
export function resolverConvite(input: {
  cfg: SocialSellingConfig;
  caption: string;
  commentDmEnabled: boolean;
  /** o destino real do material (o link do post) — conta para a trava */
  linkDestino: string | null;
  /** o /r/<código> escrito na legenda */
  linkEscrito: string | null;
  targetPlatforms: readonly string[];
  post: {
    dmMaterial?: string | null;
    ferramenta?: string | null;
    commercial?: string | null;
    affiliateProgram?: string | null;
  };
  convitesNaSemana: number;
  palavrasUsadas30d: readonly string[];
  /** há post de confirmação com a janela de 7 dias aberta? */
  confirmacaoAberta: boolean;
  rng?: () => number;
}): DecisaoConvite {
  const nada = (motivo: string): DecisaoConvite => ({
    caption: input.caption,
    dmKeyword: null,
    dmConfirmacao: false,
    ctaTipo: null,
    motivo,
    templateId: null,
  });
  const { cfg } = input;
  if (!travaAberta(cfg, { commentDmEnabled: input.commentDmEnabled, link: input.linkDestino })) {
    return nada("trava fechada");
  }
  // RB84 — só post só do Instagram (a legenda é uma só: o convite vazaria
  // para o Threads e para o YouTube).
  if (input.targetPlatforms.length !== 1 || input.targetPlatforms[0] !== "instagram") {
    return nada("post vai para outras redes além do Instagram");
  }
  if (!programaLiberado(cfg, input.post)) return nada("programa de afiliado inativo (RB93)");
  if (input.convitesNaSemana >= cfg.commentDm.maxPostsComConviteSemana) {
    return nada("teto de posts com convite na semana");
  }
  const entregaConfirmada = Boolean(cfg.commentDm.entregaConfirmadaEm);
  if (!entregaConfirmada && input.confirmacaoAberta) {
    return nada("post de confirmação com a janela aberta (RB82)");
  }
  const material = (input.post.dmMaterial ?? "").trim();
  if (!material) return nada("sem dm_material no post");
  const palavra = derivarPalavra({
    dmMaterial: material,
    ferramenta: input.post.ferramenta,
    proibidas: cfg.commentDm.palavrasProibidas,
    usadas30d: input.palavrasUsadas30d,
  });
  if (!palavra) return nada("sem palavra válida (RB85)");
  const link = input.linkEscrito ?? input.linkDestino;
  const rng = input.rng ?? Math.random;
  const ordem = [...CONVITES].sort(() => rng() - 0.5);
  for (const m of ordem) {
    const texto = preencher(m.texto, { PALAVRA: palavra, material, link });
    if (!texto) continue;
    if (conferirTexto(texto, "dm", { palavraPermitida: palavra, permitidos: [link], entregaReal: true })) continue;
    return {
      caption: inserirConvite(input.caption, texto),
      dmKeyword: palavra,
      // Antes da entrega confirmada, este é o post de confirmação (RB83 (2)).
      dmConfirmacao: !entregaConfirmada,
      ctaTipo: "convite",
      motivo: null,
      templateId: m.id,
    };
  }
  return nada("nenhum modelo de convite passou na conferência");
}

/**
 * RB87 — monta a DM (§11.3.4). Afiliado: o #publi na 1ª linha e o aviso de
 * mensagem automática na 2ª, alternando A1 a A4. `{linha_de_verdade}`: o
 * custo pela página oficial quando o post tem custo e fonte; senão "Não testei
 * à mão". Devolve null quando falta campo ou a conferência falha (RB103).
 */
export function montarDm(input: {
  perfil: string;
  palavra: string;
  assunto: string | null;
  material: string | null;
  link: string | null;
  custo?: string | null;
  sourceUrl?: string | null;
  afiliado: boolean;
  rng?: () => number;
}): { texto: string; templateId: string } | { texto: null; templateId: string | null; conferencia: string } {
  const fonte = dominio(input.sourceUrl);
  const linhaDeVerdade =
    input.custo && fonte
      ? `Custo: ${input.custo}, pela página oficial (${fonte}).`
      : "Não testei à mão: é o que a página oficial mostra.";
  const modelos: Modelo[] = input.afiliado ? DM_AFILIADO : [DM_SEM_AFILIADO];
  const m = modelos[Math.floor((input.rng ?? Math.random)() * modelos.length) % modelos.length];
  const texto = preencher(m.texto, {
    perfil: input.perfil.replace(/^@/, ""),
    PALAVRA: input.palavra,
    assunto: input.assunto,
    material: input.material,
    link: input.link,
    linha_de_verdade: linhaDeVerdade,
  });
  if (!texto) return { texto: null, templateId: m.id, conferencia: "campo-faltando" };
  const falha = conferirTexto(texto, "dm", {
    palavraPermitida: input.palavra,
    permitidos: [input.link, fonte],
    entregaReal: true,
  });
  if (falha) return { texto: null, templateId: m.id, conferencia: falha };
  return { texto, templateId: m.id };
}

/** O "assunto" da DM: a 1ª linha da legenda, curta e sem hashtag. */
export function assuntoDoPost(caption: string | null | undefined): string | null {
  const primeira = (caption ?? "")
    .split("\n")
    .map((l) => l.trim())
    .find((l) => l && !l.startsWith("#"));
  if (!primeira) return null;
  const limpa = primeira.replace(/[.!?:]+$/, "");
  return limpa.length > 70 ? `${limpa.slice(0, 67).trimEnd()}...` : limpa;
}
