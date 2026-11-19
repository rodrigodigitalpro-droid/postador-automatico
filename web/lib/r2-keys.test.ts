import { describe, expect, it } from 'vitest';
import { publicationMediaUrls, r2KeysFromUrls } from './r2-keys';

const D = 'media.exemplo.com';

describe('W-53 — r2KeysFromUrls', () => {
  it('extrai a chave de URLs do domínio público do R2', () => {
    expect(
      r2KeysFromUrls(
        [`https://${D}/cliente/2026-04-13/abc.png`, `https://${D}/uploads/u1/x.mp4`],
        D,
      ),
    ).toEqual(['cliente/2026-04-13/abc.png', 'uploads/u1/x.mp4']);
  });

  it('descarta outros hosts (inclusive subdomínio parecido) e http', () => {
    expect(
      r2KeysFromUrls(
        [
          'https://cdn.pixabay.com/a.mp4',
          `https://evil.${D}/a.png`,
          `https://${D}.evil.com/a.png`,
          `http://${D}/a.png`,
        ],
        D,
      ),
    ).toEqual([]);
  });

  it('descarta path traversal, query, fragment, porta e credenciais', () => {
    expect(
      r2KeysFromUrls(
        [
          `https://${D}/uploads/u1/%2e%2e/u2/x.mp4`,
          `https://${D}/uploads/u1/..%2Fu2/x.mp4`,
          `https://${D}/uploads//x.mp4`,
          `https://${D}/uploads/u1%5Cx.mp4`,
          `https://${D}/a.png?x=1`,
          `https://${D}/a.png#f`,
          `https://${D}:8443/a.png`,
          `https://user:pw@${D}/a.png`,
          `https://${D}/`,
        ],
        D,
      ),
    ).toEqual([]);
  });

  it('nunca devolve chaves da biblioteca compartilhada (music/)', () => {
    expect(r2KeysFromUrls([`https://${D}/music/calmo/t.mp3`], D)).toEqual([]);
  });

  it('ignora null/vazio/lixo, deduplica e sem domínio devolve vazio', () => {
    expect(
      r2KeysFromUrls([null, undefined, '', 'não é url', `https://${D}/a.png`, `https://${D}/a.png`], D),
    ).toEqual(['a.png']);
    expect(r2KeysFromUrls([`https://${D}/a.png`], '')).toEqual([]);
    expect(r2KeysFromUrls([`https://${D}/a.png`], undefined)).toEqual([]);
  });

  it('host comparado sem diferenciar maiúsculas', () => {
    expect(r2KeysFromUrls([`https://MEDIA.Exemplo.com/a.png`], 'media.exemplo.com')).toEqual(['a.png']);
  });
});

describe('W-53 — publicationMediaUrls', () => {
  it('junta mediaUrl, mediaUrlNoMusic, coverUrl e o array JSON de mediaUrls', () => {
    expect(
      publicationMediaUrls({
        mediaUrl: 'a',
        mediaUrlNoMusic: 'b',
        coverUrl: 'c',
        mediaUrls: JSON.stringify(['d', 'e', 3, null]),
      }),
    ).toEqual(['a', 'b', 'c', 'd', 'e']);
  });

  it('mediaUrls malformado ou nulos = ignora', () => {
    expect(publicationMediaUrls({ mediaUrl: null, mediaUrls: '{oops' })).toEqual([]);
    expect(publicationMediaUrls({ mediaUrls: '{"a":1}' })).toEqual([]);
  });
});
