import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// ============================================================
// W-71 — GUARDA DO DONO NAS SERVER ACTIONS DO /radar.
//
// O card do radar (componente cliente) importa as actions, então elas chegam
// ao bundle de /radar de qualquer usuário logado: a página só esconde o
// formulário, a fronteira real é a action. Quem não é o dono do radar
// (VIRAL_RADAR_USER_ID) recebe a mensagem genérica e NADA acontece: nem banco,
// nem rede, nem Trigger.dev, nem paywall, nem revalidação, nem log (console
// ou Sentry).
//
// As actions rodam de verdade; o runtime do Next, a sessão, o banco, o
// paywall, o Trigger e o resolvedor do X viram dublês. isRadarOwner é o REAL
// (lê process.env), então o fail-closed é provado de ponta a ponta.
// ============================================================

const h = vi.hoisted(() => {
  // Banco falso no formato das cadeias do drizzle (db.select(...).from(...)
  // .where(...).limit(1) etc.). Cada método raiz chamado entra em
  // `dbChamadas`; cada `await` de uma cadeia consome o próximo item de
  // `dbResultados`. Fila vazia = rejeita, como um banco que não devia ter sido
  // tocado.
  const dbChamadas: string[] = [];
  const dbResultados: unknown[] = [];

  function cadeia(op: string): unknown {
    const proxy: unknown = new Proxy(
      {},
      {
        get(_alvo, prop) {
          if (prop === 'then') {
            return (resolver: (v: unknown) => void, rejeitar: (e: unknown) => void) => {
              if (dbResultados.length === 0) {
                rejeitar(new Error(`db.${op}: nenhum resultado roteirizado no teste`));
              } else {
                resolver(dbResultados.shift());
              }
            };
          }
          if (typeof prop === 'symbol') return undefined;
          return () => proxy;
        },
      },
    );
    return proxy;
  }

  const db = new Proxy(
    {},
    {
      get(_alvo, prop) {
        if (typeof prop === 'symbol' || prop === 'then') return undefined;
        return () => {
          dbChamadas.push(prop);
          return cadeia(prop);
        };
      },
    },
  );

  return {
    db,
    dbChamadas,
    dbResultados,
    getSession: vi.fn(),
    headers: vi.fn(async () => new Headers()),
    // Igual ao redirect real do Next: lança, e a action para ali.
    redirect: vi.fn((url: string): never => {
      throw new Error(`NEXT_REDIRECT ${url}`);
    }),
    revalidatePath: vi.fn(),
    getUserAccess: vi.fn(),
    triggerTask: vi.fn(),
    resolveXPost: vi.fn(),
    captureException: vi.fn(),
  };
});

vi.mock('next/headers', () => ({ headers: h.headers }));
vi.mock('next/navigation', () => ({ redirect: h.redirect }));
vi.mock('next/cache', () => ({ revalidatePath: h.revalidatePath }));
vi.mock('@/lib/auth', () => ({ auth: { api: { getSession: h.getSession } } }));
vi.mock('@/lib/db', () => ({ db: h.db }));
vi.mock('@/lib/access', () => ({
  getUserAccess: h.getUserAccess,
  PAYWALL_MESSAGE: 'Sem plano ativo (teste).',
}));
vi.mock('@/lib/trigger', () => ({ triggerTask: h.triggerTask }));
vi.mock('@/lib/x-video', () => ({ resolveXPost: h.resolveXPost }));
vi.mock('@sentry/nextjs', () => ({ captureException: h.captureException }));

import {
  addManualCandidate,
  buildTweetPrint,
  buildViralReel,
  dismissCandidate,
  scanRadarNow,
} from '@/app/(dashboard)/radar/actions';
import { PAYWALL_MESSAGE } from '@/lib/access';
import { RADAR_NOT_AVAILABLE_MESSAGE } from '@/lib/radar-owner';

const DONO = 'user-dono';
const CLIENTE = 'user-cliente';
const LINK_X = 'https://x.com/fulano/status/1234567890';
const FRASE = 'Isso muda o jeito de editar vídeo com IA';
const ANGULO = 'o lado prático pra quem cria conteúdo';
const NAO_DISPONIVEL = { success: false, error: RADAR_NOT_AVAILABLE_MESSAGE };

