'use client';

import React, { useState } from 'react';
import { Inbox } from 'lucide-react';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { PublicationCard } from '@/components/publication-card';
import { GenerateNowButton } from '@/components/generate-now-button';
import { UploadVideoButton } from '@/components/upload-video-button';
import type { Publication, PublicationStatus } from '@/db/schema';

interface ContentQueueProps {
  publications: Publication[];
  regenerationsUsed: number;
  regenerationLimit: number;
  hasNoSocialAccount: boolean;
  /** v4.2 — plataformas com conexão ativa (alimenta o seletor de aprovação). */
  connectedPlatforms?: string[];
}

// 'regenerating' (W-36) fica na aba Pendentes — é um post em revisão sendo refeito.
const PENDING_STATUSES: PublicationStatus[] = ['draft', 'pending', 'regenerating'];
const APPROVED_STATUSES: PublicationStatus[] = ['approved'];

function EmptyState({ message, submessage }: { message: string; submessage: string }) {
  return (
    <div className="flex flex-col items-center py-16">
      <Inbox className="size-12 text-muted-foreground" />
      <h3 className="text-lg font-bold text-center mt-4">{message}</h3>
      <p className="text-sm text-muted-foreground text-center mt-2 max-w-sm">{submessage}</p>
    </div>
  );
}

export function ContentQueue({
  publications,
  regenerationsUsed,
  regenerationLimit,
  hasNoSocialAccount,
  connectedPlatforms = ['instagram'],
}: ContentQueueProps) {
  const [activeTab, setActiveTab] = useState<'pending' | 'approved' | 'all'>('pending');

  if (hasNoSocialAccount) {
    return (
      <EmptyState
        message="Nenhum conteúdo na fila"
        submessage="Conecte sua conta do Instagram para começar a gerar conteúdo."
      />
    );
  }

  const pendingPubs = publications.filter((p) =>
    PENDING_STATUSES.includes(p.status as PublicationStatus)
  );
  const approvedPubs = publications.filter((p) =>
    APPROVED_STATUSES.includes(p.status as PublicationStatus)
  );

  function renderList(list: Publication[], emptyMsg: string, emptySubmsg: string) {
    if (list.length === 0) {
      return <EmptyState message={emptyMsg} submessage={emptySubmsg} />;
    }
    return (
      <div className="space-y-4">
        {list.map((pub) => (
          <PublicationCard
            key={pub.id}
            publication={pub}
            regenerationsUsed={regenerationsUsed}
            regenerationLimit={regenerationLimit}
            connectedPlatforms={connectedPlatforms}
          />
        ))}
      </div>
    );
  }

  return (
    <Tabs
      defaultValue="pending"
      value={activeTab}
      onValueChange={(v) => setActiveTab(v as typeof activeTab)}
    >
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <TabsList>
          <TabsTrigger value="pending">Pendentes</TabsTrigger>
          <TabsTrigger value="approved">Aprovados</TabsTrigger>
          <TabsTrigger value="all">Todos</TabsTrigger>
        </TabsList>
        {/* W-39/W-41 — gerar 1 post sob demanda OU enviar seu próprio vídeo (rosto) */}
        <div className="flex items-center gap-2">
          <UploadVideoButton />
          <GenerateNowButton />
        </div>
      </div>

      <TabsContent value="pending">
        {renderList(
          pendingPubs,
          'Nenhum conteúdo na fila',
          'O conteúdo gerado automaticamente aparecerá aqui para você revisar antes de publicar.'
        )}
      </TabsContent>

      <TabsContent value="approved">
        {renderList(
          approvedPubs,
          'Nenhum conteúdo aprovado ainda',
          'Aprove publicações da aba Pendentes.'
        )}
      </TabsContent>

      <TabsContent value="all">
        {renderList(
          publications,
          'Nenhum conteúdo na fila',
          'O conteúdo gerado automaticamente aparecerá aqui para você revisar antes de publicar.'
        )}
      </TabsContent>
    </Tabs>
  );
}
