import { describe, expect, it } from 'vitest';
import {
  JANELA_LIGADO_HORAS,
  TEXTOS,
  roboLigado,
  calcularRoi,
  compararComAnteriores,
  ehOutlier,
  ganhoEmDias,
  mediana,
  metaDaSemana,
  proximaVaga,
  razao,
  receitaPorMil,
  ritmoDaMeta,
  semanasAte,
  sinalPrecoce,
  somarSeguidores,
  type RetratoPost,
} from '@/lib/painel-dono/calculos';

// ============================================================
// P-0010 — as contas puras do painel do dono (spec §7, item 2).
// ============================================================

const dia = (n: number) => new Date(Date.UTC(2026, 10, 1 + n, 15));
let seq = 0;
function retrato(over: Partial<RetratoPost> & { n: number }): RetratoPost {
  seq++;
  return {
    publicationId: `p${seq}`,
    platform: 'instagram',
    format: 'reel',
    publishedAt: dia(over.n),
    views: 100,
    reach: 100,
    ...over,
  };
}
const serieDe = (n: number, over: Partial<RetratoPost> = {}) =>
  Array.from({ length: n }, (_, i) => retrato({ n: i, ...over }));

describe('mediana', () => {
  it('lista vazia = null', () => expect(mediana([])).toBeNull());
  it('ímpar', () => expect(mediana([5, 1, 3])).toBe(3));
  it('par', () => expect(mediana([4, 1, 3, 2])).toBe(2.5));
  it('ignora não finitos', () => expect(mediana([NaN, Infinity, 2])).toBe(2));
});

describe('razao', () => {
  it('denominador 0 ou ausente = null, nunca Infinity/NaN', () => {
    expect(razao(5, 0)).toBeNull();
    expect(razao(5, null)).toBeNull();
    expect(razao(null, 5)).toBeNull();
    expect(razao(1, 4)).toBe(0.25);
  });
});

describe('D5 ROI', () => {
  it('sem receita: não se calcula', () => {
    expect(calcularRoi(null, 100).estado).toBe('nao_se_calcula');
  });
  it('sem custo: não se calcula', () => {
    expect(calcularRoi(100, null).estado).toBe('nao_se_calcula');
  });
  it('custo 0 e receita positiva: não se calcula (nunca infinito)', () => {
    const r = calcularRoi(500, 0);
    expect(r.estado).toBe('nao_se_calcula');
    expect(JSON.stringify(r)).not.toMatch(/Infinity|NaN/);
  });
  it('com os dois: (receita − custo) ÷ custo', () => {
    expect(calcularRoi(300, 100)).toEqual({ estado: 'com_dado', valor: 2 });
  });
});

describe('D6 receita por mil', () => {
  it('sem receita: não se calcula, mesmo com visualizações', () => {
    expect(receitaPorMil(null, 50_000).estado).toBe('nao_se_calcula');
  });
  it('sem visualizações: não se calcula', () => {
    expect(receitaPorMil(10, 0).estado).toBe('nao_se_calcula');
  });
  it('com os dois', () => {
    expect(receitaPorMil(10, 5000)).toEqual({ estado: 'com_dado', valor: 2 });
  });
});

