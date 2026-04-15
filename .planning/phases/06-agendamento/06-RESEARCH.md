# Phase 6: Agendamento - Research

**Pesquisado em:** 2026-04-15
**Domínio:** Trigger.dev Schedules API v3 + Meta Insights API + Gemini 2.0 Flash Lite
**Confiança:** HIGH (stack principal verificada via Context7 + Meta official docs)

---

<phase_requirements>
## Phase Requirements

| ID | Descrição | Suporte da Pesquisa |
|----|-----------|---------------------|
| AGEN-01 | Modo manual — usuário define horários fixos no config, Trigger.dev cria crons correspondentes | `schedules.create()` com `deduplicationKey` cobre isso; `horariosFixos: ["HH:MM"]` já existe no schema |
| AGEN-02 | Modo IA sem dados — Gemini sugere horários ideais com base no nicho e boas práticas | Gemini 2.0 Flash Lite com JSON mode já funciona no projeto; prompt de agendamento é padrão de geração |
| AGEN-03 | Modo IA com dados — Meta Insights API retorna engajamento por hora → Gemini analisa → reconfigura crons | **AVISO CRÍTICO:** Meta Insights API NÃO fornece dados por hora — ver seção "Descoberta Crítica" abaixo |

</phase_requirements>

---

## Summary

A Phase 6 implementa os três modos de agendamento (`manual`, `ia-sem-dados`, `ia-com-dados`) como uma única Trigger.dev task (`setup-schedule`) que cria/atualiza crons no Trigger.dev de forma programática. O ponto de entrada é `schedules.create()` com `deduplicationKey` por cliente — se chamada duas vezes com a mesma chave, atualiza o schedule existente em vez de criar duplicata. O limite do free tier é 10 schedules por projeto (confirmado via Context7 + docs oficiais).

**Descoberta Crítica (AGEN-03):** A Meta Insights API **não disponibiliza dados por hora**. O período mínimo disponível é `day` (24 horas). Não existe endpoint `by_hour` ou `hour` period. A métrica `online_followers` existe, mas retorna totais diários — não breakdown por hora do dia. Isso significa que AGEN-03 conforme especificado (engajamento por hora) **não pode ser implementado via Meta Insights API**. Alternativas documentadas na seção "Pitfalls Críticos".

**Recomendação principal:** Implementar as 3 tasks em sequência — `setup-schedule` (cria crons), `pipeline-scheduler` (task scheduled que aciona pipeline-run), e para AGEN-03 usar métricas diárias agregadas como proxy ou declarar o modo como "best-effort com dados diários" + justificativa do Gemini.

---

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Criação/atualização de crons | Trigger.dev SDK (`schedules.create`) | — | Crons são primitivos do Trigger.dev cloud |
| Disparo automático do pipeline | Trigger.dev scheduled task | — | `schedules.task` recebe payload com `externalId` = clientId |
| Sugestão de horários por IA | Gemini API (via task) | — | Mesmo padrão de `generate-content.ts` já estabelecido |
| Dados de engajamento Meta | Meta Graph API (/{ig-user-id}/insights) | Gemini (análise) | API fornece apenas dados diários; Gemini interpreta |
| Orquestração do pipeline | `pipeline-run` task (Phase 5) | — | Já implementada; scheduled task apenas aciona via `triggerAndWait` |
| Config do cliente | JSON + env vars (pattern existente) | ClientConfigSchema (Zod) | Sem banco de dados no MVP |

---

## Standard Stack

### Core
| Biblioteca | Versão | Propósito | Por que usar |
|-----------|--------|-----------|-------------|
| `@trigger.dev/sdk` | 4.4.3 | Schedules API — `schedules.create`, `schedules.task`, `schedules.update`, `schedules.del` | Já no projeto; única API para criar crons programáticos no Trigger.dev |
| `@google/generative-ai` | 0.24.1 | Gemini 2.0 Flash Lite — sugestão de horários por nicho | Já no projeto em `gemini-client.ts`; JSON mode validado |
| `zod` | 4.3.6 | Validação do payload da setup-schedule task | Já no projeto; pattern estabelecido |

### Supporting
| Biblioteca | Versão | Propósito | Quando usar |
|-----------|--------|-----------|-------------|
| `node-fetch` / `fetch` nativo | Node 24 built-in | Chamadas à Meta Graph API para insights | Padrão do projeto (Phase 4 usou fetch direto sem SDK) |

