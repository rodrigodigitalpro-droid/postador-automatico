/**
 * parametros-marca — P-0009/T-02 (Playbook de @inteligenciafelix §8.10 e
 * §8.18.3): o "arquivo de parâmetros que o Oráculo atualiza", guardado por
 * conta em `social_accounts.parametros_marca` (jsonb). Nulo = o robô como hoje.
 *
 * O JSON gravado é o bloco v0.1 da §8.10, com a sobreposição v1.1 (fase sem
 * avatar) na chave `v1_1`, e o bloco do produtor. O leitor aplica a v1.1 sobre
 * a v0.1 SÓ nas chaves que a §8.10 lista, valida tudo com Zod e devolve o
 * objeto pronto, ou `params: null` com o motivo. Parâmetro inválido nunca liga
 * nada. Chave desconhecida é ignorada, com aviso.
 *
 * PURO e testável.
 */
import { z } from "zod";

export const LINHAS = ["demo", "noticia", "do_zero", "por_tras", "por_tras_robo"] as const;
export type LinhaGrade = (typeof LINHAS)[number];
export const REDES = ["instagram", "shorts", "threads"] as const;
export type RedeGrade = (typeof REDES)[number];
export const DIAS = ["seg", "ter", "qua", "qui", "sex", "sab", "dom"] as const;
export type Dia = (typeof DIAS)[number];

/** Chaves que a v1.1 sobrepõe (§8.10, "sobrepõem os da v0.1 só nas chaves listadas"). */
export const CHAVES_V1_1 = [
  "fase_video",
  "avatar_ligado",
  "voz",
  "duracao_alvo_s_sem_voz",
  "grade",
  "moldes_ativos",
  "slides_padrao",
  "gatilho_volta_avatar",
] as const;

const hora = z.string().regex(/^\d{2}:\d{2}$/);
const numeroLinha = z.number().int().min(0);
const gradeRede = z.object({
  demo: numeroLinha,
  noticia: numeroLinha,
  do_zero: numeroLinha,
  por_tras: numeroLinha,
  por_tras_robo: numeroLinha.optional(),
});
const modo = z.enum(["off", "ensaio", "publica"]);
const porLinha = z.record(z.string(), modo);

/**
 * P-0009/T-25 (grade v1.3): a vaga do dia é um rótulo ("demo") ou uma LISTA de
 * rótulos com hora ("demo@08:00"). O Threads tem 2 vagas por dia.
 */
const vagasDaRede = z.record(z.string(), z.union([z.string(), z.array(z.string()).min(1)]));
/** horários: o de antes (dia → HH:MM) ou a lista do dia (["08:00", "10:30"]), igual para todo dia. */
const horariosDaRede = z.union([z.record(z.string(), hora), z.array(hora)]);

/** A trava de pauta da grade v1.3 (substitui "a ferramenta não volta em 7 dias"). */
const travaPautaSchema = z.object({
  mesma_pauta_mesma_rede_dias: z.number().int().min(0),
  mesma_ferramenta_max_por_rede_7d: z.number().int().min(1),
  mesma_ferramenta_intervalo_min_h: z.number().min(0),
  escopo: z.enum(["rede", "conta"]).default("rede"),
});

