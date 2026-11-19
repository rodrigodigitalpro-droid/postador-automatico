// ============================================================
// W-55 — Termos de Uso (RASCUNHO, pendente de revisão do responsável).
// Dados da empresa e foro são placeholders (lib/legal.ts) — nunca inventar.
// ============================================================

import type { Metadata } from 'next';
import Link from 'next/link';
import { LEGAL_PLACEHOLDERS as P, LEGAL_ROUTES } from '@/lib/legal';
import { TRIAL_DURATION_DAYS } from '@/lib/plans';

export const metadata: Metadata = {
  title: 'Termos de Uso',
  description:
    'Regras de uso do Postador Automático: conta, assinatura, conteúdo gerado por IA, contas conectadas e responsabilidades.',
  alternates: { canonical: LEGAL_ROUTES.termos },
};

export default function TermosPage() {
  return (
    <article>
      <h1>Termos de Uso</h1>
      <p>
        Estes termos regem o uso do Postador Automático, serviço operado por {P.razaoSocial},
        inscrita no CNPJ {P.cnpj}, com sede em {P.endereco}. Ao criar uma conta ou continuar com
        Google, você declara que leu e aceita estes termos e a{' '}
        <Link href={LEGAL_ROUTES.privacidade} className="underline">Política de Privacidade</Link>.
      </p>

      <h2>1. O serviço</h2>
      <p>
        O Postador Automático usa inteligência artificial para montar a estratégia de conteúdo da
        sua marca, gerar posts, avaliar a qualidade, publicar nas redes que você conectar, coletar
        métricas, enviar relatórios e sugerir ou publicar respostas a comentários, conforme as
        opções de automação que você escolher no painel.
      </p>

      <h2>2. Conta</h2>
      <ul>
        <li>Você deve fornecer dados verdadeiros e manter a senha em sigilo.</li>
        <li>Você responde pelas ações feitas a partir da sua conta.</li>
        <li>Você pode excluir sua conta a qualquer momento pelo painel.</li>
      </ul>

      <h2>3. Contas conectadas</h2>
      <p>
        Ao conectar Instagram, Threads, YouTube ou outra rede, você nos autoriza a publicar e ler
        métricas e comentários em seu nome, dentro das permissões concedidas. Você deve ter direito
        de administrar essas contas e cumprir as regras de cada plataforma. Mudanças, limites ou
        indisponibilidade das APIs das plataformas podem afetar o serviço sem que isso dependa de
        nós.
      </p>

      <h2>4. Conteúdo gerado por IA</h2>
      <p>
        O conteúdo é gerado automaticamente e pode conter imprecisões. Você é responsável por
        revisar (ou configurar a revisão) e pelo que é publicado nas suas contas, incluindo
        alegações sobre produtos, saúde, finanças e direitos de terceiros. O conteúdo gerado para
        sua marca pode ser usado por você livremente.
      </p>

      <h2>5. Uso proibido</h2>
      <ul>
        <li>Publicar conteúdo ilegal, enganoso, discriminatório ou que viole direitos de terceiros.</li>
        <li>Enviar spam ou burlar regras das plataformas conectadas.</li>
        <li>Tentar acessar dados de outros usuários ou comprometer a segurança do serviço.</li>
      </ul>

      <h2>6. Planos, teste e cobrança</h2>
      <p>
        Novas contas têm {TRIAL_DURATION_DAYS} dias de teste grátis, sem cartão. Depois, o uso
        depende de uma assinatura paga, cobrada de forma recorrente pelo Stripe conforme o plano
        escolhido. Você pode cancelar a qualquer momento pelo portal de cobrança, acessível pelo painel,
        nas condições exibidas no próprio portal. Sem plano ativo, a automação é suspensa.
      </p>

      <h2>7. Limitação de responsabilidade</h2>
      <p>
        O serviço é fornecido como está. Não garantimos resultados específicos de alcance,
        engajamento ou vendas. Na medida permitida pela lei, não respondemos por danos indiretos
        decorrentes de falhas de plataformas de terceiros ou do conteúdo publicado por sua decisão.
      </p>

      <h2>8. Encerramento</h2>
      <p>
        Podemos suspender contas que violem estes termos. Você pode encerrar a qualquer momento
        excluindo a conta pelo painel.
      </p>

      <h2>9. Contato e foro</h2>
      <p>
        Dúvidas: {P.emailEncarregado}. Estes termos seguem a lei brasileira. Fica eleito o foro de{' '}
        {P.foro}, ressalvados os direitos do consumidor de demandar no próprio domicílio.
      </p>
    </article>
  );
}