### Alternativas Consideradas
| Em vez de | Poderia usar | Tradeoff |
|-----------|-------------|----------|
| `schedules.create()` programático | `cron` declarativo em `trigger.config.ts` | Declarativo é estático (deploy-time) — não suporta configuração por cliente em runtime |
| Gemini para sugestão | GPT-4o / regras hard-coded | Sem Anthropic key; Gemini já validado; regras hard-coded não personalizadas por nicho |

**Instalação:** Nenhum pacote novo necessário — stack completa já instalada.

---

## Architecture Patterns

### System Architecture Diagram

```
                    TRIGGER EXTERNO
                    (deploy / manual call)
                           │
                           ▼
                   ┌──────────────────┐
                   │  setup-schedule  │  ← task Trigger.dev (non-scheduled)
                   │  task            │    payload: { clientConfig }
                   └────────┬─────────┘
                            │
              ┌─────────────┼─────────────┐
              │             │             │
         modoAgendamento   =            =
           "manual"    "ia-sem-dados"  "ia-com-dados"
              │             │             │
              ▼             ▼             ▼
         lê horariosFixos  chama         chama Meta
         do config         Gemini API    Insights API
                           (prompt       (dados diários)
                           por nicho)         │
                                │             ▼
                                │         chama Gemini API
                                │         (analisa dados)
                                │             │
                                └──────┬──────┘
                                       ▼
                              horários sugeridos
                              (array de cron strings)
                                       │
                                       ▼
                          ┌────────────────────────┐
                          │  schedules.create() ×N │
                          │  task: "pipeline-scheduler"
                          │  cron: "0 HH * * *"    │
                          │  externalId: clientId  │
                          │  deduplicationKey:     │
                          │    `${clientId}-${i}`  │
                          └────────────────────────┘
                                       │
                             (disparado nos horários)
                                       │
                                       ▼
                          ┌────────────────────────┐
                          │  pipeline-scheduler    │  ← schedules.task
                          │  (scheduled task)      │    payload.externalId = clientId
                          │                        │    lê clientConfig do env
                          └────────────┬───────────┘
                                       │
                                       ▼
                          pipelineRunTask.triggerAndWait(
                            { clientConfig }
                          )
```

### Estrutura de Arquivos Recomendada
```
trigger/
├── pipeline-scheduler.ts     # schedules.task — dispara pipeline-run nos horários
├── setup-schedule.ts         # task — cria/atualiza crons (entry point de AGEN-01/02/03)
src/
├── scheduling/
│   ├── build-schedule-prompt.ts  # prompt Gemini para sugestão de horários
│   ├── hours-to-crons.ts         # converte HH:MM[] para cron strings
│   ├── meta-insights.ts          # busca dados diários via Meta Graph API
│   └── __tests__/
│       ├── setup-schedule.test.ts
│       ├── hours-to-crons.test.ts
│       └── meta-insights.test.ts
```

### Pattern 1: Scheduled Task com externalId como clientId

**O que é:** `schedules.task` não recebe payload customizado — recebe apenas `{ timestamp, externalId, scheduleId, ... }`. O `externalId` é o mecanismo para passar `clientId` ao task scheduled.

**Quando usar:** Sempre que uma scheduled task precisar saber qual cliente disparou.

```typescript
// Source: Context7 /triggerdotdev/trigger.dev
import { schedules } from "@trigger.dev/sdk";
import { pipelineRunTask } from "./pipeline-run.js";

export const pipelineSchedulerTask = schedules.task({
  id: "pipeline-scheduler",
  run: async (payload) => {
    // externalId = clientId definido no schedules.create()
    const clientId = payload.externalId;
    if (!clientId) {
      throw new Error("externalId (clientId) ausente no schedule payload");
    }

    // Carregar config do cliente via env var (pattern do projeto)
    const configEnvVar = `CLIENT_CONFIG_${clientId.toUpperCase()}`;
    const rawConfig = process.env[configEnvVar];
    if (!rawConfig) {
      throw new Error(`Config não encontrada: ${configEnvVar}`);
    }

    const clientConfig = JSON.parse(rawConfig);

    // Aciona o pipeline completo (Phase 5)
    const result = await pipelineRunTask.triggerAndWait({ clientConfig });
    if (!result.ok) {
      throw new Error(`pipeline-run falhou: ${result.error}`);
    }

    return result.output;
  },
});
```

