import Link from 'next/link';
import { CheckCircle2, Plug, Lock } from 'lucide-react';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { DisconnectButton } from '@/components/disconnect-button';
import {
  SUPPORTED_PLATFORMS,
  CONNECT_URL,
  PLATFORM_LABEL,
  PLATFORM_AUTOMATION,
  PLATFORM_UNAVAILABLE_REASON,
  type Platform,
} from '@/lib/platforms';

// ============================================================
// v4.2 — CONEXÕES MULTIPLATAFORMA (/settings)
// Lista as 6 redes com o estado real: conectada (@handle), conectar
// (OAuth pronto), aguardando credencial externa, ou indisponível.
// Server component (recebe as conexões já carregadas pela página).
// ============================================================


interface ConnectionsCardProps {
  /** plataforma → username conectado (apenas conexões ATIVAS). */
  connections: Record<string, string | null>;
  /** M-143 — redes publicadas VIA ZERNIO pra este usuário (ex.: ['tiktok']).
   *  Aparecem como conectadas (a conta vive no Zernio; sem OAuth nosso e sem
   *  botão de desconectar aqui). Ausente → []. */
  zernioPlatforms?: string[];
  /** M-175c — nome da Página do FB vinculada e COM permissão de post
   *  (verificado na Graph API pela página /settings). null = sem permissão
   *  ainda → o card mostra o CTA de reconexão do Instagram. */
  facebookPageName?: string | null;
}

export function ConnectionsCard({
  connections,
  zernioPlatforms = [],
  facebookPageName = null,
}: ConnectionsCardProps) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Redes conectadas</CardTitle>
        <CardDescription>
          Na aprovação de cada post você escolhe em quais destas redes
          publicar — uma, várias ou todas.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="divide-y rounded-md border">
          {SUPPORTED_PLATFORMS.map((p) => {
            // M-175c — a Página do FB é "conectada" quando a Graph confirmou
            // a Página vinculada COM permissão de post (facebookPageName).
            // M-199c — o Story é a MESMA conta do Instagram: se o IG está
            // conectado, o Story está. Não existe (nem deve existir) linha
            // própria em social_accounts pra ele.
            const connected =
              p === 'facebook'
                ? facebookPageName !== null
                : p === 'instagram_story'
                  ? 'instagram' in connections
                  : p in connections;
            const username =
              p === 'facebook'
                ? facebookPageName
                : p === 'instagram_story'
                  ? connections['instagram']
                  : connections[p];
            const automation = PLATFORM_AUTOMATION[p];
            // M-143 — rede via Zernio: conectada de verdade (publica), mas a
            // conta vive no Zernio — sem OAuth nosso e sem desconectar aqui.
            const viaZernio = !connected && zernioPlatforms.includes(p);

            return (
              <li key={p} className="flex items-center gap-3 px-3 py-2.5 text-sm">
                <span className="font-medium w-36 shrink-0">
                  {PLATFORM_LABEL[p]}
                </span>

                {connected ? (
                  <span className="inline-flex items-center gap-1.5 text-green-600 dark:text-green-400">
                    <CheckCircle2 className="size-4" />
                    Conectado{username ? ` · ${username}` : ''}
                  </span>
                ) : viaZernio ? (
                  // M-145 (regra de produto) — a camada de distribuição é
                  // INVISÍVEL pro usuário: mostra "Conectado" igual às redes
                  // OAuth. Nunca expor o nome do provedor na UI.
                  <span className="inline-flex items-center gap-1.5 text-green-600 dark:text-green-400">
                    <CheckCircle2 className="size-4" />
                    Conectado
                  </span>
                ) : automation === 'ready' ? (
                  <Link
                    href={CONNECT_URL[p] ?? '#'}
                    className="inline-flex items-center gap-1.5 font-medium text-primary underline-offset-4 hover:underline"
                  >
                    <Plug className="size-4" />
                    {/* M-175b — a Página deriva da conexão do IG: o CTA diz
                        exatamente o que o clique faz (reautorizar o IG). */}
                    {p === 'facebook'
                      ? 'instagram' in connections
                        ? 'Ativar — reconectar o Instagram (dá a permissão da Página)'
                        : 'Conecte o Instagram (a Página vem junto)'
                      : p === 'instagram_story'
                        ? 'Conecte o Instagram (o Story vem junto)'
                        : 'Conectar'}
                  </Link>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                    <Lock className="size-4" />
                    {PLATFORM_UNAVAILABLE_REASON[p] ?? 'Indisponível'}
                  </span>
                )}

                {connected && (
                  <span className="ml-auto flex items-center gap-3">
                    <Badge variant="secondary" className="text-[10px]">
                      ativa
                    </Badge>
                    {/* M-175c — a Página deriva do IG: não há linha própria
                        pra desconectar (desconectar o IG desativa junto). */}
                    {/* M-199c — o Story usa a conexão do IG: desconectar o
                        Instagram já o desativa junto. */}
                    {p !== 'facebook' && p !== 'instagram_story' && (
                      <DisconnectButton platform={p} />
                    )}
                  </span>
                )}
                {viaZernio && (
                  <span className="ml-auto">
                    <Badge variant="secondary" className="text-[10px]">
                      ativa
                    </Badge>
                  </span>
                )}
              </li>
            );
          })}
        </ul>
        <p className="mt-2 text-xs text-muted-foreground">
          {zernioPlatforms.length > 0
            ? 'LinkedIn em breve. '
            : 'TikTok e LinkedIn dependem de aprovação das respectivas APIs oficiais (em andamento). '}
          O Kwai não oferece API pública de publicação — assim que oferecer,
          entra aqui.
        </p>
        {/* M-114 #comment-to-DM — quem conectou o Instagram antes das novidades
            de social selling precisa reconectar uma vez pra conceder as
            permissões de comentários e mensagens. Nota honesta e acionável. */}
        {'instagram' in connections && (
          <p className="mt-2 text-xs text-muted-foreground">
            Conectou o Instagram antes das novidades de social selling (responder
            comentários e entregar link no direct)? Reconecte a conta uma vez pra
            conceder as novas permissões.
          </p>
        )}
      </CardContent>
    </Card>
  );
}
