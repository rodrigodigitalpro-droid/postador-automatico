import { z } from "zod";

export const ClientConfigSchema = z.object({
  // Identidade do cliente
  clientId: z
    .string()
    .min(1, "clientId é obrigatório")
    .regex(
      /^[a-zA-Z0-9_-]+$/,
      "clientId deve conter apenas letras, números, _ ou - (sem / ou caracteres especiais)"
    ),

  // Identidade no dashboard (SaaS). Opcionais: quando ambos presentes, o motor
  // enfileira a publicação no banco do dashboard (fluxo enqueue → aprovação →
  // publicação). Ausentes: caminho legado single-client (pipeline auto-publish).
  userId: z.string().optional(),
  socialAccountId: z.string().optional(),
  nicho: z.string().min(1, "nicho é obrigatório"),
  instagramHandle: z.string().optional(),
  tom: z.enum(["formal", "casual", "inspirador", "humoristico"], {
    error: "tom deve ser: formal | casual | inspirador | humoristico",
  }),
  idioma: z.enum(["pt-BR", "en-US", "es-ES"], {
    error: "idioma deve ser: pt-BR | en-US | es-ES",
  }),

  // Publicação
  frequencia: z
    .number()
    .int()
    .min(1, "frequencia mínima: 1 post/semana")
    .max(7, "frequencia máxima: 7 posts/semana"),

  // Agendamento
  modoAgendamento: z.enum(["manual", "ia-sem-dados", "ia-com-dados"], {
    error: "modoAgendamento deve ser: manual | ia-sem-dados | ia-com-dados",
  }),
  // Obrigatório apenas quando modoAgendamento === "manual"
  horariosFixos: z
    .array(
      z.string().regex(/^\d{2}:\d{2}$/, "horário deve estar no formato HH:MM")
    )
    .optional(),

  // M-109 #controle-de-marca — controles do CLIENTE sobre o conteúdo da própria
  // marca (repassados de social_accounts por account-to-config). OPCIONAIS: um
  // payload antigo (sem estes campos) continua válido — undefined = comportamento
  // atual (gate/env do operador manda). A regra de precedência mora em quem CONSOME:
  //   - trendjackingEnabled: false desliga o news mode SÓ nesta conta (o gate/env
  //     global continua sendo o kill-switch do operador). Brand-safety é SEMPRE
  //     ativa e não tem toggle (inegociável).
  //   - followSlideEnabled: false desliga o slide de conversão do carrossel SÓ
  //     nesta conta (o env CAROUSEL_FOLLOW_SLIDE segue como kill-switch global).
  //   - reelVoice: preset de voz do reel. Ausente = padrão do sistema (envs mandam).
  trendjackingEnabled: z.boolean().optional(),
  followSlideEnabled: z.boolean().optional(),
  reelVoice: z.enum(["masculina", "feminina"]).optional(),

  // Credenciais Instagram
  // IMPORTANTE: armazena o NOME da env var, nunca o token diretamente
  // Exemplo: accessTokenEnvVar = "INSTAGRAM_TOKEN_RODRIGO"
  // Token real: process.env["INSTAGRAM_TOKEN_RODRIGO"]
  instagram: z.object({
    pageId: z.string().min(1, "pageId é obrigatório"),
    accessTokenEnvVar: z
      .string()
      .min(1)
      .regex(
        /^[A-Z_][A-Z0-9_]*$/,
        "accessTokenEnvVar deve ser um nome de variável de ambiente válido (ex: INSTAGRAM_TOKEN_RODRIGO)"
      ),
  }),
});

export type ClientConfig = z.infer<typeof ClientConfigSchema>;