### Pattern 2: Criação Programática de Schedules com deduplicationKey

**O que é:** `schedules.create()` com `deduplicationKey` idempotente — segunda chamada com a mesma chave atualiza o schedule existente. Crítico para evitar duplicatas dentro do limite de 10 schedules.

**Quando usar:** Em `setup-schedule` para cada horário de cada cliente.

```typescript
// Source: Context7 /triggerdotdev/trigger.dev (docs/tasks/scheduled.mdx)
import { schedules } from "@trigger.dev/sdk";
import { pipelineSchedulerTask } from "./pipeline-scheduler.js";

// Para cada horário HH:MM do cliente, criar/atualizar um schedule
async function createClientSchedules(
  clientId: string,
  cronExpressions: string[],
  timezone: string = "UTC"
) {
  const created = [];
  for (let i = 0; i < cronExpressions.length; i++) {
    const schedule = await schedules.create({
      task: pipelineSchedulerTask.id,
      cron: cronExpressions[i],
      timezone,
      externalId: clientId,
      // deduplicationKey idempotente: atualiza se já existe
      deduplicationKey: `${clientId}-schedule-${i}`,
    });
    created.push(schedule);
  }
  return created;
}
```

### Pattern 3: Conversão de HH:MM para Cron Expression

**O que é:** Helper puro que converte o array `horariosFixos` do ClientConfig em cron strings.

```typescript
// Source: [VERIFIED: formato cron padrão, conversão trivial]
export function hoursToCrons(horarios: string[]): string[] {
  return horarios.map((horario) => {
    const [hh, mm] = horario.split(":").map(Number);
    return `${mm} ${hh} * * *`; // "0 8 * * *" = às 08:00 todo dia
  });
}

// Exemplo: ["08:00", "18:30"] → ["0 8 * * *", "30 18 * * *"]
```

### Pattern 4: Prompt Gemini para Sugestão de Horários (ia-sem-dados)

**O que é:** JSON mode do Gemini (mesmo padrão de `gemini-client.ts`) para sugestão de horários por nicho.

```typescript
// Source: [VERIFIED: padrão já usado em src/generation/gemini-client.ts]
const SCHEDULE_JSON_SCHEMA = `{
  "suggested_times": ["HH:MM", "HH:MM"],  // 1-3 horários no formato 24h
  "justification": "string",              // razão baseada no nicho
  "timezone_recommendation": "string"      // ex: "America/Sao_Paulo"
}`;

const prompt = `
Você é um especialista em marketing digital de Instagram.
Cliente: nicho="${nicho}", idioma="${idioma}", frequência=${frequencia} posts/semana.

Sugira os ${frequencia > 3 ? 2 : 1} melhores horários por dia para publicar conteúdo de Instagram
para este nicho, baseado em boas práticas de engajamento.

Responda SOMENTE com JSON válido neste formato:
${SCHEDULE_JSON_SCHEMA}
`;
```

### Pattern 5: Dados Diários da Meta Insights API (ia-com-dados)

**O que é:** Busca métricas diárias de reach/total_interactions para os últimos 30 dias. Sem dados por hora disponíveis.

