// web/lib/niche-windows.ts
//
// ESPELHO de src/niches/niche-profile.ts — manter em sincronia.
//
// O painel do web é um app Next.js separado (tsconfig próprio, sem acesso a
// ../src). Para mostrar os HORÁRIOS REAIS de pico do nicho no dashboard sem
// chamar o motor, espelhamos aqui APENAS o mapa de janelas (windows) e a
// semântica de resolução (substring, chave mais longa vence) do perfil de
// nicho. Ao adicionar/editar um nicho ou janela em src/niches/niche-profile.ts,
// replicar a mudança aqui.
//
// As janelas são horas BRT decimais (19.5 = 19:30). Brasília é UTC-3 fixo
// (sem horário de verão desde 2019), igual a src/scheduling/optimal-time.ts.

// ── Famílias de janelas (espelham as constantes do niche-profile) ──────────
// M-173 — todo perfil tem ≥3 janelas (o motor honra postsPerDay até 3);
// espelho atualizado junto (o painel mostrava 2 picos com 3 posts/dia).
const SAUDE = [7.5, 12.5, 20.0];
const FITNESS = [6.5, 17.5, 19.5];
const NEGOCIOS = [8.0, 12.0, 18.5];
const BELEZA = [13.0, 19.0, 21.0];
const TECH = [12.0, 15.5, 19.5];
const EDUCACAO = [12.5, 17.5, 20.5];
const GASTRO = [11.0, 18.0, 20.5];
const ESPIRITUAL = [7.0, 12.5, 21.5];

/** Janelas default (nicho desconhecido) — espelha DEFAULT_PROFILE.windows. */
const DEFAULT_WINDOWS = [12.0, 19.5, 21.0];

/**
 * Mapa chave de nicho → janelas de pico (hora BRT decimal).
 * Espelha as chaves de NICHES em src/niches/niche-profile.ts.
 */
const NICHE_WINDOWS: Record<string, number[]> = {
  // Saúde / emagrecimento / nutrição
  saude: SAUDE,
  'saúde': SAUDE,
  emagrecimento: SAUDE,
  health: SAUDE,
  nutri: SAUDE,
  'nutrição': SAUDE,
  cha: SAUDE,
  'chá': SAUDE,
  suplemento: SAUDE,
  // Fitness / treino / academia
  fitness: FITNESS,
  treino: FITNESS,
  academia: FITNESS,
  // Negócios / empreendedorismo / marketing / finanças
  negocios: NEGOCIOS,
  'negócios': NEGOCIOS,
  empreendedorismo: NEGOCIOS,
  empreender: NEGOCIOS,
  business: NEGOCIOS,
  marketing: NEGOCIOS,
  financas: NEGOCIOS,
  'finanças': NEGOCIOS,
  investimento: NEGOCIOS,
  dinheiro: NEGOCIOS,
  // Beleza / moda / estética
  beleza: BELEZA,
  moda: BELEZA,
  estetica: BELEZA,
  'estética': BELEZA,
  maquiagem: BELEZA,
  // Tecnologia / IA
  tecnologia: TECH,
  tech: TECH,
  programacao: TECH,
  'programação': TECH,
  'inteligencia artificial': TECH,
  'inteligência artificial': TECH,
  // Educação
  educacao: EDUCACAO,
  'educação': EDUCACAO,
  ensino: EDUCACAO,
  concurso: EDUCACAO,
  // Gastronomia
  gastronomia: GASTRO,
  culinaria: GASTRO,
  'culinária': GASTRO,
  receita: GASTRO,
  comida: GASTRO,
  // Espiritualidade
  espiritualidade: ESPIRITUAL,
  espiritual: ESPIRITUAL,
  meditacao: ESPIRITUAL,
  'meditação': ESPIRITUAL,
};

/**
 * Resolve as janelas de pico de um nicho (substring, chave mais longa vence).
 * Espelha resolveNicheProfile — nunca retorna vazio, cai no default.
 */
export function windowsForNiche(niche: string | null | undefined): number[] {
  const n = (niche ?? '').toLowerCase();
  let best: string | null = null;
  for (const key of Object.keys(NICHE_WINDOWS)) {
    if (n.includes(key) && (best === null || key.length > best.length)) {
      best = key;
    }
  }
  return best ? NICHE_WINDOWS[best] : DEFAULT_WINDOWS;
}

/**
 * AUD-F7 — o nicho casa com alguma chave do registro do MOTOR
 * (src/niches/niche-profile.ts, espelhado em NICHE_WINDOWS)?
 *
 * PORQUÊ (decisão de produto): o nicho é campo LIVRE por design. O Settings usa
 * <input> de texto (min 3 / max 200), o onboarding aceita valores como 'pets' /
 * 'viagens' / 'fotografia' / 'outro' que NÃO casam com o registro do motor, e o
 * resolveNicheProfile cai graciosamente no DEFAULT_PROFILE. Validação DURA aqui
 * REJEITARIA nichos legítimos e quebraria o produto. Por isso esta função só
 * INFORMA (usada num WARN não-bloqueante na action), nunca bloqueia o save:
 * quando false, o motor roda no perfil default (janelas/queries genéricas), o
 * que o operador deve poder ver nos logs.
 */
export function isKnownNiche(niche: string | null | undefined): boolean {
  const n = (niche ?? '').toLowerCase();
  return Object.keys(NICHE_WINDOWS).some((key) => n.includes(key));
}

/** Converte hora BRT decimal (19.5) para "HH:MM" ("19:30"). */
export function brtHourToLabel(brtHour: number): string {
  const totalMinutes = Math.round(brtHour * 60);
  const h = Math.floor(totalMinutes / 60) % 24;
  const m = totalMinutes % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/** "Agora" em horas BRT decimais, derivado de um Date UTC (UTC-3 fixo). */
function nowBrtHour(now: Date): number {
  // getTime() é UTC; somamos o offset BRT (-3h) e lemos hora/min em UTC.
  const brt = new Date(now.getTime() - 3 * 60 * 60 * 1000);
  return brt.getUTCHours() + brt.getUTCMinutes() / 60;
}

/**
 * Próxima janela de pico viável a partir de agora, em "HH:MM" BRT.
 * - Pega a 1ª janela >= agora (hoje); se todas já passaram, a 1ª de amanhã.
 * - `count` limita às primeiras N janelas/dia (modo picos usa postsPerDay).
 */
export function nextWindowLabel(
  niche: string | null | undefined,
  count: number,
  now: Date = new Date(),
): { label: string; isTomorrow: boolean } {
  const windows = windowsForNiche(niche)
    .slice(0, Math.max(1, count))
    .slice()
    .sort((a, b) => a - b);
  const current = nowBrtHour(now);
  const upcoming = windows.find((w) => w >= current);
  if (upcoming !== undefined) {
    return { label: brtHourToLabel(upcoming), isTomorrow: false };
  }
  return { label: brtHourToLabel(windows[0]), isTomorrow: true };
}

/**
 * Os horários de pico exibidos no painel (modo picos): as primeiras
 * `count` janelas do nicho, em "HH:MM" BRT, em ordem.
 */
export function peakWindowLabels(
  niche: string | null | undefined,
  count: number,
): string[] {
  return windowsForNiche(niche)
    .slice()
    .sort((a, b) => a - b)
    .slice(0, Math.max(1, count))
    .map(brtHourToLabel);
}
