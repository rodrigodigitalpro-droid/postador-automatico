import { describe, it, expect } from 'vitest';
import {
  buildFullCaption,
  fitThreadsText,
  buildThreadsCaption,
  buildShortTitle,
  buildShortDescription,
  previewCaptionForPlatform,
} from './caption-preview';

// ============================================================
// M-133 #prévia-exata — trava o formato do ESPELHO de
// src/publish/multi-publisher.ts (e das funções que ele usa).
//
// Os fixtures abaixo são CÓPIA dos testes do motor
// (src/orchestration/__tests__/publish-approved-core.test.ts,
// src/publish/__tests__/threads-client.test.ts e
// src/publish/platforms.test.ts) — se o motor mudar a composição, estes
// testes quebram JUNTO e obrigam a sincronizar o espelho ("mudam JUNTOS").
// Prévia que diverge do publicador = prévia que MENTE.
// ============================================================

describe('buildFullCaption (Instagram / base do YouTube)', () => {
  // fixtures de src/orchestration/__tests__/publish-approved-core.test.ts
  it('junta caption + hashtags com linha em branco no meio', () => {
    expect(buildFullCaption('Olá', '#a #b')).toBe('Olá\n\n#a #b');
  });

  it('sem hashtags (null ou em branco) → caption pura, sem sufixo', () => {
    expect(buildFullCaption('Olá', null)).toBe('Olá');
    expect(buildFullCaption('Olá', '  ')).toBe('Olá');
  });

  it('caption nula → só as hashtags (sem "null" na frente)', () => {
    expect(buildFullCaption(null, '#a')).toBe('\n\n#a');
    expect(buildFullCaption(null, null)).toBe('');
  });

  it('preserva quebras de linha internas da caption como estão', () => {
    expect(buildFullCaption('Hook.\n\nCorpo.\n\nCTA.', '#ia')).toBe(
      'Hook.\n\nCorpo.\n\nCTA.\n\n#ia',
    );
  });
});

describe('fitThreadsText (teto de 500 do Threads)', () => {
  // fixtures de src/publish/__tests__/threads-client.test.ts
  it('texto curto passa intacto (só trim)', () => {
    expect(fitThreadsText('oi')).toBe('oi');
  });

  it('trunca >500 chars preservando palavra + reticências', () => {
    const out = fitThreadsText('palavra '.repeat(100)); // ~800 chars
    expect(out.length).toBeLessThanOrEqual(500);
    expect(out.endsWith('…')).toBe(true);
    expect(out).not.toMatch(/palavr…$/); // não corta no meio da palavra
  });
});

describe('buildThreadsCaption (legenda enxuta text-first)', () => {
  // fixtures de src/publish/__tests__/threads-client.test.ts
  it('legenda de 1 parágrafo → mantém o texto, descarta hashtags', () => {
    expect(
      buildThreadsCaption('Pare de perder tempo com IA.', '#ia #produtividade'),
    ).toBe('Pare de perder tempo com IA.');
  });

  it('multi-parágrafo → hook + CTA, descarta o miolo (que duplica os slides)', () => {
    const cap =
      'HOOK que para o scroll.\n\nmiolo um que repete os slides.\n\nmiolo dois.\n\nSalva e me segue.';
    const out = buildThreadsCaption(cap, '#x');
    expect(out).toBe('HOOK que para o scroll.\n\nSalva e me segue.');
    expect(out).not.toContain('miolo um');
    expect(out).not.toContain('#x');
  });

  it('preserva links reais mesmo se estavam no miolo cortado', () => {
    const cap = 'Hook.\n\nveja em https://exemplo.com/tool aqui.\n\nComenta!';
    const out = buildThreadsCaption(cap, null);
    expect(out).toContain('https://exemplo.com/tool');
  });

  it('respeita o teto de 500 chars', () => {
    expect(
      buildThreadsCaption('palavra '.repeat(200), null).length,
    ).toBeLessThanOrEqual(500);
  });

  it('legenda vazia → usa hashtags como último recurso; tudo vazio → string vazia', () => {
    expect(buildThreadsCaption('', '#a #b')).toBe('#a #b');
    expect(buildThreadsCaption(null, null)).toBe('');
  });
});

describe('buildShortTitle (título do YouTube Short)', () => {
  // fixtures de src/publish/platforms.test.ts
  it('usa a 1ª linha não-vazia + #Shorts', () => {
    expect(buildShortTitle('Hook forte aqui\n\nresto da legenda')).toBe(
      'Hook forte aqui #Shorts',
    );
  });

  it('trunca títulos longos e ainda anexa #Shorts', () => {
    const t = buildShortTitle('a'.repeat(200));
    expect(t.endsWith('#Shorts')).toBe(true);
    expect(t.length).toBeLessThanOrEqual(95);
  });

  it('caption nula → título default', () => {
    expect(buildShortTitle(null)).toBe('Novo vídeo #Shorts');
  });
});