const schema = z.object({
  noticia_ligada: z.boolean(),
  /** transicao: o teto de 50% (R9) não recusa a grade e vale o preenchimento; alvo (padrão): como antes */
  fase_grade: z.enum(["transicao", "alvo"]).optional(),
  teto_linha_pct: z.number().min(1).max(100).optional(),
  frequencia: z
    .record(z.string(), z.object({ por_dia: z.number().int().min(0), por_semana: z.number().int().min(0) }).passthrough())
    .optional(),
  grade: z.object({
    instagram: gradeRede,
    shorts: gradeRede,
    threads: gradeRede,
    stories: z.unknown().optional(),
  }),
  grade_b: z.unknown().optional(),
  vagas_semana_b_troca: z.unknown().optional(),
  short_acompanha_reel: z.boolean().optional(),
  /** o 2º horário do feed e do Short (Playbook v1.3 §8.10): o produtor ainda não lê; desligado */
  segundo_horario_feed: z.unknown().optional(),
  preenchimento: z
    .object({
      recuo_formato: z.record(z.string(), z.string()).optional(),
      ordem: z.array(z.enum(LINHAS)).min(1),
      sem_pauta: z.string().optional(),
      troca_quando_linha_entra: z.string().optional(),
    })
    .optional(),
  trava_pauta: travaPautaSchema.optional(),
  /**
   * A pauta de cada vaga da semana, como o Playbook aprovou (§3.0.4 v1.3):
   * data → rede → hora → pauta. É PREFERÊNCIA: só vale se a pauta estiver
   * ativa, tiver o formato e passar na trava; senão, a escolha de sempre.
   */
  agenda_pautas: z.record(z.string(), z.record(z.string(), z.record(z.string(), z.string()))).optional(),
  /** domínios que SOMAM à `fontes_oficiais` (Playbook v1.3); o leitor junta */
  fontes_oficiais_acrescimo: z.array(z.string().min(3)).optional(),
  reposicao: z.unknown().optional(),
  formatos_instagram: z.record(z.string(), z.number().int().min(0)).optional(),
  threads_video: z.boolean().optional(),
  threads_carrossel: z.boolean().optional(),
  horarios: z.object({
    instagram: horariosDaRede,
    shorts: horariosDaRede,
    threads: horariosDaRede,
    stories: horariosDaRede.optional(),
  }),
  janelas: z.unknown().optional(),
  moldes_ativos: z.record(z.string(), z.record(z.string(), z.number().min(0))),
  duracao_alvo_s: z.record(z.string(), z.tuple([z.number(), z.number()])).optional(),
  duracao_alvo_s_sem_voz: z.record(z.string(), z.tuple([z.number(), z.number()])).optional(),
  slides_padrao: z.record(z.string(), z.number().int().min(0)).optional(),
  series: z.array(z.unknown()).optional(),
  afiliados: z.record(z.string(), z.unknown()).optional(),
  fase_video: z.enum(["sem_avatar", "com_avatar"]).optional(),
  avatar_ligado: z.boolean().optional(),
  voz: z.unknown().optional(),
  gatilho_volta_avatar: z.unknown().optional(),
  // ── o bloco do produtor (§8.18.3) ──
  vagas_semana: z.object({
    instagram: vagasDaRede,
    shorts: vagasDaRede,
    threads: vagasDaRede,
    /** os Stories não consomem pauta (a prova do post do feed): o produtor ainda não lê */
    stories: vagasDaRede.optional(),
  }),
  produtor: z.object({
    threads_texto: porLinha,
    carrossel: porLinha,
    reel_short: porLinha,
    stories: porLinha.optional(),
    ensaio_por_rodada: z.record(z.string(), z.number().int().min(0)).optional(),
  }),
  ponte_tweet_reel: z.object({ ligada: z.boolean(), redes: z.array(z.string()) }),
  fontes_oficiais: z.array(z.string().min(3)),
  ferramentas_saida_fotorrealista: z.array(z.string()).optional(),
});

export type ParametrosMarca = z.infer<typeof schema>;
export type TravaPauta = z.infer<typeof travaPautaSchema>;

/** Uma vaga de `vagas_semana` já aberta: o rótulo, a hora (se veio com @) e a chave única do dia. */
export interface VagaDeclarada {
  rotulo: string;
  hora: string | null;
  /** única no dia e na rede (é a chave de `produtor_vagas.vaga`): "demo" no formato antigo, "demo@08:00" na lista */
  chave: string;
}

/** As vagas de um dia de uma rede, no formato antigo (string) ou na lista. PURO. */
export function vagasDeclaradas(valor: string | readonly string[] | undefined): VagaDeclarada[] {
  if (valor === undefined) return [];
  if (typeof valor === "string") return [{ rotulo: valor.trim(), hora: null, chave: valor.trim() }];
  return valor.map((item) => {
    const [rotulo, h] = item.split("@").map((x) => x.trim());
    return { rotulo, hora: h && /^\d{2}:\d{2}$/.test(h) ? h : null, chave: h ? `${rotulo}@${h}` : rotulo };
  });
}