const CANDIDATO_REEL = {
  id: 'cand-reel',
  userId: DONO,
  sourcePlatform: 'x',
  videoUrl: 'https://video.twimg.com/v.mp4',
  status: 'new',
};
const CANDIDATO_PRINT = {
  id: 'cand-print',
  userId: DONO,
  sourcePlatform: 'x-text',
  videoUrl: null,
  status: 'new',
};

type Resultado = { success: boolean; error?: string; resolved?: boolean };

interface ActionGuardada {
  nome: string;
  chamar: () => Promise<Resultado>;
  /** Entrada que o zod recusaria: quem não é dono nem chega à validação. */
  chamarComEntradaInvalida?: () => Promise<Resultado>;
}

const GUARDADAS: ActionGuardada[] = [
  {
    nome: 'addManualCandidate',
    chamar: () => addManualCandidate(LINK_X),
    chamarComEntradaInvalida: () => addManualCandidate('isto não é link'),
  },
  {
    nome: 'buildViralReel',
    chamar: () => buildViralReel('cand-reel', FRASE),
    chamarComEntradaInvalida: () => buildViralReel('', 'curta'),
  },
  {
    nome: 'buildTweetPrint',
    chamar: () => buildTweetPrint('cand-print', ANGULO),
    chamarComEntradaInvalida: () => buildTweetPrint('', 'x'.repeat(300)),
  },
  // W-46 — já tinha a guarda; entra aqui para ela não regredir.
  { nome: 'scanRadarNow', chamar: () => scanRadarNow() },
];

/** Console calado e vigiado em todo teste: quem não é dono não deixa nem log. */
const METODOS_DO_CONSOLE = ['log', 'info', 'warn', 'error', 'debug'] as const;

function esperarQueNadaAconteceu() {
  expect(h.dbChamadas, 'banco').toEqual([]);
  expect(h.getUserAccess, 'paywall (lê/cria a assinatura)').not.toHaveBeenCalled();
  expect(h.triggerTask, 'Trigger.dev').not.toHaveBeenCalled();
  expect(h.resolveXPost, 'fxtwitter').not.toHaveBeenCalled();
  expect(h.revalidatePath, 'revalidação').not.toHaveBeenCalled();
  expect(h.captureException, 'Sentry').not.toHaveBeenCalled();
  for (const metodo of METODOS_DO_CONSOLE) {
    expect(console[metodo], `console.${metodo}`).not.toHaveBeenCalled();
  }
}

const envOriginal = process.env.VIRAL_RADAR_USER_ID;
let espioesDoConsole: Array<{ mockRestore(): void }> = [];

beforeEach(() => {
  vi.clearAllMocks();
  h.dbChamadas.length = 0;
  h.dbResultados.length = 0;
  process.env.VIRAL_RADAR_USER_ID = DONO;
  h.getSession.mockResolvedValue({ user: { id: CLIENTE } });
  h.getUserAccess.mockResolvedValue({ entitled: true, subscription: null });
  h.triggerTask.mockResolvedValue({ ok: true, runId: 'run_teste' });
  h.resolveXPost.mockResolvedValue(null);
  espioesDoConsole = METODOS_DO_CONSOLE.map((metodo) =>
    vi.spyOn(console, metodo).mockImplementation(() => {}),
  );
});

afterEach(() => {
  for (const espiao of espioesDoConsole) espiao.mockRestore();
  if (envOriginal === undefined) delete process.env.VIRAL_RADAR_USER_ID;
  else process.env.VIRAL_RADAR_USER_ID = envOriginal;
});

describe('W-71 — quem não é dono do radar não passa da guarda', () => {
  for (const action of GUARDADAS) {
    it(`${action.nome}: mensagem genérica e nada roda (banco, rede, Trigger, paywall, cache, log)`, async () => {
      await expect(action.chamar()).resolves.toEqual(NAO_DISPONIVEL);
      esperarQueNadaAconteceu();
      expect(h.redirect).not.toHaveBeenCalled();
    });

    const chamarComEntradaInvalida = action.chamarComEntradaInvalida;
    if (chamarComEntradaInvalida) {
      it(`${action.nome}: com entrada inválida a resposta é a mesma (a guarda vem antes da validação)`, async () => {
        await expect(chamarComEntradaInvalida()).resolves.toEqual(NAO_DISPONIVEL);
        esperarQueNadaAconteceu();
      });
    }
  }
});

