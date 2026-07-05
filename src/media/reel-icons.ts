/**
 * reel-icons.ts (M-102, reel v2) — ícones Lucide (stroke SVG, ISC license) usados
 * como VISUAL DE CENA quando não há imagem (cota Gemini esgotada) ou a fala é
 * abstrata. Piso CONFIÁVEL: não gasta cota, sempre ilustra o conceito on-brand.
 * Conteúdo = miolo do SVG (viewBox 0 0 24 24); o template desenha com stroke =
 * accent. `iconForText` mapeia palavra-chave da fala → ícone.
 */
export const REEL_ICONS: Record<string, string> = {
  bot: `<path d="M12 8V4H8"/><rect width="16" height="12" x="4" y="8" rx="2"/><path d="M2 14h2"/><path d="M20 14h2"/><path d="M15 13v2"/><path d="M9 13v2"/>`,
  sparkles: `<path d="M11.017 2.814a1 1 0 0 1 1.966 0l1.051 5.558a2 2 0 0 0 1.594 1.594l5.558 1.051a1 1 0 0 1 0 1.966l-5.558 1.051a2 2 0 0 0-1.594 1.594l-1.051 5.558a1 1 0 0 1-1.966 0l-1.051-5.558a2 2 0 0 0-1.594-1.594l-5.558-1.051a1 1 0 0 1 0-1.966l5.558-1.051a2 2 0 0 0 1.594-1.594z"/><path d="M20 2v4"/><path d="M22 4h-4"/><circle cx="4" cy="20" r="2"/>`,
  zap: `<path d="M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z"/>`,
  rocket: `<path d="M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5"/><path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09"/><path d="M9 12a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.4 22.4 0 0 1-4 2z"/><path d="M9 12H4s.55-3.03 2-4c1.62-1.08 5 .05 5 .05"/>`,
  clock: `<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>`,
  dollar: `<line x1="12" x2="12" y1="2" y2="22"/><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/>`,
  trending: `<path d="M16 7h6v6"/><path d="m22 7-8.5 8.5-5-5L2 17"/>`,
  check: `<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>`,
  chat: `<path d="M22 17a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 21.286V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2z"/>`,
  image: `<rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/>`,
  pen: `<path d="M15.707 21.293a1 1 0 0 1-1.414 0l-1.586-1.586a1 1 0 0 1 0-1.414l5.586-5.586a1 1 0 0 1 1.414 0l1.586 1.586a1 1 0 0 1 0 1.414z"/><path d="m18 13-1.375-6.874a1 1 0 0 0-.746-.776L3.235 2.028a1 1 0 0 0-1.207 1.207L5.35 15.879a1 1 0 0 0 .776.746L13 18"/><path d="m2.3 2.3 7.286 7.286"/><circle cx="11" cy="11" r="2"/>`,
  idea: `<path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5"/><path d="M9 18h6"/><path d="M10 22h4"/>`,
  target: `<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/>`,
  wand: `<path d="m21.64 3.64-1.28-1.28a1.21 1.21 0 0 0-1.72 0L2.36 18.64a1.21 1.21 0 0 0 0 1.72l1.28 1.28a1.2 1.2 0 0 0 1.72 0L21.64 5.36a1.2 1.2 0 0 0 0-1.72"/><path d="m14 7 3 3"/><path d="M5 6v4"/><path d="M19 14v4"/><path d="M10 2v2"/><path d="M7 8H3"/><path d="M21 16h-4"/><path d="M11 3H9"/>`,
  brain: `<path d="M12 18V5"/><path d="M15 13a4.17 4.17 0 0 1-3-4 4.17 4.17 0 0 1-3 4"/><path d="M17.598 6.5A3 3 0 1 0 12 5a3 3 0 1 0-5.598 1.5"/><path d="M17.997 5.125a4 4 0 0 1 2.526 5.77"/><path d="M18 18a4 4 0 0 0 2-7.464"/><path d="M19.967 17.483A4 4 0 1 1 12 18a4 4 0 1 1-7.967-.517"/><path d="M6 18a4 4 0 0 1-2-7.464"/><path d="M6.003 5.125a4 4 0 0 0-2.526 5.77"/>`,
  calendar: `<path d="M8 2v4"/><path d="M16 2v4"/><rect width="18" height="18" x="3" y="4" rx="2"/><path d="M3 10h18"/>`,
};

/**
 * Palavra-chave da fala → ícone (piso quando não há imagem/screenshot). PURA.
 * M-106 #4 — `used` (opcional): ícones já usados no MESMO reel são pulados —
 * a regra segue descendo até achar um match inédito (o demo repetiu `sparkles`
 * em 2 de 4 cenas). Regras de CTA vêm PRIMEIRO (comenta→chat, segue/salva→
 * check) pro fim do reel não herdar ícone genérico. Default: primeiro ícone
 * livre de uma rotação on-brand (não trava no sparkles).
 */
export function iconForText(text: string, used?: Set<string>): string {
  const s = (text || "").toLowerCase();
  const free = (name: string) => !used || !used.has(name);
  const rules: Array<[RegExp, string]> = [
    [/coment|responde aqui/, "chat"],
    [/\bsegue\b|\bseguir\b|\bsiga\b|salv|compartilh|inscrev/, "check"],
    [/gr[áa]tis|de gra|free|pagar|dinheiro|custo|barato|R\$|invest/, "dollar"],
    [/tempo|hora|minuto|r[áa]pido|segundos|agiliza|acelera/, "clock"],
    [/ideia|criativ|pens|imagina|insight/, "idea"],
    [/imagem|foto|design|visual|arte|logo|thumb/, "image"],
    [/escrev|texto|copy|legenda|artigo|roteiro|prompt/, "pen"],
    [/v[íi]deo|reel|edi[çc]|corte/, "wand"],
    [/chat|convers|responde|mensagem|pergunta|gpt/, "chat"],
    [/agente|automa|rob[ôo]|bot|sozinho/, "bot"],
    [/cresc|aumenta|vira|alcance|viral|engaj|seguidor|resultado/, "trending"],
    [/ferramenta|app|plataforma|recurso/, "sparkles"],
    [/certo|acerta|funciona|resolv|melhor|domina|verdade/, "check"],
    [/foco|objetivo|meta|alvo|estrat[ée]g/, "target"],
    [/aprend|estud|conhec|entend|c[ée]rebro|intelig/, "brain"],
    [/lan[çc]a|come[çc]a|hoje|novo|potencial|turbina/, "rocket"],
    [/agenda|planej|semana|dia|calend[áa]rio|rotina/, "calendar"],
  ];
  for (const [re, name] of rules) if (re.test(s) && free(name)) return name;
  // default rotativo on-brand: o primeiro livre (sparkles → zap → idea → target).
  for (const name of ["sparkles", "zap", "idea", "target", "rocket"]) {
    if (free(name)) return name;
  }
  return "sparkles";
}