```typescript
// Source: [CITED: developers.facebook.com/docs/instagram-platform/api-reference/instagram-user/insights/]
async function fetchDailyInsights(
  pageId: string,
  accessToken: string
): Promise<{ date: string; reach: number; interactions: number }[]> {
  const since = Math.floor((Date.now() - 30 * 24 * 60 * 60 * 1000) / 1000);
  const until = Math.floor(Date.now() / 1000);

  const url = `https://graph.facebook.com/v22.0/${pageId}/insights`
    + `?metric=reach,total_interactions`
    + `&period=day`
    + `&since=${since}&until=${until}`
    + `&access_token=${accessToken}`;

  const res = await fetch(url);
  if (!res.ok) throw new Error(`Meta Insights API error: ${res.status}`);
  const data = await res.json();
  // data.data = array de { name, period, values: [{ value, end_time }], ... }
  return parseInsightsResponse(data);
}
```

### Anti-Patterns a Evitar

- **schedules.task com cron declarativo para multi-cliente:** `cron` declarativo é estático — não suporta horários por cliente. Usar `schedules.create()` programático.
- **Criar schedules sem deduplicationKey:** Resulta em schedules duplicados e esgota rapidamente o limite de 10 do free tier.
- **Buscar `online_followers` com período `hour`:** Não existe. A API só suporta `day` e `lifetime`. Qualquer tentativa retorna erro.
- **Logar `accessToken` do Instagram:** Manter o padrão `accessTokenEnvVar` — nunca logar o token diretamente.
- **Criar um schedule por post (1/semana = 1 schedule):** Um schedule diário com `frequencia` posts dispara o pipeline que decide internamente quantos posts fazer OU criar N schedules (1 por horário). Arquitetura recomendada: 1 schedule por horário por cliente.

---

## Don't Hand-Roll

| Problema | Não Construir | Usar em vez disso | Por que |
|---------|--------------|-------------------|---------|
| Criação/atualização de crons | Sistema de cron próprio | `schedules.create()` do Trigger.dev SDK | Idempotência via `deduplicationKey` built-in; respeita limite de 10 |
| Deduplicação de schedules | Verificar se existe antes de criar | `deduplicationKey` — segunda chamada atualiza automaticamente | Race conditions, complexidade desnecessária |
| Validação de cron strings | Parser próprio | Formato testado manualmente + validação simples `HH:MM` (já no schema) | Cron é simples para `minuteagem por hora` — só `MM HH * * *` |
| Parsing de resposta do Gemini | Parser customizado | JSON mode (`responseMimeType: "application/json"`) + Zod | Padrão já estabelecido em `gemini-client.ts` |
| Chamadas HTTP à Meta API | SDK de terceiro (abandonado) | `fetch` nativo (Node 24) | Padrão da Phase 4 — wrapper npm da Meta abandonado há 2 anos |

---

## Descoberta Crítica: AGEN-03 e a Ausência de Dados Horários

### O que a especificação pede

> "sistema busca dados de engajamento por hora via Meta Insights API"

### O que a Meta Insights API realmente fornece

**Confirmado via 3 fontes independentes:**
1. Documentação oficial Meta `/insights/` — período mínimo: `day` [CITED: developers.facebook.com/docs/instagram-platform/api-reference/instagram-user/insights/]
2. Documentação oficial Meta `/media/insights/` — sem `by_hour` period [CITED: developers.facebook.com/docs/instagram-platform/reference/instagram-media/insights/]
3. Documentação oficial Meta Insights overview — "day" e "lifetime" são os únicos periods documentados [CITED: developers.facebook.com/docs/instagram-platform/insights/]

**Conclusão:** A Meta Insights API **não fornece dados por hora do dia**. Não existe `period=hour` ou `period=by_hour`. A métrica `online_followers` existe, mas retorna totais diários, não breakdown por hora.

### Opções para implementar AGEN-03 de forma honesta

**Opção A (Recomendada):** Usar dados diários dos últimos 30 dias + Gemini analisa padrão de dias e sugere horários baseado em boas práticas do nicho. O modo `ia-com-dados` torna-se: "IA com dados de engajamento diário" em vez de "por hora". Gemini combina os dados reais (quais dias têm mais reach) com conhecimento de melhores práticas de horário por nicho.

**Opção B:** Declarar o modo `ia-com-dados` como "IA com dados do Instagram + boas práticas" e documentar a limitação na justificativa retornada pelo Gemini.

**Opção C (não recomendada):** Usar uma API de terceiros (ex: Sprout Social, Buffer Analytics) para dados horários — fora do escopo "custo zero" do MVP.

**Recomendação para o planner:** Implementar Opção A — o critério de sucesso de AGEN-03 (`busca dados de engajamento por hora via Meta Insights API`) precisará ser ajustado para "dados diários" em vez de "por hora". O valor do modo ainda é real: usa dados reais de performance do cliente, não apenas boas práticas genéricas.

---

## Limite do Free Tier: Estratégia de 10 Schedules

### Regra confirmada
Free tier Trigger.dev: **10 schedules por projeto** [VERIFIED: Context7 /triggerdotdev/trigger.dev docs/limits.mdx]

### Estratégia de alocação para MVP

Com 1 cliente inicial e frequência até 7 posts/semana:

| Cenário | Schedules usados | Status |
|---------|-----------------|--------|
| 1 cliente, 1 post/dia = 1 schedule | 1 | OK |
| 1 cliente, 7 posts/semana = 1 schedule diário | 1 | OK |
| 1 cliente, 2 horários/dia = 2 schedules | 2 | OK |
| 3 clientes, 2 horários cada = 6 schedules | 6 | OK |
| 5 clientes, 2 horários cada = 10 schedules | 10 | Limite atingido |

**Padrão recomendado:** 1 pipeline-scheduler task (única), múltiplos schedules apontando para ela — cada um com `externalId = clientId`. Isso mantém 1 task definition, N schedules.

**Convenção de deduplicationKey:**
```
`${clientId}-schedule-0`  // primeiro horário
`${clientId}-schedule-1`  // segundo horário
```

**Limpeza:** Antes de reconfigurar schedules de um cliente, deletar os antigos via `schedules.list()` + filtrar por `externalId` + `schedules.del(id)`.

---

## Common Pitfalls

### Pitfall 1: deduplicationKey é por projeto, não por ambiente
**O que acontece:** Um schedule criado em PRODUCTION e outro em DEVELOPMENT com a mesma `deduplicationKey` contam separadamente — são ambientes diferentes do mesmo projeto.
**Por que acontece:** A deduplicação é por projeto+ambiente.
**Como evitar:** Ao testar localmente (`dev`), usar deduplicationKey com sufixo de ambiente ou aceitar que schedules de dev não colidem com prod.
**Sinais de alerta:** Ver schedules duplicados no dashboard quando esperava atualização.

### Pitfall 2: `schedules.task` payload não aceita dados customizados
**O que acontece:** Tentar passar `clientConfig` diretamente no payload da scheduled task falha — a API só aceita `{ timestamp, externalId, scheduleId, ... }`.
**Por que acontece:** Scheduled tasks são disparadas pelo runtime, não por `trigger()` — não têm payload arbitrário.
**Como evitar:** Usar `externalId = clientId` e carregar o config via env var dentro do `run`.
**Sinais de alerta:** TypeScript error ao tentar adicionar campos customizados ao payload.

### Pitfall 3: Meta Insights exige `instagram_manage_insights` aprovado
**O que acontece:** Chamadas a `/insights` retornam `OAuthException` (permissão negada) se a app não tem a permissão aprovada.
**Por que acontece:** `instagram_manage_insights` requer aprovação de negócios da Meta.
**Como evitar:** Verificar o STATUS.md — a permissão para `instagram_business_content_publish` já está identificada como risco. `instagram_manage_insights` é uma permissão adicional necessária para AGEN-03.
**Sinais de alerta:** `{"error":{"code":200,"message":"(#200) Requires extended permission: instagram_manage_insights"}}`.

### Pitfall 4: Schedule criado mas pipeline-scheduler task não deployada
**O que acontece:** Schedule criado com sucesso mas não dispara (ou falha silenciosamente) porque a task `pipeline-scheduler` não existe no deploy.
**Por que acontece:** `schedules.create({ task: "pipeline-scheduler" })` referencia o ID da task — se a task não está deployada, o schedule existe mas falha ao disparar.
**Como evitar:** Deploy antes de criar schedules. Verificar no dashboard que a task existe.
**Sinais de alerta:** Schedule aparece no dashboard com status "task not found" ou similar.

### Pitfall 5: Tentar buscar dados por hora da Meta API
**O que acontece:** Requisição com `period=hour` retorna erro — período não existe.
**Por que acontece:** Meta Insights API só suporta `period=day` e `period=lifetime`.
**Como evitar:** Ver seção "Descoberta Crítica" — usar dados diários como proxy.
**Sinais de alerta:** `{"error":{"message":"Invalid parameter","type":"OAuthException","code":100}}`

---

## Code Examples

### setup-schedule task (estrutura completa)

```typescript
// trigger/setup-schedule.ts
// Source: padrão estabelecido no projeto (Phase 2, 5) + Context7 /triggerdotdev/trigger.dev
import { task, AbortTaskRunError, schedules } from "@trigger.dev/sdk";
import { ClientConfigSchema } from "../src/schemas/client-config.js";
import { hoursToCrons } from "../src/scheduling/hours-to-crons.js";
import { suggestSchedule } from "../src/scheduling/build-schedule-prompt.js";
import { fetchDailyInsights } from "../src/scheduling/meta-insights.js";
import { pipelineSchedulerTask } from "./pipeline-scheduler.js";