/** A hora de uma vaga: a do "@", senão a de `horarios` (por dia, ou a da posição na lista). PURO. */
export function horaDaVaga(
  horarios: Record<string, string> | readonly string[] | undefined,
  dia: Dia,
  vaga: VagaDeclarada,
  posicao: number
): string | null {
  if (vaga.hora) return vaga.hora;
  if (!horarios) return null;
  if (Array.isArray(horarios)) return horarios[posicao] ?? null;
  return (horarios as Record<string, string>)[dia] ?? null;
}

/** A trava em vigor: a da grade v1.3, ou a de antes (ferramenta 1 vez em 7 dias, na conta inteira). */
export const TRAVA_LEGADA: TravaPauta = {
  mesma_pauta_mesma_rede_dias: 0,
  mesma_ferramenta_max_por_rede_7d: 1,
  mesma_ferramenta_intervalo_min_h: 0,
  escopo: "conta",
};
export function travaEmVigor(params: ParametrosMarca): TravaPauta {
  return params.trava_pauta ?? TRAVA_LEGADA;
}

const CONHECIDAS = new Set([...Object.keys(schema.shape), "v1_1"]);

/** A linha de uma vaga ("reel_demo", "carrossel_do_zero", "demo"...). */
export function linhaDaVaga(vaga: string): LinhaGrade | null {
  const v = vaga.trim().toLowerCase();
  for (const l of ["por_tras_robo", "por_tras", "do_zero", "noticia", "demo"] as const) {
    if (v === l || v.endsWith(`_${l}`)) return l;
  }
  return null;
}

/** O formato de uma vaga do Instagram ("reel_demo" → "reel"); fora do IG, o da rede. */
export function formatoDaVaga(rede: RedeGrade, vaga: string): string {
  if (rede === "threads") return "threads_texto";
  if (rede === "shorts") return "reel_short";
  const linha = linhaDaVaga(vaga);
  const f = linha ? vaga.slice(0, vaga.length - linha.length).replace(/_$/, "") : vaga;
  return f === "reel" ? "reel_short" : f;
}

export interface LeituraParametros {
  params: ParametrosMarca | null;
  motivo: string | null;
  avisos: string[];
}

/**
 * Lê o bloco da conta. null/indefinido → `params: null` (o robô como hoje).
 */