describe('buildShortDescription (descrição do YouTube Short)', () => {
  it('legenda completa + "\\n\\n#Shorts" no fim', () => {
    expect(buildShortDescription('Hook.\n\n#ia #dev')).toBe(
      'Hook.\n\n#ia #dev\n\n#Shorts',
    );
  });

  it('corta no teto de 4900 chars da API', () => {
    const out = buildShortDescription('x'.repeat(6000));
    expect(out.length).toBe(4900);
  });
});

describe('previewCaptionForPlatform (espelho do dispatcher)', () => {
  // Publicação realista: caption multi-parágrafo + bloco de hashtags do IG —
  // o formato que o enqueue-content grava no banco.
  const caption =
    'IA que edita vídeo sozinha? Testei.\n\nO resultado me surpreendeu — corte, legenda e trilha em 2 minutos.\n\nSalva esse post e me segue pra mais testes de IA.';
  const hashtags = '#ia #automacao #conteudo';

  it('instagram → caption + "\\n\\n" + hashtags (cross-post cru)', () => {
    expect(previewCaptionForPlatform('instagram', caption, hashtags)).toEqual({
      kind: 'single',
      text: `${caption}\n\n${hashtags}`,
    });
  });

  it('threads → hook + CTA, SEM hashtags e SEM o miolo', () => {
    expect(previewCaptionForPlatform('threads', caption, hashtags)).toEqual({
      kind: 'single',
      text: 'IA que edita vídeo sozinha? Testei.\n\nSalva esse post e me segue pra mais testes de IA.',
    });
  });

  it('youtube → título da 1ª linha da legenda COMPLETA + descrição com #Shorts', () => {
    const out = previewCaptionForPlatform('youtube', caption, hashtags);
    expect(out).toEqual({
      kind: 'youtube',
      title: 'IA que edita vídeo sozinha? Testei. #Shorts',
      description: `${caption}\n\n${hashtags}\n\n#Shorts`,
    });
  });

  it('redes sem publicador automático → null (nunca inventa formato)', () => {
    expect(previewCaptionForPlatform('tiktok', caption, hashtags)).toBeNull();
    expect(previewCaptionForPlatform('linkedin', caption, hashtags)).toBeNull();
    expect(previewCaptionForPlatform('kwai', caption, hashtags)).toBeNull();
  });
});

// ── M-139 — espelho do sanitize + corte por BYTES do YouTube (mudam JUNTOS
// com src/publish/youtube-client.ts; mesmos fixtures de platforms.test.ts) ──
describe('espelho YouTube M-139 (sanitize + bytes)', () => {
  it("título sanitiza '<' e '>' (a API rejeita)", () => {
    expect(buildShortTitle('<Gemini 3> chegou')).toBe("'Gemini 3' chegou #Shorts");
  });

  it('descrição corta por BYTES, não por chars (acento = 2 bytes)', () => {
    const heavy = 'ç'.repeat(2500); // 5000 bytes — o corte por chars deixava passar
    const out = buildShortDescription(heavy);
    expect(new TextEncoder().encode(out).length).toBeLessThanOrEqual(4900);
    expect(out.endsWith('\n\n#Shorts')).toBe(true);
  });

  it('descrição curta passa intacta com o sufixo', () => {
    expect(buildShortDescription('legenda curta')).toBe('legenda curta\n\n#Shorts');
  });
});

describe('M-233 — teto de 5 hashtags na prévia (espelho do motor)', () => {
  it('corta o bloco para 5 hashtags', () => {
    const out = buildFullCaption('legenda', '#a #b #c #d #e #f #g #h');
    expect(out).toBe('legenda\n\n#a #b #c #d #e');
  });

  it('hashtags do corpo consomem vagas do bloco', () => {
    const out = buildFullCaption('olha #ia e #dev', '#a #b #c #d #e');
    expect(out).toBe('olha #ia e #dev\n\n#a #b #c');
  });

  it('corpo com 5+ hashtags some com o bloco e fica intacto', () => {
    const out = buildFullCaption('#1 #2 #3 #4 #5', '#a #b');
    expect(out).toBe('#1 #2 #3 #4 #5');
  });

  it('até 5 hashtags passam sem mudança', () => {
    expect(buildFullCaption('x', '#a #b #c')).toBe('x\n\n#a #b #c');
  });
});