export const setupScheduleTask = task({
  id: "setup-schedule",
  retry: { maxAttempts: 2 },
  run: async (payload: { clientConfig: unknown }) => {
    const configResult = ClientConfigSchema.safeParse(payload.clientConfig);
    if (!configResult.success) {
      throw new AbortTaskRunError(`Invalid clientConfig: ${configResult.error.message}`);
    }
    const config = configResult.data;

    let cronExpressions: string[];

    switch (config.modoAgendamento) {
      case "manual": {
        if (!config.horariosFixos?.length) {
          throw new AbortTaskRunError("modoAgendamento=manual requer horariosFixos");
        }
        cronExpressions = hoursToCrons(config.horariosFixos);
        break;
      }
      case "ia-sem-dados": {
        const suggestion = await suggestSchedule(config);
        cronExpressions = hoursToCrons(suggestion.suggested_times);
        break;
      }
      case "ia-com-dados": {
        const token = process.env[config.instagram.accessTokenEnvVar];
        if (!token) throw new AbortTaskRunError(`Token env var not found: ${config.instagram.accessTokenEnvVar}`);
        const insights = await fetchDailyInsights(config.instagram.pageId, token);
        const suggestion = await suggestSchedule(config, insights);
        cronExpressions = hoursToCrons(suggestion.suggested_times);
        break;
      }
    }

    // Criar/atualizar schedules (idempotente via deduplicationKey)
    const created = [];
    for (let i = 0; i < cronExpressions.length; i++) {
      const schedule = await schedules.create({
        task: pipelineSchedulerTask.id,
        cron: cronExpressions[i],
        timezone: "America/Sao_Paulo", // TODO: tornar configurável por cliente
        externalId: config.clientId,
        deduplicationKey: `${config.clientId}-schedule-${i}`,
      });
      created.push(schedule);
    }

    return { clientId: config.clientId, schedulesCreated: created.length, crons: cronExpressions };
  },
});
```

### pipeline-scheduler task (scheduled — dispara pipeline)

```typescript
// trigger/pipeline-scheduler.ts
// Source: Context7 /triggerdotdev/trigger.dev (docs/tasks/scheduled.mdx)
import { schedules, logger } from "@trigger.dev/sdk";
import { pipelineRunTask } from "./pipeline-run.js";
import { ClientConfigSchema } from "../src/schemas/client-config.js";

