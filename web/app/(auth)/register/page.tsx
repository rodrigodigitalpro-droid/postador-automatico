import { ThemeToggle } from '@/components/theme-toggle';

export default function RegisterPage() {
  return (
    <div className="flex min-h-screen items-center justify-center">
      <div className="w-full max-w-sm space-y-6 p-6">
        <div className="space-y-2 text-center">
          <h1 className="text-2xl font-bold">Criar Conta</h1>
          <p className="text-muted-foreground">
            Comece a publicar automaticamente
          </p>
        </div>
        <p className="text-sm text-muted-foreground text-center">
          Formulário de cadastro será implementado na Fase 08 (Autenticação).
        </p>
        <div className="flex justify-center">
          <ThemeToggle />
        </div>
      </div>
    </div>
  );
}
