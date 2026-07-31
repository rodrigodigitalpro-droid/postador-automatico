// src/niches/niche-profile.ts
//
// PERFIL ÚNICO DE NICHO (M-16 em docs/MELHORIAS.md)
//
// Antes: 4 mapas de nicho espalhados e inconsistentes (fotos em
// image-fetcher, música em music-fetcher, janelas de horário em
// optimal-time, paletas em generate_image.py). Este módulo é a FONTE ÚNICA
// para os consumidores TypeScript; as paletas do Pillow permanecem no
// script Python (runtime separado) — manter as chaves de nicho em sincronia
// ao adicionar um nicho novo.
//
// Semântica de resolução preservada dos mapas originais: match por
// SUBSTRING no nicho (case-insensitive), chave mais longa vence.

import type { MusicMood } from "../media/music-library.js";

export interface NicheProfile {
  /** Query de FOTO de fundo (Pixabay imagens) — substantivos concretos. */
  photoQuery: string;
  /** Query de B-ROLL (Pixabay vídeos) — cenas em movimento do nicho. */
  videoQuery: string;
  /** Mood padrão de trilha sonora (pasta da biblioteca no R2 — M-41). */
  musicMood: MusicMood;
  /** Janelas de pico de publicação, em hora BRT decimal (19.5 = 19:30). */
  windows: number[];
}

// ── Famílias (valores compartilhados) ────────────────────────────────────
// M-173 — TODO perfil tem >= 3 janelas: o produto permite postsPerDay até 3
// (MAX_POSTS_PER_DAY) e planPublishTimes corta os picos em postsPerDay — com
// 2 janelas no perfil, o 3º post do dia ia SEMPRE pra amanhã (caso real
// 22/07: fundador subiu pra 3/dia e só 2 agendaram hoje). A 3ª janela de
// cada família segue o hábito do público BR do nicho.
const SAUDE = {
  videoQuery: "healthy lifestyle wellness routine",
  musicMood: "chill" as const,
  // manhã (rotina saudável começa cedo) + almoço + noite
  windows: [7.5, 12.5, 20.0],
};
const FITNESS = {
  videoQuery: "fitness workout training gym",
  musicMood: "energetic" as const,
  windows: [6.5, 17.5, 19.5],
};
const NEGOCIOS = {
  videoQuery: "business office working professional",
  musicMood: "uplifting" as const,
  windows: [8.0, 12.0, 18.5],
};
const BELEZA = {
  videoQuery: "beauty skincare cosmetics elegant",
  musicMood: "uplifting" as const,
  windows: [13.0, 19.0, 21.0],
};
const TECH = {
  videoQuery: "person using technology computer modern",
  musicMood: "electronic" as const,
  // M-190 (30/07/2026) — dado REAL da conta @inteligenciafelix:
  // 21h BRT = alcance médio 538 (melhor horário verificado, feed de Shorts
  // é descoberta fria — brasileiro está no prime time). 18h BRT = 195.
  // Janela anterior (19.5h) era próxima ao ideal mas subestimava o 21h.
  // 3ª janela (15h) mantida pra flexibilidade quando postsPerDay=3:
  // tarde de semana (scroll no trabalho) ainda captura público de nicho.
  // Atenção: janelas aprendidas (M-174) têm PRECEDÊNCIA sobre estas
  // quando a conta acumula histórico de engajamento suficiente.
  windows: [15.0, 18.0, 21.0],
};
const EDUCACAO = {
  videoQuery: "studying books learning education",
  musicMood: "chill" as const,
  // almoço + saída da aula + estudo noturno
  windows: [12.5, 17.5, 20.5],
};
const GASTRO = {
  videoQuery: "cooking food kitchen preparation",
  musicMood: "acoustic" as const,
  // pré-almoço + pré-jantar + noite (escolhendo o jantar)
  windows: [11.0, 18.0, 20.5],
};
const ESPIRITUAL = {
  videoQuery: "meditation calm mindfulness zen",
  musicMood: "chill" as const,
  // reflexão da manhã + pausa do almoço + fim do dia
  windows: [7.0, 12.5, 21.5],
};

/**
 * Tabela única: chave de nicho → perfil completo.
 * Os photoQuery preservam EXATAMENTE os valores do mapa original do
 * image-fetcher (sem mudança de comportamento das fotos).
 */