describe('W-71 — env vazio ou ausente: ninguém passa (fail-closed)', () => {
  const ENVS: Array<[string, string | undefined]> = [
    ['ausente', undefined],
    ['vazio', ''],
    ['só com espaços', '   '],
  ];
  for (const [rotulo, valor] of ENVS) {
    for (const action of GUARDADAS) {
      it(`${action.nome} com VIRAL_RADAR_USER_ID ${rotulo}: nem o id do dono passa`, async () => {
        if (valor === undefined) delete process.env.VIRAL_RADAR_USER_ID;
        else process.env.VIRAL_RADAR_USER_ID = valor;
        h.getSession.mockResolvedValue({ user: { id: DONO } });

        await expect(action.chamar()).resolves.toEqual(NAO_DISPONIVEL);
        esperarQueNadaAconteceu();
      });
    }
  }
});

describe('W-71 — o dono passa da guarda e o caminho dele segue igual', () => {
  beforeEach(() => {
    h.getSession.mockResolvedValue({ user: { id: DONO } });
  });

  it('addManualCandidate: link do X resolvido vira candidato e dispara o enrich', async () => {
    h.resolveXPost.mockResolvedValue({
      hasVideo: true,
      videoUrl: 'https://video.twimg.com/v.mp4',
      thumbnailUrl: null,
      text: 'texto do post',
      author: '@fulano',
      authorName: 'Fulano',
      avatarUrl: null,
      views: 1200,
    });
    h.dbResultados.push(
      [], // dedup: o link ainda não está no radar
      [{ id: 'cand-novo' }], // insert ... returning
    );

    await expect(addManualCandidate(LINK_X)).resolves.toEqual({ success: true, resolved: true });

    expect(h.dbChamadas).toEqual(['select', 'insert']);
    expect(h.resolveXPost).toHaveBeenCalledWith(LINK_X);
    expect(h.triggerTask).toHaveBeenCalledTimes(1);
    expect(h.triggerTask).toHaveBeenCalledWith('enrich-radar-candidate', {
      candidateId: 'cand-novo',
      userId: DONO,
    });
    expect(h.revalidatePath.mock.calls).toEqual([['/radar']]);
    expect(h.dbResultados).toEqual([]);
    expect(console.error).not.toHaveBeenCalled();
  });

  it('buildViralReel: reserva o candidato e dispara assemble-tweet-reel', async () => {
    h.dbResultados.push(
      [CANDIDATO_REEL], // getOwnedCandidate
      [{ id: 'conta-ig' }], // Instagram ativo (âncora)
      [{ id: 'cand-reel' }], // claim 'new' → 'building'
    );

    await expect(buildViralReel('cand-reel', FRASE)).resolves.toEqual({ success: true });

    expect(h.dbChamadas).toEqual(['select', 'select', 'update']);
    expect(h.getUserAccess).toHaveBeenCalledWith(DONO);
    expect(h.triggerTask).toHaveBeenCalledTimes(1);
    expect(h.triggerTask).toHaveBeenCalledWith('assemble-tweet-reel', {
      candidateId: 'cand-reel',
      phrase: FRASE,
      socialAccountId: 'conta-ig',
      userId: DONO,
    });
    expect(h.revalidatePath.mock.calls).toEqual([['/radar'], ['/dashboard']]);
    expect(h.dbResultados).toEqual([]);
    expect(console.error).not.toHaveBeenCalled();
  });

  it('buildTweetPrint: reserva o candidato e dispara assemble-tweet-print', async () => {
    h.dbResultados.push(
      [CANDIDATO_PRINT], // getOwnedCandidate
      [{ id: 'conta-ig' }], // Instagram ativo (âncora)
      [{ id: 'cand-print' }], // claim 'new' → 'building'
    );

    await expect(buildTweetPrint('cand-print', ANGULO)).resolves.toEqual({ success: true });

    expect(h.dbChamadas).toEqual(['select', 'select', 'update']);
    expect(h.getUserAccess).toHaveBeenCalledWith(DONO);
    expect(h.triggerTask).toHaveBeenCalledTimes(1);
    expect(h.triggerTask).toHaveBeenCalledWith('assemble-tweet-print', {
      candidateId: 'cand-print',
      socialAccountId: 'conta-ig',
      userId: DONO,
      phrase: ANGULO,
    });
    expect(h.revalidatePath.mock.calls).toEqual([['/radar'], ['/dashboard']]);
    expect(h.dbResultados).toEqual([]);
    expect(console.error).not.toHaveBeenCalled();
  });

  it('scanRadarNow: dispara a varredura', async () => {
    await expect(scanRadarNow()).resolves.toEqual({ success: true });

    expect(h.getUserAccess).toHaveBeenCalledWith(DONO);
    expect(h.triggerTask).toHaveBeenCalledTimes(1);
    expect(h.triggerTask).toHaveBeenCalledWith('discover-viral-clips-run', {});
    expect(h.revalidatePath.mock.calls).toEqual([['/radar']]);
    expect(h.dbChamadas).toEqual([]);
  });

  const PAGAS: Array<{ nome: string; candidato: object | null; chamar: () => Promise<Resultado> }> = [
    { nome: 'buildViralReel', candidato: CANDIDATO_REEL, chamar: () => buildViralReel('cand-reel', FRASE) },
    { nome: 'buildTweetPrint', candidato: CANDIDATO_PRINT, chamar: () => buildTweetPrint('cand-print', ANGULO) },
    { nome: 'scanRadarNow', candidato: null, chamar: () => scanRadarNow() },
  ];
  for (const { nome, candidato, chamar } of PAGAS) {
    it(`${nome}: o paywall continua valendo para o dono`, async () => {
      h.getUserAccess.mockResolvedValue({ entitled: false, subscription: null });
      if (candidato) h.dbResultados.push([candidato]);

      await expect(chamar()).resolves.toEqual({ success: false, error: PAYWALL_MESSAGE });

      expect(h.getUserAccess).toHaveBeenCalledWith(DONO);
      expect(h.triggerTask).not.toHaveBeenCalled();
      expect(h.revalidatePath).not.toHaveBeenCalled();
    });
  }
});

