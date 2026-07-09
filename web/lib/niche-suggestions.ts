/**
 * Sugestões de nicho pro campo do Settings (combobox híbrido).
 *
 * CONTRATO (F3/M-108): nicho é TEXTO LIVRE — qualquer texto gera conteúdo sob
 * medida, porque o motor injeta o texto direto nos prompts de geração. Esta
 * lista NÃO restringe nada: só acelera a descoberta e permite sinalizar quais
 * nichos ganham perfil visual afinado (paleta de mídia, música e horários).
 *
 * PROFILE_KEYS é ESPELHO das chaves de src/niches/niche-profile.ts
 * (resolveNicheProfile — match por substring em lowercase, sem tirar acento).
 * Divergência aqui só afeta o aviso informativo do painel, nunca a geração.
 */

export const NICHE_SUGGESTIONS = [
  'Inteligência Artificial e Tecnologia',
  'Saúde e Bem-Estar',
  'Fitness e Musculação',
  'Alimentação e Nutrição',
  'Estética e Beleza',
  'Moda e Lifestyle',
  'Empreendedorismo',
  'Marketing Digital',
  'Finanças Pessoais',
  'Educação e Cursos',
  'Culinária',
  'Espiritualidade e Meditação',
  'Fotografia',
  'Pets e Animais',
  'Viagens',
] as const;

const PROFILE_KEYS = [
  'saude', 'saúde', 'emagrecimento', 'health', 'nutri', 'nutrição', 'cha',
  'chá', 'suplemento', 'fitness', 'treino', 'academia', 'negocios',
  'negócios', 'empreendedorismo', 'empreender', 'business', 'marketing',
  'financas', 'finanças', 'investimento', 'dinheiro', 'beleza', 'moda',
  'estetica', 'estética', 'maquiagem', 'tecnologia', 'tech', 'programacao',
  'programação', 'inteligencia artificial', 'inteligência artificial',
  'educacao', 'educação', 'ensino', 'concurso', 'gastronomia', 'culinaria',
  'culinária', 'receita', 'comida', 'espiritualidade', 'espiritual',
  'meditacao', 'meditação',
] as const;

/** True quando o nicho digitado casa um perfil visual afinado do motor. */
export function hasTunedProfile(niche: string | null | undefined): boolean {
  const n = (niche ?? '').toLowerCase();
  return PROFILE_KEYS.some((key) => n.includes(key));
}
