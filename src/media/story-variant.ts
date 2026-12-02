// src/media/story-variant.ts
//
// M-204 — VARIANTE DE STORY PARA REEL ACIMA DE 60 SEGUNDOS.
//
// CASO REAL (09/08/2026): o fundador perguntou por que uma publicação do
// Instagram tinha saído sem Story. O alvo `instagram_story` estava lá (o M-199
// funcionou) mas falhou com "Container de Story ... falhou com status: ERROR".
// Baixei os três reels do dia e comparei com ffprobe: idênticos em codec,
// resolução, fps e áudio — só a DURAÇÃO diferia. O que falhou tinha 66,97s;
// os que publicaram, 28,9s e 15,9s.
//
// O limite oficial do Story é 60s ("60 seconds maximum, 3 seconds minimum" na
// referência do POST /{ig-user-id}/media, verificada em 09/08/2026); Reels vai
// a 15min. O MESMO arquivo passa como Reel e é recusado como Story.
//
// ── O QUE TORNA ESTE BUG CONSTRANGEDOR ────────────────────────────────────
// O M-199 JÁ SABIA DISSO. Criou `STORY_MAX_SECONDS = 60`, escreveu o guard em
// multi-publisher.ts e um teste. E então documentou, em publish-approved-core:
//   "Ausente = publica e deixa a API decidir: não existe coluna pra isso hoje
//    e criar uma custaria migration para um caso que quase não ocorre (os
//    reels medidos ficam entre 32s e 55s)."
// A coluna nunca foi criada, `pub.durationSeconds` é sempre undefined, e o
// `if (dur !== null && ...)` NUNCA foi verdadeiro uma vez sequer. O guard era
// decoração. E a premissa estava errada: medindo o histórico real, os reels
// vão de 10s a 93s e ~1 em 4 estoura o teto.
// O teste passava porque testava a constante e durações abaixo de 60 — nunca
// o caminho real (duração ausente). Ver a doutrina do M-199b: regra que não
// falha quando violada é decoração.
//
// ── POR QUE CORTAR EM VEZ DE PULAR ────────────────────────────────────────
// Mandato do fundador (09/08): "pode deixar como padrão pra cortar o reel em
// 59s caso necessário" + "não tem como deixar uma CTA junto ao story cortado
// como 'assista ao reel completo no feed'?".
//
// A pergunta anterior dele foi se dava para publicar aquele Story que leva ao
// Reel num toque. NÃO DÁ pela API: os únicos parâmetros de STORIES são
// image_url, video_url, media_type, user_tags, access_token e upload_type —
// não existe media_id nem sticker de link. Aquilo é ação da interface do app.
// A CTA queimada é o substituto honesto: diz onde o resto está, sem prometer
// link que não existe (doutrina de CTA honesta do M-71/M-160).
//
// ── O LAYOUT FOI CORRIGIDO OLHANDO OS FRAMES, NÃO O COMANDO ───────────────
// Duas tentativas foram reprovadas antes desta, e as duas "pareciam certas" no
// ffmpeg:
//   1ª — CTA sobreposta ao vídeo: caiu em cima da legenda queimada do reel;
//   2ª — faixa semitransparente mais alta: cortava a legenda ao meio e ainda
//        caía na zona que a UI do Instagram cobre ("Enviar mensagem").
// A versão final ENCOLHE o vídeo para abrir faixa própria, e mantém tudo entre
// os 250px do topo e os 250px da base que o Instagram reserva para a UI dele.
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { readFile, unlink, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import ffmpegLib from "fluent-ffmpeg";
import type { FaixaDoStory } from "./tweet-reel-layout.js";

/**
 * Teto de duração do Story (Meta). Duplicar a constante de multi-publisher.ts
 * seria criar duas verdades — importamos de lá, que é onde o guard vive.
 */
export { STORY_MAX_SECONDS } from "../publish/multi-publisher.js";
import { STORY_MAX_SECONDS as TETO } from "../publish/multi-publisher.js";

/**
 * Alvo do corte. 59s e não 60: a duração que o ffmpeg entrega tem fração de
 * frame de folga e o teto da Meta é inclusive-exclusivo na prática — cortar
 * exatamente em 60,000 já devolveu container ERROR em relatos. 1s de margem
 * custa nada e tira a chance de perder o Story por arredondamento.
 */
export const STORY_TRIM_SECONDS = 59;

/**
 * Texto da chamada queimada no rodapé.
 *
 * M-204b — MUDOU DE "ASSISTA AO REEL COMPLETO NO FEED" PARA ESTE, e a razão
 * é a régua nova: a CTA agora sai em TODO Story, não só nos cortados.
 * "Completo" só era verdade quando o Story mostrava um pedaço; num Story que
 * leva o vídeo inteiro a frase mentia. "POST COMPLETO NO FEED" aponta para o
 * post — que tem legenda, comentários e permanência — e é verdade nos dois
 * casos. Escolhido pelo fundador em 10/08.
 */
export const STORY_CTA_LINES = ["POST COMPLETO", "NO FEED"] as const;

/** O mesmo texto em uma linha — usado em log, doutrina e teste. */
export const STORY_CTA_TEXT = STORY_CTA_LINES.join(" ");

/**
 * ── M-204c — A SOBREPOSIÇÃO É A ESTRATÉGIA, NÃO UM DEFEITO ────────────────
 *
 * A 1ª versão ENCOLHIA o vídeo (810x1440 com moldura) para a CTA não cobrir
 * nada. O fundador olhou e inverteu o objetivo: "o texto que vai no story
 * pode ficar em cima do vídeo atrapalhando a visualização do vídeo mas com o
 * texto intacto pra gerar curiosidade e levar a pessoa pro feed, é uma
 * estratégia".
 *
 * Ele está certo e o meu instinto estava errado. Um Story que mostra tudo
 * confortavelmente não dá motivo nenhum para o espectador sair dele. Cobrir
 * parte do conteúdo é o que cria a lacuna que o feed preenche. O que NÃO pode
 * é o texto sair ilegível — daí a faixa quase opaca por trás dele.
 *
 * O vídeo agora vai em TELA CHEIA (1080x1920, sem pad, sem encolher) e a
 * faixa entra por cima, no terço central-inferior: cobre o começo do conteúdo
 * visual, que é onde a curiosidade mora, e fica longe da UI do Instagram.
 */
/** Geometria do quadro do Story (a mesma do reel — nada é redimensionado). */
const W = 1080;
const H = 1920;
/**
 * Área que a UI do Instagram cobre em cima e embaixo. O TEXTO não pode cair
 * aqui (ficaria ilegível sob os controles) — foi o erro da 2ª tentativa.
 */
const SAFE_TOP = 250;
const SAFE_BOTTOM = H - 250;
/**
 * Faixa da CTA — CENTRADA no eixo do quadro e grande.
 *
 * M-204d — a 1ª sobreposição ficou em y=1020 com 210px de altura e fonte 76.
 * O fundador viu o Story publicado e pediu mais: "o texto pode ser maior e
 * bem no centro pra tampar mais o vídeo e dar mais curiosidade". Faz sentido
 * com a estratégia dele: quanto mais o miolo do vídeo some, maior a lacuna
 * que empurra para o feed. Agora a faixa cobre 400px centrados em H/2 e a
 * fonte é 104.
 */
const CTA_BOX_H = 400;
const CTA_BOX_Y = H / 2 - CTA_BOX_H / 2; // 760 — centro exato do quadro
/** Linha 1 (branca) e linha 2 (destaque roxo do tema). */
const CTA_SIZE = 104;
const CTA_L1_Y = CTA_BOX_Y + 52;
const CTA_L2_Y = CTA_L1_Y + 120;
/**
 * Fundo da faixa — tom Nebula do painel, a 92%. Quase sólido DE PROPÓSITO:
 * o vídeo pode ser tapado, o texto não pode competir com o que passa atrás.
 */
const BG = "0x0B0B14";
const CTA_BOX_ALPHA = 0.92;
/** Cor de destaque da 2ª linha (violeta do tema). */
const CTA_ACCENT = "0x8B5CF6";

/**
 * PURA — este vídeo precisa ser CORTADO para caber no Story?
 *
 * ⚠️ M-204b — ESTA FUNÇÃO MUDOU DE PAPEL. Na 1ª versão ela decidia se a
 * variante era gerada, e a CTA só existia no vídeo cortado. O fundador viu o
 * primeiro Story sair sem chamada nenhuma e apontou o que eu não tinha
 * pensado: se o objetivo é levar gente do Story para o feed, a chamada tem de
 * estar em TODO Story — o corte é acidente do vídeo longo, não a razão da
 * CTA. Agora a variante é SEMPRE gerada (é ela que carrega a CTA) e esta
 * função só responde se, além da CTA, também é preciso cortar.
 *
 * `null`/indefinido devolve false: sem duração conhecida não dá para afirmar
 * que estoura, e cortar por precaução mutilaria um vídeo que talvez coubesse.
 * O guard do publish é a rede de segurança para esse caso.
 */
export function needsTrim(durationSeconds: number | null | undefined): boolean {
  const d = Number(durationSeconds);
  if (!Number.isFinite(d) || d <= 0) return false;
  return d > TETO;
}

/**
 * PURA — o filtro de vídeo do ffmpeg. Exportada porque o layout É a regra de
 * negócio aqui: a posição da faixa decide se a estratégia funciona.
 *
 * Sem fonte devolve string vazia: a variante existe PARA carregar a CTA, e
 * sem texto ela seria uma cópia recodificada do reel — desperdício de compute
 * pelo mesmo resultado. O chamador trata isso devolvendo null.
 *
 * Fase 14 (3a) — `faixa` vem da geometria v2 do tweet-reel (TWEET_REEL_LAYOUT=v2):
 * a faixa fica na parte livre entre o título e a legenda, que desceu para
 * baixo do vídeo — a CTA continua tapando o vídeo, nunca a legenda (o erro da
 * 1ª tentativa do M-204). As linhas guardam a posição relativa da de sempre.
 * Ausente, o filtro é o de sempre.
 */
export function buildStoryFilter(
  fontPath: string | null,
  handle?: string | null,
  faixa?: FaixaDoStory | null
): string {
  if (!fontPath) return "";
  const f = ffEscape(fontPath);
  const boxY = faixa ? faixa.topo : CTA_BOX_Y;
  const boxH = faixa ? faixa.altura : CTA_BOX_H;
  /** Posição dentro da faixa, na proporção da faixa de sempre (400 px). */
  const naFaixa = (yDeSempre: number) =>
    faixa ? boxY + Math.round(((yDeSempre - CTA_BOX_Y) * boxH) / CTA_BOX_H) : yDeSempre;
  const partes = [
    // Faixa quase opaca POR CIMA do vídeo em tela cheia. Ela tapa o começo do
    // conteúdo visual de propósito — é a lacuna que leva ao feed.
    `drawbox=x=0:y=${boxY}:w=${W}:h=${boxH}:color=${BG}@${CTA_BOX_ALPHA}:t=fill`,
    `drawtext=fontfile='${f}':text='${ffEscape(STORY_CTA_LINES[0])}':` +
      `fontcolor=white:fontsize=${CTA_SIZE}:x=(w-text_w)/2:y=${naFaixa(CTA_L1_Y)}`,
    `drawtext=fontfile='${f}':text='${ffEscape(STORY_CTA_LINES[1])}':` +
      `fontcolor=${CTA_ACCENT}:fontsize=${CTA_SIZE}:x=(w-text_w)/2:y=${naFaixa(CTA_L2_Y)}`,
  ];
  if (handle) {
    // M-204d — a assinatura vai DENTRO da faixa. Na 1ª versão ela caía logo
    // abaixo, cinza sobre o vídeo em movimento, e no Story publicado ficou
    // quase ilegível (visível no print que o fundador mandou). O fundo opaco
    // que protege a CTA tem de proteger o @ também.
    partes.push(
      `drawtext=fontfile='${f}':text='${ffEscape(handle)}':` +
        `fontcolor=0x9CA3AF:fontsize=38:x=(w-text_w)/2:y=${naFaixa(CTA_BOX_Y + CTA_BOX_H - 84)}`
    );
  }
  return partes.join(",");
}

/**
 * Escapa o que o parser de filtro do ffmpeg trata como sintaxe. Sem isso um
 * handle com ':' ou um caminho com ':' no Windows (C:\...) quebra o filtro
 * inteiro — e o erro vem como "Invalid argument", que não aponta a causa.
 */
function ffEscape(s: string): string {
  return s.replace(/\\/g, "/").replace(/:/g, "\\:").replace(/'/g, "\\'");
}

/**
 * Onde as fontes .ttf ficam (empacotadas no deploy via additionalFiles).
 * MESMOS candidatos do `embeddedFontsCss` de reel-template.ts — se um dia o
 * empacotamento mudar, os dois têm de mudar juntos. Sem `import.meta` de
 * propósito: o build do motor sai como CommonJS e o tsc recusa (TS1470).
 */
function resolveFontPath(): string | null {
  const candidatos = [
    join(process.cwd(), "src", "python", "fonts"),
    join(process.cwd(), "python", "fonts"),
    join(process.cwd(), "fonts"),
  ];
  for (const dir of candidatos) {
    const p = join(dir, "Inter-Bold.ttf");
    if (existsSync(p)) return p;
  }
  return null;
}

/**
 * Monta a versão do reel que vai para o Story: CTA queimada no rodapé, e
 * corte em {@link STORY_TRIM_SECONDS} quando o vídeo passa do teto de 60s.
 *
 * A CTA sai SEMPRE (M-204b). O corte, só quando `durationSeconds` diz que
 * precisa — vídeo que cabe vai inteiro, com a chamada por baixo.
 *
 * NUNCA lança — mesma doutrina do M-196 (`extractCoverFromVideo`): falha
 * devolve null e o chamador segue. Para vídeo curto isso só custa a CTA (o
 * publish usa o reel original); para vídeo longo o guard de 60s do publish
 * impede que ele vá para a Meta assim mesmo. Story é acréscimo: não pode
 * derrubar um reel pronto que já vai para cinco redes.
 *
 * @param videoBuffer     o MP4 do reel montado
 * @param handle          @ da conta, escrito abaixo da CTA (opcional)
 * @param durationSeconds duração medida; decide se corta
 * @param faixa           fase 14 (3a): a faixa da CTA na geometria v2 (opcional)
 */
export async function buildStoryVariant(
  videoBuffer: Buffer,
  handle?: string | null,
  durationSeconds?: number | null,
  faixa?: FaixaDoStory | null
): Promise<Buffer | null> {
  const id = randomUUID();
  const inPath = join(tmpdir(), `story-in-${id}.mp4`);
  const outPath = join(tmpdir(), `story-out-${id}.mp4`);
  try {
    await writeFile(inPath, videoBuffer);
    const fonte = resolveFontPath();
    if (!fonte) {
      // Sem fonte a variante não tem propósito: ela existe PARA carregar a
      // CTA. Devolver null faz o publish usar o reel original, que é o mesmo
      // resultado sem gastar um render inteiro à toa.
      console.warn(
        "[story-variant] M-204b: Inter-Bold.ttf não encontrada — sem CTA, o Story usa o reel original"
      );
      return null;
    }
    const cortar = needsTrim(durationSeconds);

    await new Promise<void>((resolve, reject) => {
      const cmd = ffmpegLib(inPath);
      if (cortar) cmd.duration(STORY_TRIM_SECONDS);
      cmd
        .videoFilters(buildStoryFilter(fonte, handle, faixa))
        // A CTA obriga a recodificar o vídeo (drawtext não sobrevive a
        // -c copy). O áudio é copiado — não há motivo para recodificar.
        // Medido em 09/08: ~32s para um reel de 67s. Desde o M-204b roda em
        // TODO post (3/dia), não em 1 de 4 — ~2min/dia de compute, que segue
        // irrelevante frente ao teto de $5/mês do Trigger free.
        .videoCodec("libx264")
        .outputOptions(["-preset", "veryfast", "-crf", "23", "-movflags", "+faststart"])
        .audioCodec("copy")
        .output(outPath)
        .on("end", () => resolve())
        .on("error", (err) => reject(new Error(`ffmpeg story: ${err.message}`)))
        .run();
    });

    const mp4 = await readFile(outPath);
    return mp4.length > 0 ? mp4 : null;
  } catch (err) {
    console.warn(
      `[story-variant] M-204: variante de Story não gerada (vídeo curto → Story usa o reel original; ` +
        `vídeo acima de 60s → Story pulado pelo guard) — ${
          err instanceof Error ? err.message : String(err)
        }`
    );
    return null;
  } finally {
    for (const p of [inPath, outPath]) {
      await unlink(p).catch(() => {});
    }
  }
}