export const pipelineSchedulerTask = schedules.task({
  id: "pipeline-scheduler",
  run: async (payload) => {
    const clientId = payload.externalId;
    if (!clientId) throw new Error("externalId (clientId) não definido no schedule");

    const configEnvVar = `CLIENT_CONFIG_${clientId.toUpperCase().replace(/-/g, "_")}`;
    const rawConfig = process.env[configEnvVar];
    if (!rawConfig) throw new Error(`Config não encontrada: ${configEnvVar}`);

    let clientConfig: unknown;
    try {
      clientConfig = JSON.parse(rawConfig);
    } catch {
      throw new Error(`ClientConfig inválido em ${configEnvVar}: JSON parse failed`);
    }

    logger.info("pipeline-scheduler: disparando pipeline", { clientId });

    const result = await pipelineRunTask.triggerAndWait({ clientConfig });
    if (!result.ok) throw new Error(`pipeline-run falhou: ${result.error}`);

    logger.info("pipeline-scheduler: pipeline concluído", { clientId, format: result.output.format });
    return result.output;
  },
});
```

---

## State of the Art

| Abordagem Antiga | Abordagem Atual | Quando Mudou | Impacto |
|-----------------|----------------|-------------|---------|
| Crons declarativos em `trigger.config.ts` | `schedules.create()` programático por cliente | Trigger.dev v3 | Permite multi-tenant; horários por cliente sem redeploy |
| `deduplicationKey` ausente → duplicatas | `deduplicationKey` obrigatório por boas práticas | Documentado desde v3 | Protege o limite de 10 schedules |

**Descontinuado/obsoleto:**
- `cron` estático em `schedules.task` para casos multi-cliente — não permite configuração por cliente sem redeploy.

---

## Assumptions Log

| # | Afirmação | Seção | Risco se Errado |
|---|-----------|-------|-----------------|
| A1 | `CLIENT_CONFIG_${clientId}` como nome da env var para o config do cliente | Pattern 1, Code Examples | Se o projeto adotar naming diferente, todos os lookups falham |
| A2 | Timezone `"America/Sao_Paulo"` como padrão para o MVP com 1 cliente | Code Examples | Se o cliente estiver em outro fuso, posts saem no horário errado |
| A3 | Um schedule por horário por cliente (não um schedule por post) | Estratégia de 10 schedules | Se frequência > limite disponível de schedules, precisaria de outra abordagem |
| A4 | Dados diários da Meta Insights são suficientes para AGEN-03 (em vez de dados por hora) | Descoberta Crítica | Se o sucesso de AGEN-03 for avaliado estritamente com "por hora", não passa no critério original |

---

## Open Questions

1. **AGEN-03: Ajuste do critério de sucesso**
   - O que sabemos: Meta Insights API não fornece dados por hora — apenas diários.
   - O que está em aberto: O critério de sucesso deve ser atualizado para "dados diários" ou descartamos o modo `ia-com-dados` no MVP?
   - Recomendação: Implementar com dados diários e documentar a limitação. O valor diferencial ainda existe (usa dados reais do cliente).

2. **Permissão `instagram_manage_insights` para AGEN-03**
   - O que sabemos: Requer aprovação da Meta, separada de `instagram_business_content_publish`.
   - O que está em aberto: Essa permissão já foi solicitada? Se não, AGEN-03 bloqueará em produção.
   - Recomendação: Verificar status de aprovação antes de implementar. Se não aprovada, AGEN-03 deve ter fallback gracioso para `ia-sem-dados`.

3. **Onde armazenar `clientConfig` para o pipeline-scheduler**
   - O que sabemos: Sem banco de dados no MVP — configs via JSON + env vars.
   - O que está em aberto: O planner precisa definir como o `clientConfig` do cliente chega ao `pipeline-scheduler` (env var com JSON serializado?).
   - Recomendação: `CLIENT_CONFIG_${clientId.toUpperCase()}` como env var no Trigger.dev, contendo JSON do ClientConfig.

---

## Environment Availability

| Dependência | Requerida por | Disponível | Versão | Fallback |
|-------------|--------------|-----------|--------|---------|
| `@trigger.dev/sdk` | schedules.create, schedules.task | ✓ | 4.4.3 | — |
| `@google/generative-ai` | Sugestão de horários (AGEN-02, AGEN-03) | ✓ | 0.24.1 | — |
| Meta Graph API (prod) | AGEN-03 — busca de insights | ✓ (requer permissão) | v22.0 | Fallback para ia-sem-dados |
| `instagram_manage_insights` permission | AGEN-03 — acesso a insights | ? (não verificado) | — | Fallback para ia-sem-dados |
| Node.js | Runtime | ✓ | v24.14.0 | — |
| Vitest | Testes | ✓ | 3.2.4 | — |

**Dependências ausentes sem fallback:** Nenhuma para AGEN-01 e AGEN-02.

**Dependências ausentes com fallback:** `instagram_manage_insights` — se não aprovada, AGEN-03 faz fallback para `ia-sem-dados`.

---

## Validation Architecture

### Test Framework
| Propriedade | Valor |
|-------------|-------|
| Framework | Vitest 3.2.4 |
| Config file | `vitest.config.ts` (inclui `src/**/*.test.ts`) |
| Quick run | `npx vitest run src/scheduling/` |
| Full suite | `npx vitest run` |

### Phase Requirements → Test Map

| Req ID | Comportamento | Tipo de Teste | Comando Automatizado | Arquivo Existe? |
|--------|--------------|---------------|---------------------|----------------|
| AGEN-01 | modo `manual` com `horariosFixos: ["08:00"]` → cria cron `"0 8 * * *"` | unit | `npx vitest run src/scheduling/__tests__/hours-to-crons.test.ts` | ❌ Wave 0 |
| AGEN-01 | setup-schedule com modo `manual` chama `schedules.create` com cron correto | unit (mock schedules.create) | `npx vitest run src/scheduling/__tests__/setup-schedule.test.ts` | ❌ Wave 0 |
| AGEN-02 | Gemini retorna JSON com `suggested_times` e `justification` | unit (mock Gemini) | `npx vitest run src/scheduling/__tests__/build-schedule-prompt.test.ts` | ❌ Wave 0 |
| AGEN-03 | fetchDailyInsights retorna array de `{ date, reach, interactions }` | unit (mock fetch) | `npx vitest run src/scheduling/__tests__/meta-insights.test.ts` | ❌ Wave 0 |
| AGEN-03 | modo `ia-com-dados` faz fallback gracioso se permissão negada | unit | incluído em setup-schedule.test.ts | ❌ Wave 0 |
| Geral | pipeline-scheduler extrai clientId de `payload.externalId` e aciona pipeline-run | unit (mock pipelineRunTask) | `npx vitest run src/scheduling/__tests__/pipeline-scheduler.test.ts` | ❌ Wave 0 |

### Sampling Rate
- **Por commit de task:** `npx vitest run src/scheduling/`
- **Por wave merge:** `npx vitest run`
- **Phase gate:** Full suite green antes de `/gsd-verify-work`

### Wave 0 Gaps
- [ ] `src/scheduling/__tests__/hours-to-crons.test.ts` — cobre AGEN-01 (conversão HH:MM → cron)
- [ ] `src/scheduling/__tests__/setup-schedule.test.ts` — cobre AGEN-01/02/03 (3 modos)
- [ ] `src/scheduling/__tests__/build-schedule-prompt.test.ts` — cobre AGEN-02 (Gemini prompt)
- [ ] `src/scheduling/__tests__/meta-insights.test.ts` — cobre AGEN-03 (Meta API fetch)
- [ ] `src/scheduling/__tests__/pipeline-scheduler.test.ts` — cobre disparo automático

---

## Security Domain

### Applicable ASVS Categories

| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | não | — |
| V3 Session Management | não | — |
| V4 Access Control | parcial | Schedules criados apenas via setup-schedule task (não expostos em HTTP público) |
| V5 Input Validation | sim | Zod (ClientConfigSchema já valida `horariosFixos` com regex `HH:MM`) |
| V6 Cryptography | não | — |

### Known Threat Patterns for Esta Stack

| Pattern | STRIDE | Mitigação Padrão |
|---------|--------|-----------------|
| Token de acesso Instagram em logs | Information Disclosure | Padrão `accessTokenEnvVar` (nunca logar token direto) — já estabelecido na Phase 4 |
| Schedule criado sem validação de clientId | Spoofing | AbortTaskRunError em setup-schedule se clientConfig inválido |
| Esgotamento de 10 schedules via chamadas repetidas | Denial of Service | `deduplicationKey` por cliente previne duplicatas; `schedules.list()` antes de criar para verificar saldo |
| Config do cliente injetado via env var — JSON injection | Tampering | `JSON.parse()` em try/catch + `ClientConfigSchema.safeParse()` antes de usar |

---

## Sources

### Primary (HIGH confidence)
- Context7 `/triggerdotdev/trigger.dev` — `schedules.create`, `schedules.task`, `schedules.update`, `schedules.del`, `schedules.list`, `schedules.activate`, `schedules.deactivate`, `externalId`, `deduplicationKey`, payload structure, free tier limits
- [developers.facebook.com/docs/instagram-platform/api-reference/instagram-user/insights/](https://developers.facebook.com/docs/instagram-platform/api-reference/instagram-user/insights/) — métricas disponíveis, periods (`day`, `lifetime`), ausência de dados por hora, `online_followers` constraints
- [developers.facebook.com/docs/instagram-platform/reference/instagram-media/insights/](https://developers.facebook.com/docs/instagram-platform/reference/instagram-media/insights/) — confirmação de ausência de `by_hour` period
- `src/generation/gemini-client.ts` (codebase) — padrão de uso do Gemini com JSON mode, `@google/generative-ai` 0.24.1

### Secondary (MEDIUM confidence)
- [trigger.dev/docs/tasks/scheduled](https://trigger.dev/docs/tasks/scheduled) — confirmação via WebFetch do padrão de externalId e deduplicationKey
- [developers.facebook.com/docs/instagram-platform/insights/](https://developers.facebook.com/docs/instagram-platform/insights/) — confirmação via WebFetch de ausência de dados horários

### Tertiary (LOW confidence)
- WebSearch sobre Instagram Graph API online_followers hourly — confirmou ausência de dados por hora (corroborado pelas fontes primárias)

---

## Metadata

**Breakdown de confiança:**
- Trigger.dev schedules API: HIGH — verificado via Context7 + docs oficiais
- Meta Insights API (ausência de dados por hora): HIGH — confirmado em 3 fontes independentes
- Gemini prompt para agendamento: HIGH — padrão idêntico ao já implementado em Phase 2
- Estratégia de 10 schedules: HIGH — limite documentado explicitamente
- Stored schedule IDs para gestão posterior: MEDIUM — não há persistência no MVP (sem banco de dados)

**Data da pesquisa:** 2026-04-15
**Válido até:** 2026-05-15 (APIs estáveis; verificar deprecações Meta a cada 30 dias)
