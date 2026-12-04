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

const schema = z.object({
  noticia_ligada: z.boolean(),
  grade: z.object({ instagram: gradeRede, shorts: gradeRede, threads: gradeRede }),
  formatos_instagram: z.record(z.string(), z.number().int().min(0)).optional(),
  threads_video: z.boolean().optional(),
  threads_carrossel: z.boolean().optional(),
  horarios: z.object({
    instagram: z.record(z.string(), hora),
    shorts: z.record(z.string(), hora),
    threads: z.record(z.string(), hora),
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
    instagram: z.record(z.string(), z.string()),
    shorts: z.record(z.string(), z.string()),
    threads: z.record(z.string(), z.string()),
  }),
  produtor: z.object({
    threads_texto: porLinha,
    carrossel: porLinha,
    reel_short: porLinha,
    ensaio_por_rodada: z.record(z.string(), z.number().int().min(0)).optional(),
  }),
  ponte_tweet_reel: z.object({ ligada: z.boolean(), redes: z.array(z.string()) }),
  fontes_oficiais: z.array(z.string().min(3)),
  ferramentas_saida_fotorrealista: z.array(z.string()).optional(),
});

export type ParametrosMarca = z.infer<typeof schema>;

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

  // R9 — nenhuma linha passa de 50% da grade de uma rede.
  for (const rede of REDES) {
    const g = params.grade[rede] as Record<string, number | undefined>;
    const total = Object.values(g).reduce<number>((a, b) => a + (b ?? 0), 0);
    for (const [linha, n] of Object.entries(g)) {
      if (total > 0 && (n ?? 0) * 2 > total) {
        return { params: null, motivo: `grade.${rede}.${linha} passa de 50% da rede (${n} de ${total}, teto da R9)`, avisos };
      }
    }
  }
  // vagas_semana tem de bater com a grade, rede a rede e linha a linha.
  for (const rede of REDES) {
    const contagem: Record<string, number> = {};
    for (const [dia, vaga] of Object.entries(params.vagas_semana[rede])) {
      if (!(DIAS as readonly string[]).includes(dia)) {
        return { params: null, motivo: `vagas_semana.${rede}.${dia}: dia inválido`, avisos };
      }
      const linha = linhaDaVaga(vaga);
      if (!linha) return { params: null, motivo: `vagas_semana.${rede}.${dia}: linha desconhecida em "${vaga}"`, avisos };
      contagem[linha] = (contagem[linha] ?? 0) + 1;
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
  ],
  ferramentas_saida_fotorrealista: ["runway", "higgsfield", "nano_banana", "google_flow", "seedance"],
} as const;
