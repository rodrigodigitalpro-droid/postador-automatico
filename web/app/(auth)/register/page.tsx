'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Eye, EyeOff, Loader2, Globe, MailCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { authClient } from '@/lib/auth-client';
import { socialSignInErrorMessage } from '@/lib/social-sign-in';
import { LEGAL_ROUTES } from '@/lib/legal';
// W-55 — schema em lib/ para o teste travar o aceite obrigatório dos termos.
import { registerSchema, type RegisterValues } from '@/lib/register-schema';

export default function RegisterPage() {
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isGoogleLoading, setIsGoogleLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [emailSent, setEmailSent] = useState(false);
  const [submittedEmail, setSubmittedEmail] = useState('');
  const [resendStatus, setResendStatus] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle');

  const form = useForm<RegisterValues>({
    resolver: zodResolver(registerSchema),
    mode: 'onBlur',
    defaultValues: {
      name: '',
      email: '',
      password: '',
      confirmPassword: '',
      acceptTerms: false,
    },
  });

  const onSubmit = async (values: RegisterValues) => {
    try {
      setIsSubmitting(true);
      setError(null);
      const result = await authClient.signUp.email({
        name: values.name,
        email: values.email,
        password: values.password,
      });
      if (result.error) {
        if (
          result.error.code === 'USER_ALREADY_EXISTS' ||
          result.error.code === 'EMAIL_ALREADY_EXISTS' ||
          result.error.status === 422
        ) {
          setError('Este email já está em uso. Tente fazer login.');
        } else {
          setError('Ocorreu um erro ao criar a conta. Tente novamente.');
        }
      } else {
        setSubmittedEmail(values.email);
        setEmailSent(true);
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleResend = async () => {
    setResendStatus('sending');
    try {
      await authClient.sendVerificationEmail({ email: submittedEmail });
      setResendStatus('sent');
    } catch {
      setResendStatus('error');
    }
  };

  const handleGoogle = async () => {
    try {
      setIsGoogleLoading(true);
      setError(null);
      const result = await authClient.signIn.social({
        provider: 'google',
        callbackURL: '/dashboard',
      });
      // W-68 — o Better Auth devolve { error } em vez de lançar; sem isso o
      // botão ficava carregando para sempre.
      const googleError = socialSignInErrorMessage(result);
      if (googleError) {
        setError(googleError);
        setIsGoogleLoading(false);
      }
    } catch {
      setError('Não foi possível autenticar com o Google. Tente novamente.');
      setIsGoogleLoading(false);
    }
  };

  // Estado "Verifique seu email" — mesmo card, conteúdo substituído
  if (emailSent) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <div className="w-full max-w-sm space-y-6 p-6">
          <div className="space-y-4 text-center">
            <MailCheck className="mx-auto size-12 text-muted-foreground" />
            <h1 className="text-2xl font-bold">Verifique seu email</h1>
            <p className="text-sm text-muted-foreground">
              Enviamos um link de verificação para {submittedEmail}. Clique no
              link para ativar sua conta.
            </p>
            <Button
              variant="link"
              onClick={handleResend}
              disabled={resendStatus === 'sending' || resendStatus === 'sent'}
            >
              {resendStatus === 'sending' ? 'Enviando...' : 'Reenviar email'}
            </Button>
            {resendStatus === 'sent' && (
              <p className="text-sm text-green-600">Email reenviado!</p>
            )}
            {resendStatus === 'error' && (
              <p className="text-sm text-destructive">Falha ao reenviar. Tente novamente.</p>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-background">
      <div className="w-full max-w-sm space-y-6 p-6">
        {/* Header zone */}
        <div className="space-y-2 text-center">
          <h1 className="text-2xl font-bold">Criar Conta</h1>
          <p className="text-sm text-muted-foreground">
            Comece a publicar automaticamente
          </p>
        </div>

        {/* Error alert */}
        {error && (
          <Alert variant="destructive" role="alert">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}

        {/* Form zone */}
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
            {/* Nome completo */}
            <FormField
              control={form.control}
              name="name"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Nome completo</FormLabel>
                  <FormControl>
                    <Input
                      type="text"
                      autoFocus
                      autoComplete="name"
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            {/* Email */}
            <FormField
              control={form.control}
              name="email"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Email</FormLabel>
                  <FormControl>
                    <Input
                      type="email"
                      placeholder="voce@email.com"
                      autoComplete="email"
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            {/* Senha */}
            <FormField
              control={form.control}
              name="password"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Senha</FormLabel>
                  <FormControl>
                    <div className="relative">
                      <Input
                        type={showPassword ? 'text' : 'password'}
                        autoComplete="new-password"
                        {...field}
                      />
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="absolute right-2 top-1/2 -translate-y-1/2 h-7 w-7"
                        onClick={() => setShowPassword((prev) => !prev)}
                        aria-label={
                          showPassword ? 'Ocultar senha' : 'Mostrar senha'
                        }
                      >
                        {showPassword ? (
                          <EyeOff className="h-4 w-4" />
                        ) : (
                          <Eye className="h-4 w-4" />
                        )}
                      </Button>
                    </div>
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            {/* Confirmar senha */}
            <FormField
              control={form.control}
              name="confirmPassword"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Confirmar senha</FormLabel>
                  <FormControl>
                    <div className="relative">
                      <Input
                        type={showConfirm ? 'text' : 'password'}
                        autoComplete="new-password"
                        {...field}
                      />
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="absolute right-2 top-1/2 -translate-y-1/2 h-7 w-7"
                        onClick={() => setShowConfirm((prev) => !prev)}
                        aria-label={
                          showConfirm ? 'Ocultar senha' : 'Mostrar senha'
                        }
                      >
                        {showConfirm ? (
                          <EyeOff className="h-4 w-4" />
                        ) : (
                          <Eye className="h-4 w-4" />
                        )}
                      </Button>
                    </div>
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            {/* W-55 — aceite obrigatório dos Termos e da Política (LGPD/Meta) */}
            <FormField
              control={form.control}
              name="acceptTerms"
              render={({ field }) => (
                <FormItem>
                  <div className="flex items-start gap-2">
                    <FormControl>
                      <input
                        type="checkbox"
                        className="mt-0.5 size-4 shrink-0 accent-primary"
                        checked={field.value}
                        onChange={(e) => field.onChange(e.target.checked)}
                        onBlur={field.onBlur}
                        name={field.name}
                        ref={field.ref}
                      />
                    </FormControl>
                    <FormLabel className="block text-sm font-normal leading-snug text-muted-foreground">
                      Li e aceito os{' '}
                      <Link
                        href={LEGAL_ROUTES.termos}
                        target="_blank"
                        className="text-primary underline-offset-4 hover:underline"
                      >
                        Termos de Uso
                      </Link>{' '}
                      e a{' '}
                      <Link
                        href={LEGAL_ROUTES.privacidade}
                        target="_blank"
                        className="text-primary underline-offset-4 hover:underline"
                      >
                        Política de Privacidade
                      </Link>
                    </FormLabel>
                  </div>
                  <FormMessage />
                </FormItem>
              )}
            />

            {/* Primary CTA */}
            <Button
              type="submit"
              variant="default"
              size="lg"
              className="w-full"
              disabled={isSubmitting}
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Criando conta...
                </>
              ) : (
                'Criar conta'
              )}
            </Button>
          </form>
        </Form>

        {/* Divider "ou" */}
        <div className="relative">
          <div className="absolute inset-0 flex items-center">
            <span className="w-full border-t border-border" />
          </div>
          <div className="relative flex justify-center text-xs uppercase">
            <span className="bg-background px-2 text-muted-foreground">ou</span>
          </div>
        </div>

        {/* Google OAuth button */}
        <Button
          type="button"
          variant="outline"
          size="lg"
          className="w-full"
          onClick={handleGoogle}
          disabled={isGoogleLoading}
        >
          {isGoogleLoading ? (
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          ) : (
            <Globe className="mr-2 h-4 w-4" />
          )}
          Continuar com Google
        </Button>
        {/* W-55 — o cadastro via Google também implica o aceite. */}
        <p className="text-center text-xs text-muted-foreground">
          Ao continuar com Google você aceita os{' '}
          <Link href={LEGAL_ROUTES.termos} className="underline underline-offset-4 hover:text-foreground">
            Termos
          </Link>{' '}
          e a{' '}
          <Link href={LEGAL_ROUTES.privacidade} className="underline underline-offset-4 hover:text-foreground">
            Política de Privacidade
          </Link>
          .
        </p>

        {/* Footer zone */}
        <div className="space-y-2 text-center text-sm">
          <Link
            href="/login"
            className="text-primary underline-offset-4 hover:underline"
          >
            Já tem conta? Entrar
          </Link>
        </div>
      </div>
    </div>
  );
}
