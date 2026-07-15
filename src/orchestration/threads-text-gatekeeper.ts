// src/orchestration/threads-text-gatekeeper.ts
//
// M-135 — decisão de status do PORTEIRO do texto do Threads. PURA e testável
// (a task enqueue-threads-text é só o wrapper com I/O).
//
// PORQUÊ: no modo auto o texto ia direto pra 'approved' só com o piso
// determinístico anti-slop — NENHUM juiz de IA olhava o post que ia pro ar
// sozinho (o Editor-Chefe Visual pula texto por definição). Mandato do
// fundador: o porteiro deve existir também pros textos do Threads. Princípio
// herdado do M-126: REPROVADO NUNCA PUBLICA SOZINHO — vai pra fila humana com
// as notas do juiz. E juiz INDISPONÍVEL (quota/erro → verdict null) nunca
// trava a produção no piloto automático (fail-open, mesmo contrato do
// visual-qa); no modo gate segue fail-closed (a promessa do produto é "só
// publica com nota").
export interface ThreadsTextGateDecision {
  status: "pending" | "approved";
  /** true = o porteiro SEGUROU um post reprovado que iria pro ar sozinho
   *  (modo auto, nota < teto) — o caller prefixa as notas com "[Editor de
   *  texto]" pra ficar claro no painel POR QUE o post parou na fila. */
  heldByEditor: boolean;
}

export function decideThreadsTextStatus(params: {
  /** autoPublishMode da conta ('auto' | 'gate' | 'manual'/outro). */
  mode: string;
  /** Nota do quality-gate (0-100) ou null = juiz indisponível. */
  verdictScore: number | null;
  /** Teto de aprovação (QUALITY_GATE_THRESHOLD). */
  threshold: number;
  /** Violação DURA do anti-slop no conteúdo FINAL (pós auto-conserto). */
  hardSlop: boolean;
}): ThreadsTextGateDecision {
  const { mode, verdictScore, threshold, hardSlop } = params;

  if (mode === "auto") {
    // Defesa em profundidade: o caller já DESCARTA slop duro em auto (M-93)
    // antes de chegar aqui, mas se chegar, nunca aprova sozinho.
    if (hardSlop) return { status: "pending", heldByEditor: true };
    // Juiz indisponível → fail-open (produção não para por quota do juiz).
    if (verdictScore === null) return { status: "approved", heldByEditor: false };
    if (verdictScore >= threshold) return { status: "approved", heldByEditor: false };
    return { status: "pending", heldByEditor: true };
  }

  if (mode === "gate") {
    // Fail-closed: sem nota (juiz fora) ou nota baixa ou slop → fila humana.
    if (verdictScore !== null && verdictScore >= threshold && !hardSlop) {
      return { status: "approved", heldByEditor: false };
    }
    return { status: "pending", heldByEditor: false };
  }

  // manual (e qualquer valor desconhecido): tudo passa pelo humano.
  return { status: "pending", heldByEditor: false };
}
