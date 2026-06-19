'use client';

import { useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, Save, Upload } from 'lucide-react';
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
import { getAvatarUploadUrl, updateProfile } from '@/app/(dashboard)/perfil/actions';

// ============================================================
// W-42 — formulário de perfil: editar NOME + enviar FOTO.
// Foto: presign de avatar (getAvatarUploadUrl) → PUT direto no R2 →
// updateProfile({name, imageUrl}). E-mail é só-leitura (mostrado pela página).
// ============================================================
const MAX_MB = 5;
const ACCEPT = 'image/jpeg,image/png,image/webp';

interface ProfileFormProps {
  initialName: string;
  initialImage: string | null;
  email: string;
}

export function ProfileForm({ initialName, initialImage, email }: ProfileFormProps) {
  const router = useRouter();
  const [name, setName] = useState(initialName);
  // Avatar exibido: preview local (objectURL) > imagem já salva > monograma.
  const [savedImage, setSavedImage] = useState<string | null>(initialImage);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [isPending, startTransition] = useTransition();
  const inputRef = useRef<HTMLInputElement>(null);

  const monogram = (name.trim()[0] ?? email.trim()[0] ?? '?').toUpperCase();
  const shownAvatar = previewUrl ?? savedImage;

  function handlePick(e: React.ChangeEvent<HTMLInputElement>) {
    const picked = e.target.files?.[0] ?? null;
    if (!picked) return;
    if (!ACCEPT.split(',').includes(picked.type)) {
      toast.error('Formato não suportado. Envie JPG, PNG ou WEBP.');
      return;
    }
    if (picked.size > MAX_MB * 1024 * 1024) {
      toast.error(`Imagem muito grande (máx. ${MAX_MB}MB).`);
      return;
    }
    setFile(picked);
    setPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return URL.createObjectURL(picked);
    });
  }

  function handleSave(e: React.FormEvent) {
    e.preventDefault();
    startTransition(async () => {
      let imageUrl: string | null = null;

      // 1) Se há foto nova: presign → PUT direto no R2 → guarda a URL pública.
      if (file) {
        const presign = await getAvatarUploadUrl(file.type, file.size);
        if (!presign.success) {
          toast.error(presign.error);
          return;
        }
        const put = await fetch(presign.uploadUrl, {
          method: 'PUT',
          body: file,
          headers: { 'Content-Type': file.type },
        });
        if (!put.ok) {
          toast.error('Falha ao enviar a foto. Tente de novo.');
          return;
        }
        imageUrl = presign.publicUrl;
      }

      // 2) Salva nome (+ imageUrl quando houver foto nova).
      const result = await updateProfile({ name, imageUrl });
      if (!result.success) {
        toast.error(result.error);
        return;
      }

      // Promove o preview a "salvo" e limpa o estado de upload.
      if (imageUrl) {
        setSavedImage(imageUrl);
        if (previewUrl) URL.revokeObjectURL(previewUrl);
        setPreviewUrl(null);
        setFile(null);
      }
      toast.success('Perfil atualizado.');
      router.refresh();
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Dados do perfil</CardTitle>
        <CardDescription>
          Seu nome e foto aparecem no painel. O e-mail é fixo (usado para login).
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSave} className="space-y-5 max-w-xl">
          {/* Avatar + upload */}
          <div className="flex items-center gap-4">
            {shownAvatar ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={shownAvatar}
                alt="Sua foto de perfil"
                className="size-16 rounded-full object-cover ring-1 ring-foreground/10"
              />
            ) : (
              <span className="flex size-16 items-center justify-center rounded-full bg-gradient-to-br from-brand to-iris text-xl font-bold text-sidebar-primary-foreground">
                {monogram}
              </span>
            )}
            <div className="space-y-1">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => inputRef.current?.click()}
                disabled={isPending}
              >
                <Upload className="mr-2 size-4" />
                {file ? 'Trocar foto' : 'Enviar foto'}
              </Button>
              <p className="text-xs text-muted-foreground">JPG, PNG ou WEBP · máx. {MAX_MB}MB</p>
            </div>
            <input
              ref={inputRef}
              type="file"
              accept={ACCEPT}
              className="hidden"
              onChange={handlePick}
            />
          </div>

          {/* Nome */}
          <div className="space-y-2">
            <Label htmlFor="name">Nome</Label>
            <Input
              id="name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              minLength={1}
              maxLength={120}
              required
            />
          </div>

          {/* E-mail (só leitura) */}
          <div className="space-y-2">
            <Label htmlFor="email">E-mail</Label>
            <Input id="email" value={email} disabled readOnly />
            <p className="text-xs text-muted-foreground">
              O e-mail não pode ser alterado por aqui.
            </p>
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
                Salvar perfil
              </>
            )}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
