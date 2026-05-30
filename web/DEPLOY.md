# Guia de Deploy na Vercel — Postador Automático

Este guia descreve, passo a passo, como publicar o app web (`web/`) na Vercel.
Tudo aqui são ações do **usuário** no painel da Vercel e dos serviços externos
(Stripe, Google, Neon, Resend). O código já está preparado para produção.

> Suponha que seu domínio de produção seja `https://app.seudominio.com`.
> Substitua por seu domínio real em todos os passos.

---

## a) Criar o projeto na Vercel (Root Directory = `web`)

1. Faça push do repositório para o GitHub/GitLab/Bitbucket.
2. Em <https://vercel.com/new>, clique em **Import** no repositório.
3. **IMPORTANTE — Root Directory:** o app Next.js não está na raiz do repo,
   está na subpasta `web/`. Na tela de importação, em **Root Directory**,
   clique em **Edit** e selecione a pasta **`web`**.
4. Framework Preset: **Next.js** (detectado automaticamente).
5. Build Command / Output: deixe os padrões do Next.js
   (`next build`; a Vercel cuida do resto).
6. **Antes do primeiro deploy**, adicione todas as variáveis de ambiente
   (seção **b**). Sem elas o build/runtime falha.
7. Clique em **Deploy**.

O `vercel.json` (em `web/vercel.json`) já configura o **Vercel Cron** que chama
`GET /api/cron/notifications` de hora em hora (`0 * * * *`). Quando a env
`CRON_SECRET` estiver definida, a Vercel injeta automaticamente o header
`Authorization: Bearer ${CRON_SECRET}` na chamada — compatível com a proteção
da rota. Nada mais precisa ser feito para o cron.

---

## b) Variáveis de ambiente (configurar TODAS na Vercel)

Em **Project → Settings → Environment Variables**, adicione cada uma abaixo
para o ambiente **Production** (e Preview, se quiser previews funcionais).
Esta lista foi levantada varrendo todo o código do app (`grep`):

| Variável | Obrigatória | Valor em produção |
|---|---|---|
| `DATABASE_URL` | Sim | String de conexão Postgres (Neon), com `?sslmode=require`. |
| `BETTER_AUTH_SECRET` | Sim | Segredo aleatório. Gere com `openssl rand -base64 32`. |
| `BETTER_AUTH_URL` | Sim | URL de produção, ex. `https://app.seudominio.com`. |
| `NEXT_PUBLIC_APP_URL` | Sim | URL de produção, ex. `https://app.seudominio.com`. |
| `RESEND_API_KEY` | Sim | Chave da API do Resend (`re_...`) para emails. |
| `GOOGLE_CLIENT_ID` | Sim | Client ID do Google OAuth (`...apps.googleusercontent.com`). |
| `GOOGLE_CLIENT_SECRET` | Sim | Client Secret do Google OAuth (`GOCSPX-...`). |
| `STRIPE_SECRET_KEY` | Sim | Chave secreta do Stripe (`sk_live_...` em produção). |
| `STRIPE_WEBHOOK_SECRET` | Sim | Signing secret do webhook (`whsec_...`) — ver passo **c**. |
| `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` | Sim | Chave publicável do Stripe (`pk_live_...`). |
| `STRIPE_PRICE_STARTER` | Sim | ID do price recorrente do plano Starter (`price_...`). |
| `STRIPE_PRICE_PRO` | Sim | ID do price recorrente do plano Pro (`price_...`). |
| `STRIPE_PRICE_AGENCY` | Sim | ID do price recorrente do plano Agência (`price_...`). |
| `CRON_SECRET` | Sim | Segredo aleatório que protege `/api/cron/notifications`. Gere com `openssl rand -base64 32`. A Vercel injeta o header `Authorization: Bearer ${CRON_SECRET}` no cron. |
| `NEXT_PUBLIC_LANDING_VIDEO_URL` | Não (opcional) | URL de **embed** do vídeo institucional da landing (ex. `https://www.youtube.com/embed/<id>`). Se omitida, a landing mostra um placeholder "Vídeo em breve". |

> Observações:
> - Variáveis com prefixo `NEXT_PUBLIC_` são embutidas no bundle do navegador
>   no momento do build — qualquer alteração exige **novo deploy**.
> - Use as chaves **live** do Stripe em produção (não as de teste `sk_test_`).
> - `META_APP_ID` / `META_APP_SECRET` aparecem no `.env.local.example` mas
>   ainda **não são usadas** pelo código atual; só configure quando a
>   integração com Meta/Instagram for ativada.

---

## c) Configurar o webhook do Stripe

O app expõe o endpoint `POST /api/stripe/webhook`.

1. No **Stripe Dashboard → Developers → Webhooks**, clique em **Add endpoint**.
2. **Endpoint URL:** `https://app.seudominio.com/api/stripe/webhook`
3. Selecione os eventos que o app trata (no mínimo, eventos de assinatura/checkout,
   ex.: `checkout.session.completed`, `customer.subscription.created`,
   `customer.subscription.updated`, `customer.subscription.deleted`,
   `invoice.paid`, `invoice.payment_failed`).
4. Após criar, copie o **Signing secret** (`whsec_...`) e cole na env
   `STRIPE_WEBHOOK_SECRET` na Vercel.
5. Faça um **redeploy** para a env entrar em vigor e teste com o evento de
   simulação do Stripe ("Send test webhook").

---

## d) Atualizar a callback URL do Google OAuth

1. No **Google Cloud Console → APIs & Services → Credentials**, abra o
   **OAuth 2.0 Client ID** usado pelo app.
2. Em **Authorized redirect URIs**, adicione a URL de produção do Better Auth:
   - `https://app.seudominio.com/api/auth/callback/google`
3. Em **Authorized JavaScript origins**, adicione:
   - `https://app.seudominio.com`
4. Mantenha as URLs de `localhost` se ainda for desenvolver localmente.
5. Salve. As credenciais (`GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`) já são
   as mesmas — só os redirect URIs precisam incluir o domínio de produção.

---

## e) Configurar domínio custom

1. Na Vercel: **Project → Settings → Domains → Add**.
2. Informe seu domínio (ex.: `app.seudominio.com`).
3. Configure o DNS conforme instruído pela Vercel:
   - Subdomínio (`app.`): registro **CNAME** apontando para `cname.vercel-dns.com`.
   - Domínio raiz: registro **A** para o IP fornecido pela Vercel.
4. Aguarde a propagação e a emissão automática do certificado SSL.
5. **Depois que o domínio estiver ativo**, garanta que `BETTER_AUTH_URL` e
   `NEXT_PUBLIC_APP_URL` apontem para o domínio final e faça um **redeploy**.
   Atualize também os redirect URIs do Google (passo **d**) e a URL do
   webhook do Stripe (passo **c**) se trocar de domínio.

---

## Checklist final

- [ ] Root Directory = `web` na Vercel.
- [ ] Todas as env vars obrigatórias da tabela (b) configuradas em Production.
- [ ] `BETTER_AUTH_URL` e `NEXT_PUBLIC_APP_URL` = domínio de produção.
- [ ] Webhook do Stripe criado e `STRIPE_WEBHOOK_SECRET` colado na Vercel.
- [ ] Redirect URI do Google OAuth inclui o domínio de produção.
- [ ] Domínio custom apontado e SSL ativo.
- [ ] Deploy verde e cron `/api/cron/notifications` rodando (Logs → Cron).