describe('D9 outlier', () => {
  it('menos de 5 anteriores na rede: sem base', () => {
    const base = serieDe(4);
    const alvo = retrato({ n: 10, views: 5000 });
    const c = compararComAnteriores(alvo, [...base, alvo]);
    expect(c.base).toBe('sem_base');
    expect(ehOutlier(c)).toBe(false);
  });

  it('de 5 a 9 do mesmo formato: usa a rede inteira', () => {
    const doFormato = serieDe(6);
    const outros = serieDe(6, { format: 'image', views: 50 });
    const alvo = retrato({ n: 20, views: 1000 });
    const c = compararComAnteriores(alvo, [...doFormato, ...outros, alvo]);
    expect(c.base).toBe('rede');
    expect(c.n).toBe(12);
  });

  it('10 ou mais do mesmo formato: usa o formato', () => {
    const doFormato = serieDe(10);
    const alvo = retrato({ n: 20, views: 1000 });
    const c = compararComAnteriores(alvo, [...doFormato, alvo]);
    expect(c.base).toBe('formato');
    expect(c.multiplo).toBe(10);
    expect(ehOutlier(c)).toBe(true);
  });

  it('3x a mediana mas abaixo de 300 não é outlier', () => {
    const base = serieDe(10, { views: 50 });
    const alvo = retrato({ n: 20, views: 200 });
    const c = compararComAnteriores(alvo, [...base, alvo]);
    expect(c.multiplo).toBe(4);
    expect(ehOutlier(c)).toBe(false);
  });

  it('carrossel usa o alcance, não as visualizações', () => {
    const base = serieDe(10, { format: 'carousel', views: 10_000, reach: 100 });
    const alvo = retrato({ n: 20, format: 'carousel', views: 10_000, reach: 400 });
    const c = compararComAnteriores(alvo, [...base, alvo]);
    expect(c.valor).toBe(400);
    expect(c.multiplo).toBe(4);
    expect(ehOutlier(c)).toBe(true);
  });

  it('só conta anteriores da mesma rede', () => {
    const outraRede = serieDe(10, { platform: 'youtube' });
    const alvo = retrato({ n: 20 });
    expect(compararComAnteriores(alvo, [...outraRede, alvo]).base).toBe('sem_base');
  });

  it('meta da semana: sim, não, parcial e sem dado', () => {
    const base = serieDe(10);
    const alto = compararComAnteriores(retrato({ n: 20, views: 1000 }), base);
    const normal = compararComAnteriores(retrato({ n: 20, views: 100 }), base);
    const semBase = compararComAnteriores(retrato({ n: 20, platform: 'threads' }), base);
    expect(metaDaSemana([alto, normal])).toBe('sim');
    expect(metaDaSemana([normal])).toBe('nao');
    expect(metaDaSemana([normal, semBase])).toBe('parcial');
    expect(metaDaSemana([])).toBe('sem_dado');
  });
});

describe('A4 sinal precoce', () => {
  it('a partir de 2x: sinal precoce', () => {
    const base = serieDe(10);
    expect(sinalPrecoce(compararComAnteriores(retrato({ n: 20, views: 200 }), base))).toBe('sinal_precoce');
    expect(sinalPrecoce(compararComAnteriores(retrato({ n: 20, views: 199 }), base))).toBe('normal');
    expect(sinalPrecoce(compararComAnteriores(retrato({ n: 20, views: 50 }), base))).toBe('risco');
  });
  it('sem base: sem base', () => {
    expect(sinalPrecoce(compararComAnteriores(retrato({ n: 1 }), []))).toBe('sem_base');
  });
});

describe('D8 seguidores', () => {
  it('uma rede sem retrato: parcial, lista a rede e usa o texto do YouTube', () => {
    const s = somarSeguidores([
      { rede: 'Instagram', ultimo: 102 },
      { rede: 'Threads', ultimo: 6 },
      { rede: 'YouTube', ultimo: null },
    ]);
    expect(s).toEqual({ estado: 'parcial', total: 108, faltam: ['YouTube'], rotulo: TEXTOS.somaSemYoutube });
  });
  it('outra rede faltando: rótulo genérico com a rede', () => {
    const s = somarSeguidores([
      { rede: 'Instagram', ultimo: 10 },
      { rede: 'Threads', ultimo: null },
    ]);
    expect(s.rotulo).toBe('soma parcial: sem Threads');
  });
  it('todas com retrato: com dado', () => {
    expect(somarSeguidores([{ rede: 'Instagram', ultimo: 3 }]).estado).toBe('com_dado');
  });
  it('nenhuma: sem dado', () => {
    expect(somarSeguidores([{ rede: 'YouTube', ultimo: null }]).total).toBeNull();
  });
  it('ganho de 7 d sem o retrato de 7 dias atrás: sem dado (null)', () => {
    expect(
      ganhoEmDias([
        { capturedDate: '2026-12-01', followers: 90 },
        { capturedDate: '2026-12-07', followers: 102 },
      ]),
    ).toBeNull();
  });
  it('ganho de 7 d com o retrato', () => {
    expect(
      ganhoEmDias([
        { capturedDate: '2026-11-30', followers: 90 },
        { capturedDate: '2026-12-07', followers: 102 },
      ]),
    ).toBe(12);
  });
});

