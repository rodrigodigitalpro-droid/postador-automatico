'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Loader2, MailCheck } from 'lucide-react';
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
import { authClient } from '@/lib/auth-client';

// ============================================================
// W-02 — RECUPERAÇÃO DE SENHA (passo 1: pedir o e-mail)
// Resposta NEUTRA sempre ("se existir conta, enviamos o link"):
// não revela se o e-mail está cadastrado (enumeração de usuários).
// ============================================================

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!email.includes('@') || loading) return;
    setLoading(true);
    setError(null);
    try {
      await authClient.requestPasswordReset({
        email,
        redirectTo: '/reset-password',
      });
      setSent(true); // resposta neutra mesmo se o e-mail não existir
    } catch {
      setError('Não foi possível enviar agora. Tente novamente em instantes.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>Esqueceu a senha?</CardTitle>
          <CardDescription>
            Informe o e-mail da sua conta e enviaremos um link para criar uma
            nova senha.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {sent ? (
            <div className="flex flex-col items-center gap-3 py-4 text-center">
              <MailCheck className="size-10 text-green-600" />
              <p className="text-sm text-muted-foreground">
                Se existir uma conta com esse e-mail, o link de redefinição já
                está a caminho. Verifique também a caixa de spam.
              </p>
              <Link
                href="/login"
                className="text-sm font-medium underline underline-offset-4"
              >
                Voltar ao login
              </Link>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="email">E-mail</Label>
                <Input
                  id="email"
                  type="email"
                  autoComplete="email"
                  placeholder="voce@exemplo.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                />
              </div>
              {error && (
                <p className="text-sm text-destructive" role="alert">
                  {error}
                </p>
              )}
              <Button type="submit" className="w-full" disabled={loading}>
                {loading ? (
                  <>
                    <Loader2 className="mr-2 size-4 animate-spin" />
                    Enviando...
                  </>
                ) : (
                  'Enviar link de redefinição'
                )}
              </Button>
              <p className="text-center text-sm text-muted-foreground">
                Lembrou a senha?{' '}
                <Link href="/login" className="underline underline-offset-4">
                  Entrar
                </Link>
              </p>
            </form>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