describe('W-71 — sem sessão continua indo para o /login', () => {
  const TODAS: Array<Pick<ActionGuardada, 'nome' | 'chamar'>> = [
    ...GUARDADAS,
    { nome: 'dismissCandidate', chamar: () => dismissCandidate('cand-x') },
  ];
  for (const action of TODAS) {
    it(`${action.nome}: redireciona antes de qualquer outra coisa`, async () => {
      h.getSession.mockResolvedValue(null);

      await expect(action.chamar()).rejects.toThrow('NEXT_REDIRECT /login');

      expect(h.redirect).toHaveBeenCalledWith('/login');
      esperarQueNadaAconteceu();
    });
  }
});

describe('W-71 — dismissCandidate fica SEM a guarda (de propósito)', () => {
  it('quem não é dono ainda descarta o próprio candidato (limpa card criado antes da guarda)', async () => {
    h.dbResultados.push([{ id: 'cand-antigo' }]); // update ... returning (posse no WHERE)

    await expect(dismissCandidate('cand-antigo')).resolves.toEqual({ success: true });

    expect(h.dbChamadas).toEqual(['update']);
    expect(h.getUserAccess).not.toHaveBeenCalled();
    expect(h.triggerTask).not.toHaveBeenCalled();
    expect(h.revalidatePath.mock.calls).toEqual([['/radar']]);
  });
});

// ------------------------------------------------------------
// Contrato estático: protege as actions NOVAS do radar (as de hoje já têm os
// testes de comportamento acima). Lê radar/actions.ts com o PARSER do
// TypeScript, como o contrato da guarda do dono no motor
// (src/intelligence/__tests__/contrato-guarda-do-dono.ts).
//
// Revisão do W-71: a primeira versão (regex + posição no texto) só olhava o
// trecho depois da sessão e só enxergava "export async function nome(".
// Passavam efeito ANTES da sessão, action exportada em lista (`export { fn }`),
// console antes da guarda e outros (os casos REPROVA mais abaixo). Agora a
// regra é uma lista do que PODE vir antes da guarda, não uma lista de efeitos
// proibidos (essa deixa passar o próximo efeito que ninguém listou):
// - o arquivo só exporta valor como "export async function" — export em
//   lista, export default, export const e reexportação reprovam, porque o
//   contrato não teria como seguir o nome;
// - toda action, menos as exceções de propósito, abre com o prelúdio da
//   sessão, instrução por instrução, e a instrução seguinte é a guarda do
//   dono — ou um try sem finally que começa pela guarda (o formato do
//   scanRadarNow);
// - nenhum parâmetro tem valor padrão (ele roda antes do corpo).
// ------------------------------------------------------------