describe('D7 ritmo e projeção', () => {
  it('semanas que faltam = 0 não quebra', () => {
    const r = ritmoDaMeta(108, 5000, 0, 10);
    expect(r.ritmoNecessario).toBeNull();
    expect(r.projecao).toBe(108);
    expect(Number.isFinite(r.progresso)).toBe(true);
  });
  it('meta batida com prazo acabado: ritmo 0', () => {
    expect(ritmoDaMeta(6000, 5000, 0, null).ritmoNecessario).toBe(0);
  });
  it('ritmo necessário e projeção', () => {
    const r = ritmoDaMeta(1000, 5000, 10, 50);
    expect(r.ritmoNecessario).toBe(400);
    expect(r.projecao).toBe(1500);
    expect(r.progresso).toBe(0.2);
  });
  it('sem ritmo das últimas 4 semanas: projeção null', () => {
    expect(ritmoDaMeta(1000, 5000, 10, null).projecao).toBeNull();
  });
  it('semanas até o prazo nunca é negativo', () => {
    expect(semanasAte('2027-03-03', new Date('2028-01-01T00:00:00Z'))).toBe(0);
    expect(semanasAte('2027-03-03', new Date('2026-12-06T12:00:00Z'))).toBeGreaterThan(12);
  });
});

describe('A1 ligado (janela de 6 h)', () => {
  const agora = new Date('2026-12-07T01:05:00Z');
  it('rodada há 2h04: ligado (com a janela antiga de 2 h ficava parado)', () => {
    expect(roboLigado(true, '2026-12-06T23:01:00Z', agora)).toBe(true);
  });
  it('rodada há exatamente 6 h: ligado; há 6h01: parado', () => {
    expect(roboLigado(true, '2026-12-06T19:05:00Z', agora)).toBe(true);
    expect(roboLigado(true, '2026-12-06T19:04:00Z', agora)).toBe(false);
  });
  it('sem conta ativa ou sem rodada: parado', () => {
    expect(roboLigado(false, '2026-12-07T01:00:00Z', agora)).toBe(false);
    expect(roboLigado(true, null, agora)).toBe(false);
    expect(roboLigado(true, 'data ruim', agora)).toBe(false);
  });
  it('a janela é 6 h', () => expect(JANELA_LIGADO_HORAS).toBe(6));
});

describe('A1 próxima vaga da grade', () => {
  it('sábado → a próxima é segunda', () => {
    // 05/12/2026 é sábado; 15h UTC = 12h BRT.
    const v = proximaVaga({ seg: 'carrossel_do_zero', ter: 'reel_demo' }, new Date('2026-12-05T15:00:00Z'));
    expect(v).toEqual({ dia: 'seg', vaga: 'carrossel_do_zero', emDias: 2 });
  });
  it('grade v1.3 (P-0009/T-25): o dia com lista mostra as vagas juntas', () => {
    const v = proximaVaga({ seg: ['do_zero@08:00', 'demo@10:30'] }, new Date('2026-12-05T15:00:00Z'));
    expect(v).toEqual({ dia: 'seg', vaga: 'do_zero@08:00 + demo@10:30', emDias: 2 });
  });
  it('grade vazia ou ausente: null', () => {
    expect(proximaVaga({}, new Date())).toBeNull();
    expect(proximaVaga(null, new Date())).toBeNull();
  });
});
