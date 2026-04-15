import { z } from "zod";

export const ScheduleSuggestionSchema = z.object({
  suggested_times: z
    .array(z.string().regex(/^\d{2}:\d{2}$/, "Horario deve ser HH:MM"))
    .min(1, "Pelo menos 1 horario sugerido")
    .max(3, "Maximo 3 horarios"),
  justification: z.string().min(1, "Justificativa obrigatoria"),
  timezone_recommendation: z.string().min(1),
});

export type ScheduleSuggestion = z.infer<typeof ScheduleSuggestionSchema>;

export const DailyInsightSchema = z.object({
  date: z.string(),
  reach: z.number(),
  interactions: z.number(),
});

export type DailyInsight = z.infer<typeof DailyInsightSchema>;
