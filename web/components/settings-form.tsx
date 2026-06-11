'use client';

import { useState, useTransition } from 'react';
import { Loader2, Save, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import {
  updateAccountSettings,
  deleteMyAccount,
} from '@/app/(dashboard)/settings/actions';

// ============================================================
// W-01 — formulário de configurações da conta (pós-onboarding)
// W-03 — zona de perigo: exclusão de conta e dados (LGPD)
// ============================================================

const TONS = [
  { value: 'formal', label: 'Formal e profissional' },
  { value: 'casual', label: 'Casual e conversacional' },
  { value: 'inspirador', label: 'Motivacional e inspirador' },
  { value: 'humoristico', label: 'Leve e bem-humorado' },
] as const;

const IDIOMAS = [
  { value: 'pt-BR', label: 'Português (Brasil)' },
  { value: 'en-US', label: 'Inglês (EUA)' },
  { value: 'es-ES', label: 'Espanhol' },
] as const;

interface SettingsFormProps {
  socialAccountId: string;
  username: string | null;
  initial: {
    nicho: string;
    tom: string;
    idioma: string;
    frequencia: number;
  };
}

export function SettingsForm({
  socialAccountId,
  username,
  initial,
}: SettingsFormProps) {
  const [nicho, setNicho] = useState(initial.nicho);
  const [tom, setTom] = useState(initial.tom);
  const [idioma, setIdioma] = useState(initial.idioma);
  const [frequencia, setFrequencia] = useState(initial.frequencia);
  const [isPending, startTransition] = useTransition();
  const [isDeleting, startDeleting] = useTransition();

  function handleSave(e: React.FormEvent) {
    e.preventDefault();
    startTransition(async () => {
      const result = await updateAccountSettings({
        socialAccountId,
        nicho,
        tom,
        idioma,
        frequencia,
      });
      if (result.success) {
        toast.success('Configurações salvas — valem a partir da próxima geração.');
      } else {
        toast.error(result.error);
      }
    });
  }

  function handleDelete() {
    startDeleting(async () => {
      const result = await deleteMyAccount();
      // Em sucesso a action redireciona; só chega aqui em erro.
      if (result && !result.success) {
        toast.error(result.error);
      }
    });
  }

  const selectClass =
    'w-full rounded-md border bg-background px-3 py-2 text-sm shadow-xs outline-none focus-visible:ring-2 focus-visible:ring-ring';

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Perfil de conteúdo</CardTitle>
          <CardDescription>
            {username ? `@${username} · ` : ''}Estes parâmetros guiam a geração
            diária. Mudanças valem a partir do próximo post.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSave} className="space-y-4 max-w-xl">
            <div className="space-y-2">
              <Label htmlFor="nicho">Nicho</Label>
              <Input
                id="nicho"
                value={nicho}
                onChange={(e) => setNicho(e.target.value)}
                minLength={3}
                maxLength={200}
                required
              />
              <p className="text-xs text-muted-foreground">
                Quanto mais específico, melhor o conteúdo (ex.: “emagrecimento
                e vida saudável com chás naturais”).
              </p>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="tom">Tom de voz</Label>
                <select
                  id="tom"
                  className={selectClass}
                  value={tom}
                  onChange={(e) => setTom(e.target.value)}
                >
                  {TONS.map((t) => (
                    <option key={t.value} value={t.value}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="idioma">Idioma do conteúdo</Label>
                <select
                  id="idioma"
                  className={selectClass}
                  value={idioma}
                  onChange={(e) => setIdioma(e.target.value)}
                >
                  {IDIOMAS.map((i) => (
                    <option key={i.value} value={i.value}>
                      {i.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="frequencia">Posts por semana</Label>
              <Input
                id="frequencia"
                type="number"
                min={1}
                max={7}
                value={frequencia}
                onChange={(e) => setFrequencia(Number(e.target.value))}
                className="w-24"
              />
            </div>

            <Button type="submit" disabled={isPending}>
              {isPending ? (
                <>
                  <Loader2 className="mr-2 size-4 animate-spin" />
                  Salvando...
                </>
              ) : (
                <>
                  <Save className="mr-2 size-4" />
                  Salvar configurações
                </>
              )}
            </Button>
          </form>
        </CardContent>
      </Card>

      {/* W-03 — zona de perigo (LGPD) */}
      <Card className="border-destructive/40">
        <CardHeader>
          <CardTitle className="text-base text-destructive">
            Zona de perigo
          </CardTitle>
          <CardDescription>
            Excluir sua conta remove permanentemente todos os seus dados:
            conexões, publicações, estratégia, métricas e assinatura. Esta
            ação não pode ser desfeita.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button variant="destructive" disabled={isDeleting}>
                {isDeleting ? (
                  <>
                    <Loader2 className="mr-2 size-4 animate-spin" />
                    Excluindo...
                  </>
                ) : (
                  <>
                    <Trash2 className="mr-2 size-4" />
                    Excluir minha conta e dados
                  </>
                )}
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Excluir conta permanentemente?</AlertDialogTitle>
                <AlertDialogDescription>
                  Todos os seus dados serão apagados e a assinatura cancelada.
                  Posts já publicados no Instagram permanecem na sua conta do
                  Instagram. Não há como desfazer.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Manter minha conta</AlertDialogCancel>
                <AlertDialogAction
                  onClick={handleDelete}
                  className="bg-destructive text-white hover:bg-destructive/90"
                >
                  Excluir tudo
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </CardContent>
      </Card>
    </div>
  );
}
