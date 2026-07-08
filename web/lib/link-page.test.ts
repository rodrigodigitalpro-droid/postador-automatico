import { describe, it, expect } from 'vitest';
import {
  captionToTitle,
  normalizeUrlForMatch,
  publicLinkPageUrl,
} from './link-page-format';

// ============================================================
// M-114 #link-page — testes da lógica PURA da página de links.
// Só as funções sem I/O (captionToTitle, normalizeUrlForMatch): são as que têm
// ramos e regras de honestidade/truncamento que precisam ficar estáveis.
// ============================================================

describe('captionToTitle', () => {
  it('usa a 1ª frase do caption', () => {
    expect(captionToTitle('Como dobrar seu alcance. Passo a passo aqui.')).toBe(
      'Como dobrar seu alcance',
    );
  });

  it('corta na 1ª quebra de linha', () => {
    expect(captionToTitle('Título forte\nresto do corpo do post')).toBe('Título forte');
  });

  it('trunca frases longas com reticências sem cortar palavra no meio', () => {
    const long =
      'Esse é um caption bem longo que ultrapassa em muito o limite de sessenta caracteres definido';
    const out = captionToTitle(long);
    expect(out.endsWith('…')).toBe(true);
    // sem o reticências, o corpo cabe no limite
    expect(out.length).toBeLessThanOrEqual(61);
    expect(out).not.toContain('  ');
  });

  it('remove hashtags de borda ao derivar o título', () => {
    expect(captionToTitle('#ia #dev Ferramenta nova pra automatizar posts')).toBe(
      'Ferramenta nova pra automatizar posts',
    );
  });

  it('cai no fallback honesto quando o caption é vazio ou nulo', () => {
    expect(captionToTitle('')).toBe('Ver publicação');
    expect(captionToTitle(null)).toBe('Ver publicação');
    expect(captionToTitle(undefined)).toBe('Ver publicação');
    expect(captionToTitle('   ')).toBe('Ver publicação');
  });

  it('não fabrica reticências quando a frase já cabe', () => {
    const out = captionToTitle('Frase curta.');
    expect(out).toBe('Frase curta');
    expect(out).not.toContain('…');
  });
});

describe('normalizeUrlForMatch', () => {
  it('ignora UTMs e barra final ao comparar o destino da oferta', () => {
    const dest = 'https://minhaoferta.com/vendas';
    const tracked = 'https://minhaoferta.com/vendas/?utm_source=ig&utm_medium=bio';
    expect(normalizeUrlForMatch(tracked)).toBe(normalizeUrlForMatch(dest));
  });

  it('é case-insensitive no host/caminho', () => {
    expect(normalizeUrlForMatch('https://Exemplo.com/Oferta')).toBe(
      normalizeUrlForMatch('https://exemplo.com/oferta'),
    );
  });

  it('distingue caminhos diferentes', () => {
    expect(normalizeUrlForMatch('https://x.com/a')).not.toBe(
      normalizeUrlForMatch('https://x.com/b'),
    );
  });

  it('não quebra com string não-URL (fallback trim/lowercase)', () => {
    expect(normalizeUrlForMatch('  NÃO-É-URL  ')).toBe('não-é-url');
  });
});

// ============================================================
// M-114 #controle-de-marca — URL pública da página de links (/links/{handle})
// mostrada no card de social selling. Lógica pura (sem I/O).
// ============================================================
describe('publicLinkPageUrl', () => {
  it('monta a URL pública com base + handle', () => {
    expect(publicLinkPageUrl('joana.ia', 'https://app.postador.com')).toBe(
      'https://app.postador.com/links/joana.ia',
    );
  });

  it('tira a barra final da base', () => {
    expect(publicLinkPageUrl('joana.ia', 'https://app.postador.com/')).toBe(
      'https://app.postador.com/links/joana.ia',
    );
  });

  it('remove o @ do handle', () => {
    expect(publicLinkPageUrl('@joana.ia', 'https://app.postador.com')).toBe(
      'https://app.postador.com/links/joana.ia',
    );
  });

  it('cai no localhost quando a base está vazia', () => {
    expect(publicLinkPageUrl('joana.ia', '')).toBe(
      'http://localhost:3000/links/joana.ia',
    );
  });

  it('devolve null sem handle (conta sem username salvo)', () => {
    expect(publicLinkPageUrl(null, 'https://app.postador.com')).toBeNull();
    expect(publicLinkPageUrl('', 'https://app.postador.com')).toBeNull();
    expect(publicLinkPageUrl('   ', 'https://app.postador.com')).toBeNull();
  });
});