const NICHES: Record<string, NicheProfile> = {
  // Saúde / emagrecimento / nutrição
  saude: { photoQuery: "healthy lifestyle wellness nature", ...SAUDE },
  "saúde": { photoQuery: "healthy lifestyle wellness nature", ...SAUDE },
  emagrecimento: { photoQuery: "healthy food fitness lifestyle", ...SAUDE },
  health: { photoQuery: "healthy lifestyle wellness nature", ...SAUDE },
  nutri: { photoQuery: "healthy food vegetables fresh", ...SAUDE },
  "nutrição": { photoQuery: "healthy food vegetables fresh", ...SAUDE },
  cha: { photoQuery: "herbal tea natural wellness", ...SAUDE, videoQuery: "herbal tea preparation natural" },
  "chá": { photoQuery: "herbal tea natural wellness", ...SAUDE, videoQuery: "herbal tea preparation natural" },
  suplemento: { photoQuery: "natural supplements wellness herbs", ...SAUDE },
  // Fitness / treino / academia
  fitness: { photoQuery: "fitness workout gym training", ...FITNESS },
  treino: { photoQuery: "fitness workout gym training", ...FITNESS },
  academia: { photoQuery: "fitness gym training athlete", ...FITNESS },
  // Negócios / empreendedorismo / marketing / finanças
  negocios: { photoQuery: "business office modern professional", ...NEGOCIOS },
  "negócios": { photoQuery: "business office modern professional", ...NEGOCIOS },
  empreendedorismo: { photoQuery: "entrepreneur startup workspace", ...NEGOCIOS },
  empreender: { photoQuery: "entrepreneur startup workspace", ...NEGOCIOS },
  business: { photoQuery: "business office modern professional", ...NEGOCIOS },
  marketing: { photoQuery: "marketing creative workspace laptop", ...NEGOCIOS },
  financas: { photoQuery: "finance money investment growth", ...NEGOCIOS },
  "finanças": { photoQuery: "finance money investment growth", ...NEGOCIOS },
  investimento: { photoQuery: "finance investment stock market", ...NEGOCIOS },
  dinheiro: { photoQuery: "money finance success", ...NEGOCIOS },
  // Beleza / moda / estética
  beleza: { photoQuery: "beauty skincare cosmetics elegant", ...BELEZA },
  moda: { photoQuery: "fashion style elegant model", ...BELEZA },
  estetica: { photoQuery: "beauty spa skincare elegant", ...BELEZA },
  "estética": { photoQuery: "beauty spa skincare elegant", ...BELEZA },
  maquiagem: { photoQuery: "makeup beauty cosmetics", ...BELEZA },
  // Tecnologia / IA
  tecnologia: { photoQuery: "person using laptop technology modern", ...TECH },
  tech: { photoQuery: "person using laptop technology modern", ...TECH },
  programacao: { photoQuery: "code programming computer developer", ...TECH },
  "programação": { photoQuery: "code programming computer developer", ...TECH },
  "inteligencia artificial": {
    photoQuery: "person using laptop technology workspace",
    ...TECH,
    videoQuery: "person working laptop technology office",
  },
  "inteligência artificial": {
    photoQuery: "person using laptop technology workspace",
    ...TECH,
    videoQuery: "person working laptop technology office",
  },
  // Educação
  educacao: { photoQuery: "education study books learning", ...EDUCACAO },
  "educação": { photoQuery: "education study books learning", ...EDUCACAO },
  ensino: { photoQuery: "education study books learning", ...EDUCACAO },
  concurso: { photoQuery: "education study books learning", ...EDUCACAO },
  // Gastronomia
  gastronomia: { photoQuery: "gourmet food cuisine plating", ...GASTRO },
  culinaria: { photoQuery: "cooking food kitchen ingredients", ...GASTRO },
  "culinária": { photoQuery: "cooking food kitchen ingredients", ...GASTRO },
  receita: { photoQuery: "cooking food ingredients fresh", ...GASTRO },
  comida: { photoQuery: "food cuisine delicious", ...GASTRO },
  // Espiritualidade
  espiritualidade: { photoQuery: "meditation calm zen nature", ...ESPIRITUAL },
  espiritual: { photoQuery: "meditation calm zen nature", ...ESPIRITUAL },
  meditacao: { photoQuery: "meditation calm zen nature", ...ESPIRITUAL },
  "meditação": { photoQuery: "meditation calm zen nature", ...ESPIRITUAL },
};

/** Perfil default (nicho desconhecido) — preserva os defaults originais. */
export const DEFAULT_PROFILE: NicheProfile = {
  photoQuery: "abstract premium minimal background",
  videoQuery: "abstract digital motion technology",
  musicMood: "uplifting",
  // M-173 — almoço + fim do expediente + prime time noturno
  windows: [12.0, 19.5, 21.0],
};

/**
 * Resolve o perfil de um nicho (substring, chave mais longa vence).
 * Nunca retorna null — cai no DEFAULT_PROFILE.
 */
export function resolveNicheProfile(niche: string): NicheProfile {
  const n = (niche ?? "").toLowerCase();
  let best: string | null = null;
  for (const key of Object.keys(NICHES)) {
    if (n.includes(key) && (best === null || key.length > best.length)) {
      best = key;
    }
  }
  return best ? NICHES[best] : DEFAULT_PROFILE;
}
