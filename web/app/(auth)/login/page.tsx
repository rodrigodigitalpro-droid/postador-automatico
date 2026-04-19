import { ThemeToggle } from '@/components/theme-toggle';

export default function LoginPage() {
  return (
    <div className="flex min-h-screen items-center justify-center">
      <div className="w-full max-w-sm space-y-6 p-6">
        <div className="space-y-2 text-center">
          <h1 className="text-2xl font-bold">Login</h1>
          <p className="text-muted-foreground">
            Acesse o Postador Automático
          </p>
        </div>
        <p className="text-sm text-muted-foreground text-center">
          Formulário de login será implementado na Fase 08 (Autenticação).
        </p>
        <div className="flex justify-center">
          <ThemeToggle />
        </div>
      </div>
    </div>
  );
}
