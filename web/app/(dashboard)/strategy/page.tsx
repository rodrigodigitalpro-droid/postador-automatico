import { headers } from 'next/headers';
import { auth } from '@/lib/auth';
import { db } from '@/lib/db';
import { brandStrategies } from '@/db/schema';
import { eq } from 'drizzle-orm';
import {
  briefingSchema,
  strategySchema,
  type Briefing,
  type Strategy,
} from '@/lib/strategy-synth';
import { StrategyFlow } from '@/components/strategy-flow';

export default async function StrategyPage() {
  // Layout já valida sessão; relemos para obter o userId.
  const session = (await auth.api.getSession({ headers: await headers() }))!;
  const userId = session.user.id;

  const [row] = await db
    .select()
    .from(brandStrategies)
    .where(eq(brandStrategies.userId, userId))
    .limit(1);

  // Parse defensivo: dados vêm como strings JSON do banco.
  let briefing: Briefing | null = null;
  if (row?.briefing) {
    const parsed = briefingSchema.safeParse(safeJsonParse(row.briefing));
    briefing = parsed.success ? parsed.data : null;
  }

  let strategy: Strategy | null = null;
  if (row?.strategy) {
    const parsed = strategySchema.safeParse(safeJsonParse(row.strategy));
    strategy = parsed.success ? parsed.data : null;
  }

  const status = (row?.status === 'active' ? 'active' : 'draft') as 'draft' | 'active';

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <p className="mb-1 text-[11px] font-semibold uppercase tracking-[0.22em] text-iris">O Cérebro</p>
        <h1 className="font-heading text-2xl font-bold tracking-tight">Estratégia de Marca</h1>
        <p className="text-sm text-muted-foreground">
          Responda ao briefing guiado e a IA sintetiza o cérebro de estratégia da sua marca.
        </p>
      </div>

      <StrategyFlow
        initialBriefing={briefing}
        initialStrategy={strategy}
        status={status}
      />
    </div>
  );
}

function safeJsonParse(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}
