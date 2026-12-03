import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// ============================================================
// W-71 — GUARDA DO DONO NAS SERVER ACTIONS DO /radar.
//
// O card do radar (componente cliente) importa as actions, então elas chegam
// ao bundle de /radar de qualquer usuário logado: a página só esconde o
// formulário, a fronteira real é a action. Quem não é o dono do radar
// (VIRAL_RADAR_USER_ID) recebe a mensagem genérica e NADA acontece: nem banco,
// nem rede, nem Trigger.dev, nem paywall, nem revalidação.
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

function esperarQueNadaAconteceu() {
  expect(h.dbChamadas, 'banco').toEqual([]);
  expect(h.getUserAccess, 'paywall (lê/cria a assinatura)').not.toHaveBeenCalled();
  expect(h.triggerTask, 'Trigger.dev').not.toHaveBeenCalled();
  expect(h.resolveXPost, 'fxtwitter').not.toHaveBeenCalled();
  expect(h.revalidatePath, 'revalidação').not.toHaveBeenCalled();
}

const envOriginal = process.env.VIRAL_RADAR_USER_ID;
let consoleError: ReturnType<typeof vi.spyOn>;
let consoleWarn: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.clearAllMocks();
  h.dbChamadas.length = 0;
  h.dbResultados.length = 0;
  process.env.VIRAL_RADAR_USER_ID = DONO;
  h.getSession.mockResolvedValue({ user: { id: CLIENTE } });
  h.getUserAccess.mockResolvedValue({ entitled: true, subscription: null });
  h.triggerTask.mockResolvedValue({ ok: true, runId: 'run_teste' });
  h.resolveXPost.mockResolvedValue(null);
  consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
  consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  consoleError.mockRestore();
  consoleWarn.mockRestore();
  if (envOriginal === undefined) delete process.env.VIRAL_RADAR_USER_ID;
  else process.env.VIRAL_RADAR_USER_ID = envOriginal;
});

describe('W-71 — quem não é dono do radar não passa da guarda', () => {
  for (const action of GUARDADAS) {
    it(`${action.nome}: mensagem genérica e nada roda (banco, rede, Trigger, paywall, cache)`, async () => {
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
    expect(consoleError).not.toHaveBeenCalled();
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
    expect(consoleError).not.toHaveBeenCalled();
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
    expect(consoleError).not.toHaveBeenCalled();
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
// Contrato estático: protege as actions NOVAS do radar. Toda action exportada
// de radar/actions.ts (menos as exceções de propósito) confere o dono logo
// depois da sessão, antes do primeiro await e de qualquer chamada com efeito.
// ------------------------------------------------------------

const ARQUIVO_ACTIONS = fileURLToPath(
  new URL('../app/(dashboard)/radar/actions.ts', import.meta.url),
);

/** Exceções de propósito (justificadas no topo de radar/actions.ts). */
const SEM_GUARDA_DE_PROPOSITO = new Set(['dismissCandidate']);

/** Primeiro ponto com efeito: qualquer await e as chamadas de banco, rede, Trigger e cache. */
const EFEITOS: RegExp[] = [
  /\bawait\b/,
  /\bdb\s*\./,
  /\bgetOwnedCandidate\s*\(/,
  /\bgetUserAccess\s*\(/,
  /\btriggerTask\s*\(/,
  /\bresolveXPost\s*\(/,
  /\bfetch\s*\(/,
  /\brevalidatePath\s*\(/,
];

const GUARDA =
  /if\s*\(\s*!\s*isRadarOwner\(\s*userId\s*\)\s*\)\s*\{?\s*return\s*\{\s*success:\s*false,\s*error:\s*RADAR_NOT_AVAILABLE_MESSAGE\s*,?\s*\}/;

function semComentarios(codigo: string): string {
  return codigo.replace(/^\s*\/\*[\s\S]*?\*\//gm, '').replace(/^\s*\/\/.*$/gm, '');
}

function actionsExportadas(fonte: string): Array<{ nome: string; corpo: string }> {
  return [...fonte.matchAll(/^export async function (\w+)\s*\(/gm)].map((m) => {
    const inicio = m.index ?? 0;
    // Fim da função: a primeira "}" na coluna 0 depois da assinatura.
    const fim = fonte.indexOf('\n}', inicio);
    return { nome: m[1], corpo: fonte.slice(inicio, fim === -1 ? fonte.length : fim) };
  });
}

function posicao(texto: string, re: RegExp): number {
  const i = texto.search(re);
  return i === -1 ? Number.POSITIVE_INFINITY : i;
}

describe('W-71 — contrato: as actions do radar conferem o dono antes de qualquer efeito', () => {
  const fonte = semComentarios(readFileSync(ARQUIVO_ACTIONS, 'utf8'));
  const actions = actionsExportadas(fonte);
  const nomes = actions.map((a) => a.nome);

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

  it('toda action usa "export async function" (o formato que este contrato lê)', () => {
    expect(fonte).not.toMatch(/^export\s+(const|let|var|default)\b/m);
  });

  for (const { nome, corpo } of actions) {
    if (SEM_GUARDA_DE_PROPOSITO.has(nome)) continue;
    it(`${nome}: isRadarOwner vem logo depois da sessão, antes de await, banco, rede, Trigger e cache`, () => {
      // A leitura da sessão é o único await permitido antes da guarda.
      const sessao = corpo.match(/getSession\w*\([^;]*;/);
      expect(sessao, `${nome} não lê a sessão`).not.toBeNull();
      const resto = corpo.slice((sessao?.index ?? 0) + (sessao?.[0].length ?? 0));

      const guarda = resto.search(GUARDA);
      expect(
        guarda,
        `${nome} não tem "if (!isRadarOwner(userId)) return { success: false, error: RADAR_NOT_AVAILABLE_MESSAGE }"`,
      ).toBeGreaterThanOrEqual(0);

      const primeiroEfeito = Math.min(...EFEITOS.map((re) => posicao(resto, re)));
      expect(guarda, `${nome}: a guarda precisa vir antes do primeiro efeito`).toBeLessThan(
        primeiroEfeito,
      );
    });
  }
});
