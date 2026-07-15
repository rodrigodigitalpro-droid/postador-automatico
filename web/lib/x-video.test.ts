// M-123 — testes do resolvedor de vídeo do X (parse puro + resolve com fetch
// mockado; nunca toca a rede).
import { describe, it, expect, vi, afterEach } from 'vitest';
import { parseXStatusUrl, resolveXVideo } from './x-video';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('parseXStatusUrl (M-123)', () => {
  it('extrai o id de x.com e twitter.com (com e sem sufixos)', () => {
    expect(parseXStatusUrl('https://x.com/OpenAI/status/1811234567890123456')).toBe(
      '1811234567890123456',
    );
    expect(
      parseXStatusUrl('https://twitter.com/user_a/status/123456789?s=20&t=abc'),
    ).toBe('123456789');
    expect(parseXStatusUrl('https://x.com/i/status/987654321/video/1')).toBe(
      '987654321',
    );
  });

  it('aceita os espelhos de embed (fxtwitter/vxtwitter/fixupx)', () => {
    expect(parseXStatusUrl('https://fxtwitter.com/user/status/111222333')).toBe(
      '111222333',
    );
    expect(parseXStatusUrl('https://vxtwitter.com/user/status/111222333')).toBe(
      '111222333',
    );
  });

  it('rejeita o que não é post do X', () => {
    expect(parseXStatusUrl('https://www.instagram.com/p/DaWB0Hcho9X/')).toBeNull();
    expect(parseXStatusUrl('https://www.youtube.com/watch?v=abc123def45')).toBeNull();
    expect(parseXStatusUrl('https://x.com/OpenAI')).toBeNull(); // perfil, não post
    expect(parseXStatusUrl('lixo não-url')).toBeNull();
    // domínio que só TERMINA parecido não passa (anti-confusão de host)
    expect(parseXStatusUrl('https://notx.com/user/status/123456789')).toBeNull();
  });
});

describe('resolveXVideo (M-123 — fetch mockado)', () => {
  const tweetJson = (over: Record<string, unknown> = {}) => ({
    code: 200,
    tweet: {
      text: 'Kling 3.0 acabou de mudar o jogo dos vídeos por IA',
      views: 2400000,
      author: { screen_name: 'apuntoai', name: 'A Punto AI' },
      media: {
        videos: [
          {
            url: 'https://video.twimg.com/ext_tw_video/1811/pu/vid/720x1280/abc.mp4',
            thumbnail_url: 'https://pbs.twimg.com/ext_tw_video_thumb/1811/pu/img/x.jpg',
            type: 'video',
          },
        ],
      },
      ...over,
    },
  });

  it('resolve MP4 do CDN oficial + texto + autor + views', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify(tweetJson()), { status: 200 })),
    );
    const out = await resolveXVideo('https://x.com/apuntoai/status/1811000000000000000');
    expect(out).not.toBeNull();
    expect(out!.videoUrl).toContain('video.twimg.com');
    expect(out!.author).toBe('@apuntoai');
    expect(out!.views).toBe(2400000);
    expect(out!.text).toContain('Kling 3.0');
  });

  it('rejeita MP4 fora do CDN oficial (anti-SSRF)', async () => {
    const bad = tweetJson();
    (bad.tweet.media!.videos![0] as { url: string }).url =
      'https://malicioso.example.com/video.mp4';
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify(bad), { status: 200 })),
    );
    expect(await resolveXVideo('https://x.com/a/status/123456789')).toBeNull();
  });

  it('QUOTE-TWEET: vídeo no tweet citado é resolvido (M-132 — caso Higgsfield)', async () => {
    const quote = tweetJson();
    // Tweet de fora: só texto/comentário, SEM mídia; o vídeo vive no citado.
    const outer = {
      code: 200,
      tweet: {
        text: 'Our Chief Motion Designer built this feature for himself first.',
        views: 53196,
        author: { screen_name: 'higgsfield_ai', name: 'Higgsfield AI' },
        media: {},
        quote: quote.tweet,
      },
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify(outer), { status: 200 })),
    );
    const out = await resolveXVideo('https://x.com/i/status/2077060205603639759');
    expect(out).not.toBeNull();
    expect(out!.videoUrl).toContain('video.twimg.com');
    // Contexto/autoria vêm do tweet DE FORA (o comentário é a notícia).
    expect(out!.author).toBe('@higgsfield_ai');
    expect(out!.text).toContain('Chief Motion Designer');
    // M-134 — o texto do CITADO também entra (é ele que nomeia a feature;
    // sem isso a frase/legenda saem genéricas: "construiu uma função").
    expect(out!.text).toContain('[post citado]');
    expect(out!.text).toContain('Kling 3.0');
    expect(out!.views).toBe(53196);
  });

  it('M-134: sem quote, o texto é só o de fora (comportamento de sempre)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify(tweetJson()), { status: 200 })),
    );
    const out = await resolveXVideo('https://x.com/a/status/123456789');
    expect(out!.text).toBe('Kling 3.0 acabou de mudar o jogo dos vídeos por IA');
    expect(out!.text).not.toContain('[post citado]');
  });

  it('tweet sem vídeo → null (parqueia)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify(tweetJson({ media: {} })), { status: 200 }),
      ),
    );
    expect(await resolveXVideo('https://x.com/a/status/123456789')).toBeNull();
  });

  it('erro de rede/HTTP → null (falha graciosa, nunca lança)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('rede caiu');
      }),
    );
    expect(await resolveXVideo('https://x.com/a/status/123456789')).toBeNull();

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('nope', { status: 404 })),
    );
    expect(await resolveXVideo('https://x.com/a/status/123456789')).toBeNull();
  });

  it('link que não é do X → null sem nem chamar a rede', async () => {
    const spy = vi.fn();
    vi.stubGlobal('fetch', spy);
    expect(await resolveXVideo('https://www.instagram.com/p/abc/')).toBeNull();
    expect(spy).not.toHaveBeenCalled();
  });
});