export function lerParametrosMarca(raw: unknown): LeituraParametros {
  const avisos: string[] = [];
  if (raw === null || raw === undefined) return { params: null, motivo: "sem parametros_marca", avisos };
  if (typeof raw !== "object" || Array.isArray(raw)) {
    return { params: null, motivo: "parametros_marca não é um objeto", avisos };
  }
  const base = { ...(raw as Record<string, unknown>) };
  for (const k of Object.keys(base)) {
    if (!CONHECIDAS.has(k)) {
      avisos.push(`chave desconhecida ignorada: ${k}`);
      delete base[k];
    }
  }
  // v1.1 sobre a v0.1, só nas chaves listadas.
  const v11 = base.v1_1;
  delete base.v1_1;
  if (v11 && typeof v11 === "object" && !Array.isArray(v11)) {
    for (const [k, v] of Object.entries(v11 as Record<string, unknown>)) {
      if ((CHAVES_V1_1 as readonly string[]).includes(k)) base[k] = v;
      else avisos.push(`chave da v1_1 fora da lista da §8.10 ignorada: ${k}`);
    }
  }
  const r = schema.safeParse(base);
  if (!r.success) {
    const p = r.error.issues[0];
    return { params: null, motivo: `inválido em ${p.path.join(".") || "(raiz)"}: ${p.message}`, avisos };
  }
  const params = r.data;
  if (params.fontes_oficiais_acrescimo?.length) {
    params.fontes_oficiais = [...new Set([...params.fontes_oficiais, ...params.fontes_oficiais_acrescimo])];
  }

  const transicao = params.fase_grade === "transicao";
  const teto = params.teto_linha_pct ?? 50;
  // R9 — nenhuma linha passa do teto (50%) da grade de uma rede. Em `transicao`
  // (grade v1.3, só o Demo no ar), o teto não recusa: vale o preenchimento.
  for (const rede of REDES) {
    const g = params.grade[rede] as Record<string, number | undefined>;
    const total = Object.values(g).reduce<number>((a, b) => a + (b ?? 0), 0);
    for (const [linha, n] of Object.entries(g)) {
      if (total > 0 && (n ?? 0) * 100 > total * teto) {
        if (transicao) {
          avisos.push(`grade.${rede}.${linha} passa de ${teto}% da rede (${n} de ${total}): aceito em fase_grade = transicao`);
          continue;
        }
        return { params: null, motivo: `grade.${rede}.${linha} passa de ${teto}% da rede (${n} de ${total}, teto da R9)`, avisos };
      }
    }
  }
  // vagas_semana tem de bater com a grade, rede a rede e linha a linha.
  for (const rede of REDES) {
    const contagem: Record<string, number> = {};
    let total = 0;
    for (const [dia, valor] of Object.entries(params.vagas_semana[rede])) {
      if (!(DIAS as readonly string[]).includes(dia)) {
        return { params: null, motivo: `vagas_semana.${rede}.${dia}: dia inválido`, avisos };
      }
      const chaves = new Set<string>();
      const declaradas = vagasDeclaradas(valor);
      for (const [i, v] of declaradas.entries()) {
        const linha = linhaDaVaga(v.rotulo);
        if (!linha) return { params: null, motivo: `vagas_semana.${rede}.${dia}: linha desconhecida em "${v.rotulo}"`, avisos };
        if (Array.isArray(valor) && !horaDaVaga(params.horarios[rede], dia as Dia, v, i)) {
          return { params: null, motivo: `vagas_semana.${rede}.${dia}: "${v.chave}" sem hora (use rotulo@HH:MM)`, avisos };
        }
        if (chaves.has(v.chave)) {
          return { params: null, motivo: `vagas_semana.${rede}.${dia}: a vaga "${v.chave}" aparece 2 vezes no dia`, avisos };
        }
        chaves.add(v.chave);
        contagem[linha] = (contagem[linha] ?? 0) + 1;
        total++;
      }
    }
    const g = params.grade[rede] as Record<string, number | undefined>;
    for (const linha of LINHAS) {
      if ((contagem[linha] ?? 0) !== (g[linha] ?? 0)) {
        return {
          params: null,
          motivo: `vagas_semana.${rede} não bate com grade.${rede}.${linha} (${contagem[linha] ?? 0} vagas contra ${g[linha] ?? 0})`,
          avisos,
        };
      }
    }
    // a frequência do dono: em `alvo`, o total de vagas da rede é o da semana.
    const freq = params.frequencia?.[rede];
    if (freq && total !== freq.por_semana) {
      const msg = `vagas_semana.${rede} tem ${total} vagas e frequencia.${rede}.por_semana pede ${freq.por_semana}`;
      if (!transicao) return { params: null, motivo: msg, avisos };
      avisos.push(msg);
    }
  }
  return { params, motivo: null, avisos };
}

/**
 * Os valores iniciais da §8.10 (v0.1 + sobreposição v1.1) e do bloco do
 * produtor (§8.18.3), convertidos para JSON sem mudar valor. `produtor.*` nasce
 * todo `off`: quem liga uma etapa é o dono.
 */
