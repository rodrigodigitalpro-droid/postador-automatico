# Guia de Deploy na Vercel — Postador Automático

Este guia descreve, passo a passo, como publicar o app web (`web/`) na Vercel.
Tudo aqui são ações do **usuário** no painel da Vercel e dos serviços externos
(Stripe, Google, Supabase, Resend). O código já está preparado para produção.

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
`GET /api/cron/notifications` **uma vez por dia**, às 09:00 UTC (`0 9 * * *`)
— o plano Hobby (grátis) da Vercel só permite crons diários. Quando a env
`CRON_SECRET` estiver definida, a Vercel injeta automaticamente o header
`Authorization: Bearer ${CRON_SECRET}` na chamada — compatível com a proteção
da rota. Nada mais precisa ser feito para o cron.

---

## b) Variáveis de ambiente (configurar na Vercel)

Em **Project → Settings → Environment Variables**, adicione cada uma abaixo
para o ambiente **Production** (e Preview, se quiser previews funcionais).
Esta lista foi levantada varrendo o código do app (`grep process.env` em
`web/`). Aqui ficam só os **nomes** — os valores vivem no painel da Vercel e
no `web/.env.local` (nunca commitado). Inventário comentado: `web/.env.example`.

**Núcleo (obrigatórias)**

| Variável | Uso |
|---|---|
| `DATABASE_URL` | Postgres do **Supabase** via pooler Supavisor em *transaction mode* (porta 6543). O driver usa `prepare: false` (ver `lib/db.ts`). |
| `BETTER_AUTH_SECRET` | Segredo do Better Auth. Gere com `openssl rand -base64 32`. |
| `BETTER_AUTH_URL` | URL de produção (lida internamente pelo Better Auth). |
| `NEXT_PUBLIC_APP_URL` | URL de produção (links de e-mail, redirects OAuth, SEO). |
| `TOKEN_ENCRYPTION_KEY` | Chave AES-256-GCM dos tokens das contas sociais. **A mesma do motor.** |
| `TRIGGER_SECRET_KEY` | Chave de produção do Trigger.dev (o painel dispara tasks do motor). |
| `RESEND_API_KEY` | Envio de e-mails (verificação, notificações). |
| `CRON_SECRET` | Protege `/api/cron/notifications`. Gere com `openssl rand -base64 32`. |

**Login e conexão de redes sociais**

| Variável | Uso |
|---|---|
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | Login com Google e conexão do YouTube. Sem o par, o login Google some (W-52). |
| `META_APP_ID` / `META_APP_SECRET` | Conexão de contas Instagram (Facebook Login). |
| `INSTAGRAM_REDIRECT_URI` | Opcional — override do redirect; por padrão deriva de `NEXT_PUBLIC_APP_URL`. |
| `THREADS_APP_ID` / `THREADS_APP_SECRET` | Conexão de contas Threads (caso de uso Threads do app Meta). |
| `ZERNIO_PLATFORMS` / `ZERNIO_USER_ID` / `ZERNIO_WEBHOOK_SECRET` | Integração Zernio (plataformas liberadas, dono e assinatura do webhook). |

**Billing (Stripe)**

| Variável | Uso |
|---|---|
| `STRIPE_SECRET_KEY` | Chave secreta (`sk_live_...` em produção). |
| `STRIPE_WEBHOOK_SECRET` | Signing secret do webhook — ver passo **c**. |
| `STRIPE_PRICE_STARTER` / `STRIPE_PRICE_PRO` / `STRIPE_PRICE_AGENCY` | IDs dos prices recorrentes de cada plano. |

**IA, mídia e recursos opcionais**

| Variável | Uso |
|---|---|
| `GEMINI_API_KEY` | Estratégia de marca e geração de legendas no painel. |
| `GEMINI_MODEL` | Opcional — padrão `gemini-2.5-flash`. |
| `CLOUDFLARE_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`, `R2_PUBLIC_DOMAIN` | Cloudflare R2 (upload de vídeo e foto de perfil). As mesmas do motor. |
| `VIDEO_TALKINGHEAD` | Opcional — `off` desliga o formato *talking head*. |
| `VIRAL_RADAR_USER_ID` | Opcional — usuário dono do Radar Viral. |
| `IP_HASH_SALT` | Opcional — salt do hash de IP dos links curtos (`/r/[code]`); sem ele usa `BETTER_AUTH_SECRET`. |
| `ADMIN_EMAILS` | Opcional — allowlist (vírgula) do painel `/admin`. Vazio = ninguém é admin. |
| `NEXT_PUBLIC_SENTRY_DSN` | Opcional — sem ela o Sentry não inicializa. |
| `SENTRY_ORG` / `SENTRY_PROJECT` | Opcional — identificação no build do Sentry (source maps desligados; nenhum token é exigido). |

> Observações:
> - Variáveis com prefixo `NEXT_PUBLIC_` são embutidas no bundle do navegador
>   no momento do build — qualquer alteração exige **novo deploy**.
> - Use as chaves **live** do Stripe em produção (não as de teste `sk_test_`).
> - `VERCEL_PROJECT_PRODUCTION_URL`, `NODE_ENV` e `NEXT_RUNTIME` são
>   definidas pela própria Vercel/Next.js — não configure à mão.
> - Antes de um deploy que muda o schema, aplique as migrations no Supabase
>   (ver `docs/SCHEMA-SYNC.md`).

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
