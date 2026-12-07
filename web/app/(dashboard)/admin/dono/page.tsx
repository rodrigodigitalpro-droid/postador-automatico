import { requireAdmin } from '@/lib/admin';
import { lerPainelDono } from '@/lib/painel-dono/consultas';
import { PainelDonoView } from '@/components/painel-dono/painel';

// ============================================================
// P-0010 — /admin/dono: o painel do dono, etapa 1 (SÓ LEITURA).
//
// SEGURANÇA (spec §4):
// 1. requireAdmin() é a PRIMEIRA instrução, antes de qualquer consulta: sem
//    sessão → /login; fora de ADMIN_EMAILS → /dashboard (sem revelar a rota).
// 2. O escopo é a conta LOGADA: o userId vem da sessão devolvida pela trava.
//    A página não lê searchParams: nenhum userId, e-mail ou conta pela URL.
// 3. As leituras rodam numa transação READ ONLY (lib/painel-dono/consultas.ts).
// ============================================================

export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'Painel do dono',
};

export default async function PainelDonoPage() {
  const session = await requireAdmin();
  const painel = await lerPainelDono(session.user.id);
  return <PainelDonoView painel={painel} />;
}