const ARQUIVO_ACTIONS = fileURLToPath(
  new URL('../app/(dashboard)/radar/actions.ts', import.meta.url),
);

/** Exceções de propósito (justificadas no topo de radar/actions.ts). */
const SEM_GUARDA_DE_PROPOSITO = new Set(['dismissCandidate']);

/** O que pode vir antes da guarda: estas instruções, nesta ordem, e nada mais. */
const PRELUDIO_DA_SESSAO = [
  'const session = await auth.api.getSession({ headers: await headers() });',
  "if (!session?.user?.id) { redirect('/login'); }",
  'const userId = session.user.id;',
];

/** A guarda do dono (com ou sem chaves): a mensagem genérica, nada além. */
const GUARDA_DO_DONO = [
  'if (!isRadarOwner(userId)) { return { success: false, error: RADAR_NOT_AVAILABLE_MESSAGE }; }',
  'if (!isRadarOwner(userId)) return { success: false, error: RADAR_NOT_AVAILABLE_MESSAGE };',
];

const PROBLEMA = {
  valorPadrao: 'parâmetro com valor padrão (roda antes da guarda)',
  preludio: (i: number) =>
    `a instrução ${i + 1} não é a do prelúdio da sessão: ${PRELUDIO_DA_SESSAO[i]}`,
  finally: 'a guarda está num try com finally (o finally roda também para quem não é dono)',
  semGuarda: `a instrução seguinte ao prelúdio não é a guarda do dono: ${GUARDA_DO_DONO[0]}`,
};

/**
 * Os tokens do trecho, sem espaço nem comentário: compara instruções sem
 * depender de formatação. Ponto e vírgula, vírgula final e o tipo de aspas
 * não mudam o sentido aqui e ficam de fora.
 */
function tokens(codigo: string): string {
  const leitor = ts.createScanner(ts.ScriptTarget.Latest, true, ts.LanguageVariant.Standard, codigo);
  const lista: string[] = [];
  for (let token = leitor.scan(); token !== ts.SyntaxKind.EndOfFileToken; token = leitor.scan()) {
    if (token === ts.SyntaxKind.SemicolonToken) continue;
    lista.push(
      token === ts.SyntaxKind.StringLiteral
        ? JSON.stringify(leitor.getTokenValue())
        : leitor.getTokenText(),
    );
  }
  return lista.filter((t, i) => !(t === ',' && /^[)\]}]$/.test(lista[i + 1] ?? ''))).join(' ');
}

function ehUmaDas(
  instrucao: ts.Statement | undefined,
  formas: readonly string[],
  arquivo: ts.SourceFile,
): boolean {
  if (!instrucao) return false;
  const lida = tokens(instrucao.getText(arquivo));
  return formas.some((forma) => tokens(forma) === lida);
}

/** Valor padrão em qualquer ponto do parâmetro, inclusive numa desestruturação. */
function temValorPadrao(no: ts.Node): boolean {
  if ((ts.isParameter(no) || ts.isBindingElement(no)) && no.initializer) return true;
  return ts.forEachChild(no, (filho) => temValorPadrao(filho) || undefined) ?? false;
}

function problemasDaGuarda(action: ts.FunctionDeclaration, arquivo: ts.SourceFile): string[] {
  const problemas = action.parameters.some(temValorPadrao) ? [PROBLEMA.valorPadrao] : [];
  const corpo = action.body?.statements ?? [];

  const desvio = PRELUDIO_DA_SESSAO.findIndex((forma, i) => !ehUmaDas(corpo[i], [forma], arquivo));
  if (desvio !== -1) return [...problemas, PROBLEMA.preludio(desvio)];

  const seguinte = corpo[PRELUDIO_DA_SESSAO.length];
  if (ehUmaDas(seguinte, GUARDA_DO_DONO, arquivo)) return problemas;
  if (
    seguinte &&
    ts.isTryStatement(seguinte) &&
    ehUmaDas(seguinte.tryBlock.statements[0], GUARDA_DO_DONO, arquivo)
  ) {
    return seguinte.finallyBlock ? [...problemas, PROBLEMA.finally] : problemas;
  }
  return [...problemas, PROBLEMA.semGuarda];
}

