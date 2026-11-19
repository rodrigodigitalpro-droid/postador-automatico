// ============================================================
// W-55 — Política de Privacidade (RASCUNHO, pendente de revisão do responsável).
// Conteúdo ancorado no que o código faz; dados da empresa são placeholders
// (lib/legal.ts) — nunca inventar valores aqui.
// ============================================================

import type { Metadata } from 'next';
import Link from 'next/link';
import { LEGAL_OPERATORS, LEGAL_PLACEHOLDERS as P, LEGAL_ROUTES } from '@/lib/legal';

export const metadata: Metadata = {
  title: 'Política de Privacidade',
  description:
    'Como o Postador Automático coleta, usa, protege e exclui dados pessoais, em conformidade com a LGPD.',
  alternates: { canonical: LEGAL_ROUTES.privacidade },
};

export default function PrivacidadePage() {
  return (
    <article>
      <h1>Política de Privacidade</h1>
      <p>
        Esta política explica como o Postador Automático, operado por {P.razaoSocial}, inscrita
        no CNPJ {P.cnpj}, com sede em {P.endereco} (&quot;nós&quot;), trata os dados pessoais de quem
        usa o serviço, conforme a Lei Geral de Proteção de Dados (Lei nº 13.709/2018 — LGPD).
      </p>

      <h2>1. Dados que coletamos</h2>
      <ul>
        <li>
          <strong>Conta:</strong> nome, e-mail e senha (guardada apenas como hash pelo sistema de
          autenticação), ou os dados básicos de perfil do Google quando você entra com Google.
        </li>
        <li>
          <strong>Marca e conteúdo:</strong> o briefing e as respostas que você fornece, a
          estratégia gerada, legendas, imagens, vídeos e o histórico de publicações.
        </li>
        <li>
          <strong>Contas conectadas:</strong> identificadores e tokens de acesso das redes que você
          autorizar (Instagram, Threads, YouTube), além de métricas e comentários públicos das suas
          publicações, usados para relatórios e respostas no tom da marca.
        </li>
        <li>
          <strong>Cobrança:</strong> status da assinatura e identificadores do Stripe. Não
          armazenamos números de cartão.
        </li>
        <li>
          <strong>Cliques em links curtos:</strong> data, origem (referrer), navegador (user agent)
          e um hash irreversível do endereço IP. O IP cru não é armazenado.
        </li>
        <li>
          <strong>Dados técnicos:</strong> registros de erro para diagnóstico e correção.
        </li>
      </ul>

      <h2>2. Para que usamos e bases legais</h2>
      <ul>
        <li>Prestar o serviço contratado: gerar, agendar e publicar conteúdo e medir resultados (execução de contrato).</li>
        <li>Cobrar a assinatura e cumprir obrigações fiscais (execução de contrato e obrigação legal).</li>
        <li>Enviar e-mails transacionais, como verificação de conta, recuperação de senha, avisos e relatórios (execução de contrato).</li>
        <li>Manter a segurança e corrigir falhas (legítimo interesse).</li>
      </ul>
      <p>Não vendemos dados pessoais e não usamos seus dados para publicidade de terceiros.</p>

      <h2>3. Segurança dos tokens das redes sociais</h2>
      <p>
        Os tokens de acesso das contas conectadas são cifrados em repouso com AES-256-GCM antes de
        serem gravados no banco, e nunca são exibidos nem registrados em logs. Você pode
        desconectar uma rede a qualquer momento pelo painel e também revogar o acesso diretamente
        nas configurações da própria rede.
      </p>

      <h2>4. Com quem compartilhamos (operadores)</h2>
      <p>
        Para operar o serviço, usamos fornecedores que tratam dados em nosso nome, apenas para as
        finalidades abaixo. Alguns ficam fora do Brasil, o que caracteriza transferência
        internacional de dados nos termos da LGPD.
      </p>
      <ul>
        {LEGAL_OPERATORS.map((o) => (
          <li key={o.nome}>
            <strong>{o.nome}:</strong> {o.finalidade}.
          </li>
        ))}
      </ul>

      <h2>5. Cookies</h2>
      <p>
        Usamos apenas cookies essenciais: o cookie de sessão do login, necessário para manter você
        autenticado no painel. Não usamos cookies de publicidade nem de rastreamento de terceiros.
      </p>

      <h2>6. Retenção e exclusão</h2>
      <p>
        Mantemos os dados enquanto a conta estiver ativa. Você pode excluir sua conta a qualquer
        momento pelo painel, em Configurações → Zona de perigo: a exclusão remove conexões,
        publicações, estratégia, métricas e a assinatura, e não pode ser desfeita. Podemos manter
        registros mínimos exigidos por lei (por exemplo, fiscais) pelo prazo legal.
      </p>

      <h2>7. Seus direitos</h2>
      <p>
        Pela LGPD você pode pedir confirmação do tratamento, acesso, correção, anonimização,
        portabilidade, eliminação, informação sobre compartilhamento e revogação do consentimento.
        Para exercer esses direitos, fale com o encarregado pelo e-mail {P.emailEncarregado}. Você
        também pode reclamar à Autoridade Nacional de Proteção de Dados (ANPD).
      </p>

      <h2>8. Alterações</h2>
      <p>
        Podemos atualizar esta política. Mudanças relevantes serão avisadas pelo painel ou por
        e-mail. Veja também os <Link href={LEGAL_ROUTES.termos} className="underline">Termos de Uso</Link>.
      </p>
    </article>
  );
}
