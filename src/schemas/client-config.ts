import { z } from "zod";

export const ClientConfigSchema = z.object({
  // Identidade do cliente
  clientId: z.string().min(1, "clientId é obrigatório"),
  nicho: z.string().min(1, "nicho é obrigatório"),
  tom: z.enum(["formal", "casual", "inspirador", "humoristico"], {
    errorMap: () => ({ message: "tom deve ser: formal | casual | inspirador | humoristico" }),
  }),
  idioma: z.enum(["pt-BR", "en-US", "es-ES"], {
    errorMap: () => ({ message: "idioma deve ser: pt-BR | en-US | es-ES" }),
  }),

  // Publicação
  frequencia: z
    .number()
    .int()
    .min(1, "frequencia mínima: 1 post/semana")
    .max(7, "frequencia máxima: 7 posts/semana"),

  // Agendamento
  modoAgendamento: z.enum(["manual", "ia-sem-dados", "ia-com-dados"], {
    errorMap: () => ({ message: "modoAgendamento deve ser: manual | ia-sem-dados | ia-com-dados" }),
  }),
  // Obrigatório apenas quando modoAgendamento === "manual"
  horariosFixos: z
    .array(
      z.string().regex(/^\d{2}:\d{2}$/, "horário deve estar no formato HH:MM")
    )
    .optional(),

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