interface ActionLida {
  nome: string;
  /** O que a action deixa de cumprir do contrato (vazio = aprovada). */
  problemas: string[];
}

/** As actions do arquivo e os exports de valor que o contrato não sabe seguir. */
function lerActions(fonte: string): { actions: ActionLida[]; foraDoFormato: string[] } {
  const arquivo = ts.createSourceFile('actions.ts', fonte, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const primeiraLinha = (no: ts.Node) => no.getText(arquivo).split('\n')[0].trim();
  const actions: ActionLida[] = [];
  const foraDoFormato: string[] = [];

  for (const instrucao of arquivo.statements) {
    // Tipo não roda: pode ser exportado à vontade.
    if (ts.isInterfaceDeclaration(instrucao) || ts.isTypeAliasDeclaration(instrucao)) continue;
    if (ts.isExportDeclaration(instrucao)) {
      const clausula = instrucao.exportClause;
      const soTipos =
        instrucao.isTypeOnly ||
        (clausula !== undefined &&
          ts.isNamedExports(clausula) &&
          clausula.elements.every((item) => item.isTypeOnly));
      if (!soTipos) foraDoFormato.push(primeiraLinha(instrucao));
      continue;
    }
    if (ts.isExportAssignment(instrucao)) {
      foraDoFormato.push(primeiraLinha(instrucao));
      continue;
    }

    const modificadores = ts.canHaveModifiers(instrucao) ? (ts.getModifiers(instrucao) ?? []) : [];
    const tem = (tipo: ts.SyntaxKind) => modificadores.some((m) => m.kind === tipo);
    if (!tem(ts.SyntaxKind.ExportKeyword)) continue;
    if (
      !ts.isFunctionDeclaration(instrucao) ||
      !instrucao.name ||
      !tem(ts.SyntaxKind.AsyncKeyword) ||
      tem(ts.SyntaxKind.DefaultKeyword) ||
      instrucao.asteriskToken
    ) {
      foraDoFormato.push(primeiraLinha(instrucao));
      continue;
    }
    // Assinatura de sobrecarga não roda: quem roda (e é conferida) é a implementação.
    if (!instrucao.body) continue;

    const nome = instrucao.name.text;
    actions.push({
      nome,
      problemas: SEM_GUARDA_DE_PROPOSITO.has(nome) ? [] : problemasDaGuarda(instrucao, arquivo),
    });
  }
  return { actions, foraDoFormato };
}

/** Tudo o que o contrato acusa no arquivo, numa lista só. */
function acusacoes(fonte: string): string[] {
  const { actions, foraDoFormato } = lerActions(fonte);
  return [
    ...foraDoFormato.map((linha) => `fora do formato: ${linha}`),
    ...actions.flatMap(({ nome, problemas }) => problemas.map((p) => `${nome}: ${p}`)),
  ];
}

describe('W-71 — contrato: antes da guarda do dono, só o prelúdio da sessão', () => {
  const real = lerActions(readFileSync(ARQUIVO_ACTIONS, 'utf8'));
  const nomes = real.actions.map((a) => a.nome);

  it('lê as actions do arquivo (o contrato nunca passa vazio)', () => {
    expect(nomes).toEqual(
      expect.arrayContaining([
        'addManualCandidate',
        'buildViralReel',
        'buildTweetPrint',
        'scanRadarNow',
        'dismissCandidate',
      ]),
    );
    for (const nome of SEM_GUARDA_DE_PROPOSITO) expect(nomes).toContain(nome);
  });

  it('o arquivo só exporta valor como "export async function" (o formato que o contrato segue)', () => {
    expect(real.foraDoFormato).toEqual([]);
  });

  for (const { nome, problemas } of real.actions) {
    if (SEM_GUARDA_DE_PROPOSITO.has(nome)) continue;
    it(`${nome}: abre com o prelúdio da sessão e a guarda do dono logo em seguida`, () => {
      expect(problemas).toEqual([]);
    });
  }
});

// Os furos da versão por regex, um a um: cada caso REPROVA abaixo passava
// nela (confirmado por mutação na revisão) e agora reprova — menos os
// marcados "a regex já pegava", que ficam para não regredir. Os casos são
// arquivos pequenos (o contrato só lê, não compila), para o resultado não
// depender do estado de radar/actions.ts — quem confere o arquivo de verdade
// é o bloco acima, e a mutação exata do revisor nele está logo abaixo.
describe('W-71 — o contrato reprova os furos da revisão e aprova o formato certo', () => {
  const arquivoCom = (...linhas: string[]) => `${linhas.join('\n')}\n`;

  const ABRE = 'export async function acaoNova(): Promise<ScanRadarNowResult> {';
  const SESSAO = [
    '  const session = await auth.api.getSession({ headers: await headers() });',
    '  if (!session?.user?.id) {',
    "    redirect('/login');",
    '  }',
    '  const userId = session.user.id;',
  ];
  const GUARDA = [
    '  if (!isRadarOwner(userId)) {',
    '    return { success: false, error: RADAR_NOT_AVAILABLE_MESSAGE };',
    '  }',
  ];
  const DISPARO = "  await triggerTask('discover-viral-clips-run', {});";
  const FECHA = ['  return { success: true };', '}'];

  it.each<[string, string, string[]]>([
    [
      'efeito ANTES da leitura da sessão (M4 da revisão)',
      arquivoCom(ABRE, DISPARO, ...SESSAO, ...GUARDA, ...FECHA),
      [`acaoNova: ${PROBLEMA.preludio(0)}`],
    ],
    [
      'action sem guarda exportada em lista, `export { fn }` (M5 da revisão)',
      arquivoCom(
        'async function acaoNova(): Promise<ScanRadarNowResult> {',
        ...SESSAO,
        DISPARO,
        ...FECHA,
        'export { acaoNova };',
      ),
      ['fora do formato: export { acaoNova };'],
    ],
    [
      'console com userId e link antes da guarda (M7 da revisão, numa action nova)',
      arquivoCom(
        'export async function acaoNova(url: string): Promise<ScanRadarNowResult> {',
        ...SESSAO,
        '  console.warn(`[radar] ${userId} colou ${url}`);',
        ...GUARDA,
        DISPARO,
        ...FECHA,
      ),
      [`acaoNova: ${PROBLEMA.semGuarda}`],
    ],
    [
      'action genérica sem guarda (a regex não enxergava "nome<T>(")',
      arquivoCom(
        'export async function acaoNova<T extends string>(id: T): Promise<ScanRadarNowResult> {',
        ...SESSAO,
        "  await triggerTask('discover-viral-clips-run', { id });",
        ...FECHA,
      ),
      [`acaoNova: ${PROBLEMA.semGuarda}`],
    ],
    [
      'valor padrão de parâmetro que dispara a task (roda antes do corpo)',
      arquivoCom(
        'export async function acaoNova(',
        "  disparo: Promise<unknown> = triggerTask('discover-viral-clips-run', {}),",
        '): Promise<ScanRadarNowResult> {',
        ...SESSAO,
        ...GUARDA,
        '  await disparo;',
        ...FECHA,
      ),
      [`acaoNova: ${PROBLEMA.valorPadrao}`],
    ],
    [
      'guarda num try cujo finally dispara a task',
      arquivoCom(
        ABRE,
        ...SESSAO,
        '  try {',
        ...GUARDA.map((linha) => `  ${linha}`),
        '    return { success: true };',
        '  } finally {',
        `  ${DISPARO}`,
        '  }',
        '}',
      ),
      [`acaoNova: ${PROBLEMA.finally}`],
    ],
    [
      'userId que não vem da sessão (a guarda conferiria outra pessoa)',
      arquivoCom(
        ABRE,
        ...SESSAO.slice(0, 4),
        "  const userId = process.env.VIRAL_RADAR_USER_ID ?? '';",
        ...GUARDA,
        DISPARO,
        ...FECHA,
      ),
      [`acaoNova: ${PROBLEMA.preludio(2)}`],
    ],
    [
      'guarda cuja mensagem revela o env (a regex já pegava)',
      arquivoCom(
        ABRE,
        ...SESSAO,
        '  if (!isRadarOwner(userId)) {',
        '    return { success: false, error: `${RADAR_NOT_AVAILABLE_MESSAGE} (${process.env.VIRAL_RADAR_USER_ID})` };',
        '  }',
        DISPARO,
        ...FECHA,
      ),
      [`acaoNova: ${PROBLEMA.semGuarda}`],
    ],
    [
      'export const (a regex já pegava)',
      arquivoCom(
        'export const acaoNova = async (): Promise<ScanRadarNowResult> => {',
        DISPARO,
        '  return { success: true };',
        '};',
      ),
      ['fora do formato: export const acaoNova = async (): Promise<ScanRadarNowResult> => {'],
    ],
    [
      'export default (a regex já pegava)',
      arquivoCom('export default async function (): Promise<ScanRadarNowResult> {', DISPARO, ...FECHA),
      ['fora do formato: export default async function (): Promise<ScanRadarNowResult> {'],
    ],
    [
      'reexportação com outro nome',
      arquivoCom("export { scanRadarNow as varrer } from './outro-arquivo';"),
      ["fora do formato: export { scanRadarNow as varrer } from './outro-arquivo';"],
    ],
  ])('o contrato REPROVA: %s', (_caso, codigo, esperado) => {
    expect(acusacoes(codigo)).toEqual(esperado);
  });

  it('o contrato REPROVA o M7 da revisão exatamente: console antes da guarda do addManualCandidate de verdade', () => {
    const fonte = readFileSync(ARQUIVO_ACTIONS, 'utf8');
    const comConsole = fonte.replace(
      /export async function addManualCandidate\([\s\S]*?const userId = session\.user\.id;/,
      (trecho) => trecho + '\n  console.warn(`[radar] colagem de ${userId}: ${url}`);',
    );
    expect(comConsole).not.toBe(fonte);
    const problemasDoAdd = (codigo: string) =>
      lerActions(codigo).actions.find((a) => a.nome === 'addManualCandidate')?.problemas;
    expect(problemasDoAdd(fonte)).toEqual([]);
    expect(problemasDoAdd(comConsole)).toEqual([PROBLEMA.semGuarda]);
  });

  it.each<[string, string]>([
    [
      'a guarda logo depois da sessão (o formato das actions de hoje)',
      arquivoCom(ABRE, ...SESSAO, ...GUARDA, DISPARO, ...FECHA),
    ],
    [
      'a guarda sem chaves',
      arquivoCom(
        ABRE,
        ...SESSAO,
        '  if (!isRadarOwner(userId)) return { success: false, error: RADAR_NOT_AVAILABLE_MESSAGE };',
        DISPARO,
        ...FECHA,
      ),
    ],
    [
      'a guarda como primeira instrução de um try sem finally (o formato do scanRadarNow)',
      arquivoCom(
        ABRE,
        ...SESSAO,
        '  try {',
        ...GUARDA.map((linha) => `  ${linha}`),
        `  ${DISPARO}`,
        '    return { success: true };',
        '  } catch {',
        "    return { success: false, error: 'Não deu.' };",
        '  }',
        '}',
      ),
    ],
    [
      'comentário, quebra de linha, aspas e vírgula final não mudam nada',
      arquivoCom(
        ABRE,
        '  // A sessão primeiro.',
        '  const session = await auth.api.getSession({',
        '    headers: await headers(),',
        '  });',
        '  if (!session?.user?.id) { redirect("/login") }',
        '  const userId = session.user.id',
        '  /* W-71 — gate de dono. */',
        ...GUARDA,
        DISPARO,
        ...FECHA,
      ),
    ],
    [
      'tipo exportado (não roda; fica fora do contrato)',
      arquivoCom(
        'export type Nova = { ok: boolean };',
        'export interface Outra { ok: boolean }',
        'export type { BuildViralReelResult as Montagem };',
      ),
    ],
  ])('o contrato APROVA: %s', (_caso, codigo) => {
    expect(acusacoes(codigo)).toEqual([]);
  });
});