export const PARAMETROS_MARCA_INICIAIS = {
  noticia_ligada: false,
  grade: {
    instagram: { demo: 2, noticia: 0, do_zero: 2, por_tras: 1 },
    shorts: { demo: 1, noticia: 0, do_zero: 1, por_tras: 1 },
    threads: { demo: 2, noticia: 0, do_zero: 1, por_tras: 2 },
  },
  formatos_instagram: { reel: 3, carrossel: 2, imagem_unica: 0 },
  threads_video: false,
  threads_carrossel: false,
  horarios: {
    instagram: { seg: "12:00", ter: "12:00", qua: "12:00", qui: "12:00", sex: "12:00" },
    shorts: { ter: "11:00", qua: "11:00", qui: "11:00" },
    threads: { seg: "08:00", ter: "08:00", qua: "08:00", qui: "08:00", sex: "08:00" },
  },
  janelas: {
    instagram: [
      { dias: ["ter", "qua", "qui"], horas: ["11:00-15:00", "18:00-23:00"] },
      { dias: ["seg", "sex"], horas: ["11:00-15:00"] },
    ],
    shorts: [{ dias: ["ter", "qua", "qui"], horas: ["10:00-13:00", "20:00-22:00"] }],
    threads: [{ dias: ["seg", "ter", "qua", "qui", "sex"], horas: ["06:00-11:00"] }],
  },
  moldes_ativos: {
    demo: { D1: 1, D2: 1 },
    noticia: { N1: 1, N2: 1 },
    do_zero: { Z1: 1, Z2: 1 },
    por_tras: { P1: 1, P2: 1 },
  },
  duracao_alvo_s: { shorts: [45, 58], instagram: [35, 55], threads: [35, 45] },
  slides_padrao: { noticia: 6, demo: 7, demo_lista: 10, do_zero: 6, por_tras: 8 },
  series: [],
  afiliados: {
    submagic: { ativo: false, link: "[INSERIR]", cupom: "[INSERIR]" },
    opusclip: { ativo: false, link: "[INSERIR]", cupom: null },
    elevenlabs: { ativo: false, link: "[INSERIR]", cupom: null },
  },
  v1_1: {
    fase_video: "sem_avatar",
    avatar_ligado: false,
    voz: { ligada: false, motor: "kokoro", voz_id: null, teste_aprovado_em: null },
    duracao_alvo_s_sem_voz: { shorts: [36, 45], instagram: [35, 45], threads: [35, 40] },
    grade: {
      instagram: { demo: 2, noticia: 0, do_zero: 2, por_tras: 0, por_tras_robo: 1 },
      shorts: { demo: 1, noticia: 0, do_zero: 1, por_tras: 0, por_tras_robo: 1 },
      threads: { demo: 2, noticia: 0, do_zero: 1, por_tras: 0, por_tras_robo: 2 },
    },
    moldes_ativos: {
      demo: { D1: 1, D2s: 1 },
      noticia: { N1: 1, N2: 1 },
      do_zero: { Z1: 1, Z2s: 1 },
      por_tras: { P1: 0, P2: 0 },
      por_tras_robo: { PR1: 1, PR2: 1 },
    },
    slides_padrao: { noticia: 6, demo: 7, demo_lista: 10, do_zero: 6, por_tras: 0 },
    gatilho_volta_avatar: {
      receita_base: "recebida",
      custo_degrau2_usd: 76,
      cambio: "ptax_venda_ultimo_dia_util_do_mes",
      meses_fechados: 1,
      avisado_em: null,
    },
  },
  vagas_semana: {
    instagram: { seg: "carrossel_do_zero", ter: "reel_demo", qua: "carrossel_demo", qui: "reel_do_zero", sex: "reel_por_tras_robo" },
    shorts: { ter: "demo", qua: "por_tras_robo", qui: "do_zero" },
    threads: { seg: "do_zero", ter: "demo", qua: "por_tras_robo", qui: "demo", sex: "por_tras_robo" },
  },
  produtor: {
    threads_texto: { demo: "off" },
    carrossel: { demo: "off" },
    reel_short: { demo: "off" },
    ensaio_por_rodada: { threads_texto: 3, carrossel: 3, reel_short: 2 },
  },
  ponte_tweet_reel: { ligada: true, redes: ["instagram", "facebook", "tiktok", "youtube"] },
  fontes_oficiais: [
    "support.google.com",
    "labs.google",
    "elevenlabs.io",
    "opus.pro",
    "help.opus.pro",
    "runway.com",
    "help.runwayml.com",
    "submagic.co",
    "about.fb.com",
    "creators.instagram.com",
    // P-0009/T-24, Arquiteto em 14/12: as páginas oficiais da Higgsfield, do Claude e do Google (BP-34, 36, 37, 39)
    "higgsfield.ai",
    "claude.com",
    "blog.google",
  ],
  ferramentas_saida_fotorrealista: ["runway", "higgsfield", "nano_banana", "google_flow", "seedance"],
} as const;
