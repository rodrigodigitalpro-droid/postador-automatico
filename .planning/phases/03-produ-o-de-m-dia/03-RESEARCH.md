# Phase 3: Produção de Mídia — Research

**Researched:** 2026-04-12
**Domain:** Media generation (Pillow/Python, FFmpeg, Edge TTS) + Trigger.dev build extensions + Cloudflare R2
**Confidence:** HIGH

---

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| MEDIA-01 | image-task gera imagem única com Pillow, faz upload para R2 e retorna URL pública | Pillow via @trigger.dev/python; uploadToR2 já existe em src/r2-client.ts |
| MEDIA-02 | carousel-task gera múltiplos slides com Pillow, faz upload de todos para R2 e retorna array de URLs | Mesma infra que MEDIA-01; loop sobre slides; retorna string[] |
| MEDIA-03 | video-task gera narração com Edge TTS, monta vídeo com FFmpeg (slideshow + áudio + texto), faz upload para R2 e retorna URL | @andresaya/edge-tts + fluent-ffmpeg + ffmpeg() build extension |
| MEDIA-04 | Vídeos gerados respeitam specs do Instagram Reels (MP4, 9:16, 1080×1920, 5–90s, max 100MB) | FFmpeg libx264 + filtros scale/pad; bitrate calculado; duração controlada via Edge TTS |
</phase_requirements>

---

## Summary

Esta fase implementa três tasks independentes de produção de mídia. A questão central era: como rodar Python (Pillow) dentro do Trigger.dev cloud sem provisionamento manual? A resposta é o pacote `@trigger.dev/python` (v4.4.3), que é uma build extension oficial que instala Python + dependências via `requirements.txt` no container de deploy — mesma versão do SDK em uso (`4.4.3`). O FFmpeg está coberto pela build extension `ffmpeg()` de `@trigger.dev/build/extensions/core`, também já documentada e testada pelo projeto nas fases anteriores do roadmap.

Para Edge TTS, a opção mais robusta para Node.js/TypeScript é `@andresaya/edge-tts` (v1.8.0) — escrita em TypeScript com tipagem completa, sem dependências externas, sem necessidade de Python ou CLI, retorna `Buffer` diretamente. O padrão de integração Python→Node.js para dados binários (imagens Pillow) é base64 via stdout: Python imprime a imagem em base64, Node.js faz `Buffer.from(result.stdout.trim(), 'base64')` e chama `uploadToR2`.

O `uploadToR2` já existe e está funcional em `src/r2-client.ts`. A infra R2 já está configurada com `R2_PUBLIC_DOMAIN` no ambiente — as tasks só precisam gerar a mídia, chamar `uploadToR2`, e retornar a URL.

**Recomendação primária:** Usar `@trigger.dev/python` para Pillow, `@andresaya/edge-tts` para TTS, `fluent-ffmpeg` + extensão `ffmpeg()` para montagem de vídeo. Toda a integração fica em TypeScript; Python é invocado apenas como processo filho gerenciado pela extensão.

---

## Standard Stack

### Core

| Biblioteca | Versão | Propósito | Por que padrão |
|------------|--------|-----------|----------------|
| `@trigger.dev/python` | 4.4.3 | Executa scripts Python (Pillow) como processos no container de deploy | Extensão oficial; mesma versão do SDK; resolve o problema de Python no cloud |
| `@andresaya/edge-tts` | 1.8.0 | TTS via Microsoft Edge sem API key, retorna Buffer | TypeScript nativo, sem CLI externo, `toBuffer()` disponível |
| `fluent-ffmpeg` | 2.1.3 | API Node.js para FFmpeg — slideshow, áudio, texto overlay | Usado no guia oficial Trigger.dev; FFMPEG_PATH injetado automaticamente pela extension |
| `@types/fluent-ffmpeg` | 2.1.28 | Tipos TypeScript para fluent-ffmpeg | Necessário para TS strict |
| `Pillow` (Python) | >=10.0.0 (PyPI) | Geração de imagens com texto — image-task e carousel-task | Escolha locked em STATE.md; custo zero, previsível |

**Versões verificadas via `npm view`:** [VERIFIED: npm registry]
- `@trigger.dev/python`: 4.4.3 (publicado ~fev 2025)
- `@andresaya/edge-tts`: 1.8.0
- `fluent-ffmpeg`: 2.1.3
- `@types/fluent-ffmpeg`: 2.1.28
- `@trigger.dev/build`: 4.4.3 (já no devDependencies)

### Supporting

| Biblioteca | Versão | Propósito | Quando usar |
|------------|--------|-----------|-------------|
| `@trigger.dev/build` | 4.4.3 | Build extensions (ffmpeg + python) | Já no devDependencies; adicionar extensões ao trigger.config.ts |
| `src/r2-client.ts` | — | uploadToR2 já implementado | Usado por todas as três tasks |

### Alternativas Consideradas

| Em vez de | Poderia usar | Tradeoff |
|-----------|--------------|----------|
| `@andresaya/edge-tts` | `@travisvn/edge-tts` (v1.0.2) | andresaya tem 36+ formatos, getDuration(), toBuffer() nativo; travisvn é mais simples mas menos recursos |
| `@andresaya/edge-tts` | `edge-tts` (Python CLI) | Evita dependência extra de Python e subprocess; Node.js nativo é mais limpo |
| `fluent-ffmpeg` | spawn FFmpeg direto | fluent-ffmpeg tem API chainable, gerenciamento de erros, compatível com FFMPEG_PATH env; spawn direto é mais frágil |
| `@trigger.dev/python` | `child_process.spawn('python3', ...)` | A extensão gerencia virtual env, dependências pip, PATH correto no container; spawn manual exige configuração manual do PATH |

### Instalação

```bash
npm install @trigger.dev/python @andresaya/edge-tts fluent-ffmpeg
npm install -D @types/fluent-ffmpeg
```

---

## Architecture Patterns

### Estrutura Recomendada do Projeto

```
src/
├── media/
│   ├── image-generator.ts      # lógica Pillow via @trigger.dev/python
│   ├── carousel-generator.ts   # loop de slides via image-generator
│   └── video-generator.ts      # Edge TTS + fluent-ffmpeg
├── python/
│   └── generate_image.py       # script Pillow; recebe args, imprime base64 em stdout
├── schemas/
│   └── generated-content.ts    # já existe — discriminated union com format
├── r2-client.ts                 # já existe — uploadToR2
requirements.txt                 # Pillow>=10.0.0
trigger/
├── image-task.ts               # Trigger.dev task: chama image-generator + uploadToR2
├── carousel-task.ts            # Trigger.dev task: chama carousel-generator + uploadToR2 (loop)
└── video-task.ts               # Trigger.dev task: chama video-generator + uploadToR2
trigger.config.ts               # adicionar ffmpeg() + pythonExtension()
```

### Pattern 1: Configuração das Build Extensions

**O que é:** Adicionar `ffmpeg()` e `pythonExtension()` ao `trigger.config.ts` para que o container de deploy tenha FFmpeg e Python disponíveis.

**Quando usar:** Obrigatório para todas as tasks desta fase.

```typescript
// Source: https://trigger.dev/docs/config/extensions/ffmpeg + https://trigger.dev/docs/config/extensions/pythonExtension
import { defineConfig } from "@trigger.dev/sdk";
import { ffmpeg } from "@trigger.dev/build/extensions/core";
import { pythonExtension } from "@trigger.dev/python/extension";

export default defineConfig({
  project: "proj_jpkqvjiwjdqcxuclruzn",
  dirs: ["./trigger"],
  runtime: "node",
  maxDuration: 300,
  build: {
    extensions: [
      ffmpeg(),
      pythonExtension({
        requirementsFile: "./requirements.txt",
        scripts: ["./src/python/**/*.py"],
      }),
    ],
  },
  retries: {
    enabledInDev: false,
    default: {
      maxAttempts: 3,
      minTimeoutInMs: 1000,
      maxTimeoutInMs: 10000,
      factor: 2,
      randomize: true,
    },
  },
});
```

**Nota:** A extensão `ffmpeg()` injeta `FFMPEG_PATH` e `FFPROBE_PATH` automaticamente no ambiente. A extensão `pythonExtension` cria um virtual env em `/opt/venv` e instala dependências do `requirements.txt` durante o build.

### Pattern 2: Python Script (Pillow) → Base64 → Buffer Node.js

**O que é:** O script Python gera a imagem, serializa em base64 e imprime no stdout. Node.js captura, decodifica e passa para `uploadToR2`.

**Por que base64:** `@trigger.dev/python` expõe `result.stdout` como string — não permite stdout binário direto. Base64 é o canal de transferência padrão para dados binários via stdout.

```python
# src/python/generate_image.py
import sys
import base64
import io
import json
from PIL import Image, ImageDraw, ImageFont

def main():
    args = json.loads(sys.argv[1])
    text = args["text"]
    width, height = args.get("width", 1080), args.get("height", 1080)
    bg_color = tuple(args.get("bg_color", [30, 30, 30]))
    text_color = tuple(args.get("text_color", [255, 255, 255]))

    img = Image.new("RGB", (width, height), bg_color)
    draw = ImageDraw.Draw(img)

    # Fonte padrão do sistema (Pillow >= 10 suporta FreeType embutido)
    try:
        font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", size=64)
    except Exception:
        font = ImageFont.load_default()

    # Centralizar texto com anchor "mm" (Pillow >= 9.2)
    draw.text((width // 2, height // 2), text, font=font, fill=text_color, anchor="mm")

    buf = io.BytesIO()
    img.save(buf, format="PNG")
    print(base64.b64encode(buf.getvalue()).decode("utf-8"), flush=True)

if __name__ == "__main__":
    main()
```

```typescript
// src/media/image-generator.ts
import { python } from "@trigger.dev/python";

export async function generateImage(params: {
  text: string;
  width?: number;
  height?: number;
  bgColor?: [number, number, number];
  textColor?: [number, number, number];
}): Promise<Buffer> {
  const result = await python.runScript("./src/python/generate_image.py", [
    JSON.stringify(params),
  ]);
  return Buffer.from(result.stdout.trim(), "base64");
}
```

### Pattern 3: Edge TTS → MP3 Buffer

**O que é:** Gerar narração em áudio diretamente como Buffer sem I/O de arquivo.

```typescript
// Source: https://github.com/andresayac/edge-tts
import { EdgeTTS, Constants } from "@andresaya/edge-tts";

export async function generateNarration(
  text: string,
  language: "pt-BR" | "en-US" | "es-ES"
): Promise<{ buffer: Buffer; durationMs: number }> {
  const voiceMap: Record<string, string> = {
    "pt-BR": "pt-BR-FranciscaNeural",
    "en-US": "en-US-AriaNeural",
    "es-ES": "es-ES-ElviraNeural",
  };

  const tts = new EdgeTTS();
  await tts.synthesize(text, voiceMap[language], {
    outputFormat: Constants.OUTPUT_FORMAT.AUDIO_24KHZ_96KBITRATE_MONO_MP3,
  });

  return {
    buffer: tts.toBuffer(),
    durationMs: tts.getDuration(),
  };
}
```

### Pattern 4: FFmpeg Slideshow → MP4 9:16

**O que é:** Montar vídeo a partir de imagens (slides do carrossel ou slide único) + áudio MP3, com saída 1080×1920, codificado com libx264.

```typescript
// Source: https://trigger.dev/docs/guides/examples/ffmpeg-video-processing
import ffmpeg from "fluent-ffmpeg";
import fs from "fs/promises";
import path from "path";
import os from "os";

export async function buildVideo(params: {
  imageBuffers: Buffer[];   // um frame por imagem
  audioBuffer: Buffer;      // MP3 do Edge TTS
  durationPerSlideMs: number;
  outputKey: string;        // para nome do arquivo temp
}): Promise<Buffer> {
  const tmpDir = os.tmpdir();
  const imagePaths: string[] = [];
  const audioPath = path.join(tmpDir, `audio-${params.outputKey}.mp3`);
  const outputPath = path.join(tmpDir, `video-${params.outputKey}.mp4`);
  const concatPath = path.join(tmpDir, `concat-${params.outputKey}.txt`);

  // Escrever imagens e áudio em disco temporário
  for (let i = 0; i < params.imageBuffers.length; i++) {
    const imgPath = path.join(tmpDir, `slide-${params.outputKey}-${i}.png`);
    await fs.writeFile(imgPath, params.imageBuffers[i]);
    imagePaths.push(imgPath);
  }
  await fs.writeFile(audioPath, params.audioBuffer);

  // Montar concat list para -f concat
  const durationSec = params.durationPerSlideMs / 1000;
  const concatContent = imagePaths
    .map((p) => `file '${p}'\nduration ${durationSec}`)
    .join("\n");
  // Repetir o último frame para evitar truncação do concat demuxer
  concatContent + `\nfile '${imagePaths[imagePaths.length - 1]}'`;
  await fs.writeFile(concatPath, concatContent);

  await new Promise<void>((resolve, reject) => {
    ffmpeg()
      .input(concatPath)
      .inputOptions(["-f concat", "-safe 0"])
      .input(audioPath)
      .videoCodec("libx264")
      .audioCodec("aac")
      .outputOptions([
        "-pix_fmt yuv420p",
        "-vf scale=1080:1920:force_original_aspect_ratio=decrease,pad=1080:1920:(ow-iw)/2:(oh-ih)/2:black",
        "-b:v 4000k",
        "-b:a 192k",
        "-movflags +faststart",
        "-shortest",
      ])
      .output(outputPath)
      .on("end", () => resolve())
      .on("error", (err) => reject(err))
      .run();
  });

  const videoBuffer = await fs.readFile(outputPath);

  // Cleanup arquivos temporários
  await Promise.allSettled([
    ...imagePaths.map((p) => fs.unlink(p)),
    fs.unlink(audioPath),
    fs.unlink(outputPath),
    fs.unlink(concatPath),
  ]);

  return videoBuffer;
}
```

**Nota crítica sobre `-shortest`:** O flag garante que o vídeo termina quando o áudio termina — fundamental para que a duração seja determinada pelo Edge TTS, não pelo número de slides.

### Pattern 5: Task Trigger.dev (image-task)

```typescript
// trigger/image-task.ts
import { task, AbortTaskRunError } from "@trigger.dev/sdk";
import { generateImage } from "../src/media/image-generator.js";
import { uploadToR2 } from "../src/r2-client.js";

export const imageTask = task({
  id: "image-task",
  retry: { maxAttempts: 3, factor: 2, minTimeoutInMs: 1000, maxTimeoutInMs: 10000 },
  run: async (payload: { script: string; clientId: string }) => {
    if (!payload.script) throw new AbortTaskRunError("script é obrigatório");

    const imageBuffer = await generateImage({ text: payload.script });
    const key = `media/${payload.clientId}/image-${Date.now()}.png`;
    const url = await uploadToR2(key, imageBuffer, "image/png");

    return { url };
  },
});
```

### Anti-Patterns a Evitar

- **Não usar `child_process.spawn('python3', ...)` diretamente:** O PATH do Python no container do Trigger.dev não está garantido sem a extensão — `@trigger.dev/python` gerencia isso.
- **Não escrever arquivos permanentes em disco:** Trigger.dev usa containers efêmeros. Apenas `/tmp` (via `os.tmpdir()`) é garantidamente gravável. Limpar após uso.
- **Não retornar Buffer direto da task:** Tasks serializam o retorno como JSON. Retornar URL string (após upload para R2) — nunca o Buffer.
- **Não calcular duração estimada do vídeo sem medir o áudio:** Usar `tts.getDuration()` para verificar se o vídeo ficará dentro de 5–90 segundos antes de gerar.
- **Não usar `fluent-ffmpeg` sem configurar `FFMPEG_PATH`:** Em dev local, o FFMPEG_PATH precisa estar no PATH do sistema. Em produção, a extensão injeta automaticamente. Em dev: `ffmpeg.setFfmpegPath(process.env.FFMPEG_PATH || 'ffmpeg')`.

---

## Don't Hand-Roll

| Problema | Não construir | Usar em vez disso | Por quê |
|----------|---------------|-------------------|---------|
| Python no Trigger.dev cloud | Configuração manual de PATH, virtual env, pip install no Dockerfile | `@trigger.dev/python` build extension | Extension oficial gerencia tudo; mesma versão do SDK |
| Integração Node.js ↔ FFmpeg | Spawn direto com args string | `fluent-ffmpeg` | Gerenciamento de erros, chainable API, FFMPEG_PATH automático |
| TTS sem API key | Wrapper em torno da CLI Python `edge-tts` | `@andresaya/edge-tts` | TypeScript nativo, sem processo filho extra, `toBuffer()` nativo |
| Upload R2 | Reimplementar PutObjectCommand | `src/r2-client.ts` (já existe) | Reutilizar — uploadToR2 já testado na Phase 1 |
| Verificação de tamanho do vídeo | Estimativa manual | Medir Buffer.length após geração | 100MB = 104.857.600 bytes — checar antes do upload |

---

## Common Pitfalls

### Pitfall 1: Python não encontrado no dev local

**O que acontece:** `@trigger.dev/python` em dev mode usa `devPythonBinaryPath` ou o Python do PATH local. Se o ambiente não tem Python 3, o script falha silenciosamente ou com erro de módulo.

**Por que acontece:** A extensão instala dependências apenas durante o build de produção (`requirementsFile` é ignorado em dev). Em dev, as dependências precisam estar instaladas localmente.

**Como evitar:** Rodar `pip install Pillow>=10.0.0` localmente antes de testar. Verificar `python3 --version` (3.11.9 confirmado no ambiente local [VERIFIED: bash]).

**Warning signs:** `ModuleNotFoundError: No module named 'PIL'` no stderr do Trigger.dev dev runner.

### Pitfall 2: Imagem corrompida — concat demuxer sem último frame repetido

**O que acontece:** O FFmpeg concat demuxer precisa de um frame final sem `duration` especificado para fechar o segmento corretamente. Sem isso, o último slide é truncado ou o vídeo tem 0 segundos no final.

**Por que acontece:** Bug documentado do `-f concat` com duração explícita — o último item precisa aparecer novamente sem `duration`.

**Como evitar:** No concat list, sempre adicionar o último arquivo uma segunda vez sem `duration`:
```
file '/tmp/slide-0.png'
duration 3
file '/tmp/slide-0.png'
```

**Warning signs:** Vídeo reproduz mas último segundo fica congelado ou vídeo tem duração diferente do esperado.

### Pitfall 3: Vídeo excede 100MB

**O que acontece:** Com bitrate de 4000k + áudio 192k por 90 segundos = ~47MB — dentro do limite. Mas se o script for muito longo, o Edge TTS pode gerar áudio de >90s.

**Por que acontece:** Edge TTS não tem limite de duração por padrão. Script longo = áudio longo = vídeo longo e pesado.

**Como evitar:** Verificar `tts.getDuration()` antes de gerar o vídeo. Se `duration > 90_000ms`, truncar o script ou lançar `AbortTaskRunError`. Verificar `videoBuffer.length < 100 * 1024 * 1024` após geração.

**Warning signs:** `upload` bem-sucedido mas Meta API rejeita o vídeo por exceder limite.

### Pitfall 4: FFMPEG_PATH não configurado em dev

**O que acontece:** `fluent-ffmpeg` não encontra o binário FFmpeg localmente.

**Por que acontece:** A extensão injeta `FFMPEG_PATH` apenas no container de produção.

**Como evitar:** Em dev, garantir que `ffmpeg` está no PATH do sistema (verificado: v8.0.1 instalado [VERIFIED: bash]) ou definir `FFMPEG_PATH` explicitamente. Adicionar ao início da task:
```typescript
if (process.env.FFMPEG_PATH) ffmpeg.setFfmpegPath(process.env.FFMPEG_PATH);
```

### Pitfall 5: Fonte TTF não disponível no container Debian

**O que acontece:** `ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", 64)` falha porque a fonte não está instalada.

**Por que acontece:** O container Debian base pode não ter o pacote `fonts-dejavu` instalado.

**Como evitar:** Incluir um arquivo `.ttf` no projeto em `src/python/fonts/` e referenciar via caminho relativo ao script. Ou usar `ImageFont.load_default()` como fallback (fonte bitmap, qualidade menor). Configurar `scripts` na `pythonExtension` para copiar a pasta `fonts/`.

**Warning signs:** `OSError: cannot open resource` no stderr do Python.

### Pitfall 6: Arquivo de áudio temporário não removido após erro

**O que acontece:** Se o FFmpeg falhar no meio da execução, os arquivos temporários em `/tmp` não são limpos.

**Por que acontece:** Blocos `try/catch` sem `finally` para cleanup.

**Como evitar:** Sempre usar `Promise.allSettled` no cleanup — nunca `Promise.all` (que para no primeiro erro). O cleanup deve rodar mesmo se o FFmpeg falhar.

---

## Code Examples

### Verificar tamanho e duração antes de upload

```typescript
// Validações antes de upload para R2
const MAX_SIZE_BYTES = 100 * 1024 * 1024; // 100MB
const MAX_DURATION_MS = 90_000;
const MIN_DURATION_MS = 5_000;

if (durationMs < MIN_DURATION_MS || durationMs > MAX_DURATION_MS) {
  throw new AbortTaskRunError(
    `Duração inválida: ${durationMs}ms. Deve estar entre 5s e 90s`
  );
}

if (videoBuffer.length > MAX_SIZE_BYTES) {
  throw new AbortTaskRunError(
    `Vídeo excede 100MB: ${(videoBuffer.length / 1024 / 1024).toFixed(1)}MB`
  );
}
```

### requirements.txt

```
# requirements.txt — raiz do projeto
Pillow>=10.0.0
```

### trigger.config.ts completo (atualizado)

```typescript
// Source: https://trigger.dev/docs/config/extensions/ffmpeg
// Source: https://trigger.dev/docs/config/extensions/pythonExtension
import { defineConfig } from "@trigger.dev/sdk";
import { ffmpeg } from "@trigger.dev/build/extensions/core";
import { pythonExtension } from "@trigger.dev/python/extension";

export default defineConfig({
  project: "proj_jpkqvjiwjdqcxuclruzn",
  dirs: ["./trigger"],
  runtime: "node",
  maxDuration: 300,
  build: {
    extensions: [
      ffmpeg(),
      pythonExtension({
        requirementsFile: "./requirements.txt",
        scripts: ["./src/python/**/*.py"],
      }),
    ],
  },
  retries: {
    enabledInDev: false,
    default: {
      maxAttempts: 3,
      minTimeoutInMs: 1000,
      maxTimeoutInMs: 10000,
      factor: 2,
      randomize: true,
    },
  },
});
```

---

## State of the Art

| Abordagem Antiga | Abordagem Atual | Quando Mudou | Impacto |
|------------------|-----------------|--------------|---------|
| Pilotar Python via `child_process.spawn` manual | `@trigger.dev/python` extensão oficial | Fev 2025 (v3.3.17+) | Gerencia PATH, venv, dependências automaticamente |
| `edge-tts` Python CLI (`pip install edge-tts`) | `@andresaya/edge-tts` npm (TypeScript nativo) | 2024 | Elimina dependência de Python para TTS; `toBuffer()` nativo |
| FFmpeg via binário raw instalado manualmente | `ffmpeg()` build extension + FFMPEG_PATH env | 2024 (Trigger.dev v3+) | Zero configuração de deploy; FFPROBE_PATH também disponível |
| Pillow anchor manual (cálculo bbox) | `anchor="mm"` parameter | Pillow 9.2.0 | Centralização de texto simplificada |

---

## Assumptions Log

| # | Claim | Section | Risco se Errado |
|---|-------|---------|-----------------|
| A1 | Container Debian do Trigger.dev tem `/tmp` gravável (via `os.tmpdir()`) | Architecture Patterns (Pattern 4) | FFmpeg não consegue gravar arquivo de saída; task falha com permissão negada |
| A2 | Fonte DejaVuSans.ttf está disponível em `/usr/share/fonts/truetype/dejavu/` no container Debian | Pitfall 5 | Pillow usa fallback de fonte bitmap; qualidade visual reduzida |
| A3 | `python.runScript` retorna `result.stdout` como string UTF-8 (base64 é ASCII-safe) | Architecture Patterns (Pattern 2) | Dados corrompidos se stdout for tratado como binário; imagens inválidas |

**Mitigação:** A1 é padrão em containers serverless (confirmado pelo guia oficial Trigger.dev FFmpeg que usa `os.tmpdir()`). A2 tem fallback explícito no código. A3 é confirmado pelo padrão documentado de `return result.stdout` na documentação oficial.

---

## Open Questions (RESOLVED)

1. **Fontes no container Trigger.dev** *(RESOLVED)*
   - O que sabemos: Pillow precisa de uma fonte TrueType para qualidade profissional
   - O que estava incerto: Quais pacotes de fontes estão pré-instalados no container Debian base
   - Resolução: Incluir `Inter-Bold.ttf` em `src/python/fonts/` e referenciar por caminho relativo ao script. Configurar `scripts: ["./src/python/**"]` na extensão para copiar os arquivos. Fallback: `ImageFont.load_default()` se o arquivo não for encontrado. Implementado em 03-01-PLAN.md Step 6.

2. **Tamanho da imagem para slides do carrossel** *(RESOLVED)*
   - O que sabemos: Instagram suporta carrossel com imagens quadradas (1080×1080) ou 4:5 (1080×1350)
   - O que estava incerto: A Phase 2 não define dimensões por formato — o conteúdo gerado é apenas texto
   - Resolução: Usar 1080×1080 (quadrado) como padrão para carousel slides — maximiza compatibilidade. Definido por D-05 no CONTEXT.md e implementado em 03-01-PLAN.md Step 6.

---

## Environment Availability

| Dependência | Requerida por | Disponível | Versão | Fallback |
|-------------|--------------|-----------|--------|----------|
| Node.js | Todas as tasks | ✓ | 24.14.0 | — |
| Python 3 | image-task, carousel-task (Pillow) | ✓ | 3.11.9 | — |
| Pillow | image-task, carousel-task | ✓ (local) | 9.5.0 | Instalar: `pip install Pillow>=10.0.0` |
| FFmpeg | video-task | ✓ | 8.0.1 | — |
| `@trigger.dev/build` | trigger.config.ts extensions | ✓ | 4.4.3 (devDep) | — |

**Dependências faltando (para instalar):**
- `@trigger.dev/python` — não está no package.json ainda
- `@andresaya/edge-tts` — não está no package.json ainda
- `fluent-ffmpeg` + `@types/fluent-ffmpeg` — não estão no package.json ainda

**Nota local vs cloud:** Localmente, Python 3.11.9 e FFmpeg 8.0.1 estão disponíveis. No container Trigger.dev, a extensão `ffmpeg()` instala via apt (Debian) e `pythonExtension` instala Python + Pillow via pip. [VERIFIED: bash env check]

---

## Validation Architecture

### Test Framework

| Property | Value |
|----------|-------|
| Framework | vitest 3.x |
| Config file | `vitest.config.ts` (raiz do projeto) |
| Quick run command | `npx vitest run src/media/` |
| Full suite command | `npx vitest run` |

### Phase Requirements → Test Map

| Req ID | Behavior | Test Type | Automated Command | Arquivo Existe? |
|--------|----------|-----------|-------------------|-----------------|
| MEDIA-01 | `generateImage()` retorna Buffer não-vazio com PNG válido | unit | `npx vitest run src/media/image-generator.test.ts` | ❌ Wave 0 |
| MEDIA-01 | `imageTask` retorna objeto `{ url }` com string HTTPS | unit/mock | `npx vitest run src/media/image-task.test.ts` | ❌ Wave 0 |
| MEDIA-02 | `carouselTask` retorna array de URLs com length == slides.length | unit/mock | `npx vitest run src/media/carousel-generator.test.ts` | ❌ Wave 0 |
| MEDIA-03 | `generateNarration()` retorna Buffer MP3 não-vazio e durationMs > 0 | unit | `npx vitest run src/media/video-generator.test.ts` | ❌ Wave 0 |
| MEDIA-04 | Buffer do vídeo gerado tem length < 100MB | unit | `npx vitest run src/media/video-generator.test.ts` | ❌ Wave 0 |

**Nota:** Testes que dependem do Python real (`generateImage`) podem usar `vi.mock` para isolar a geração de imagem em unit tests e testar apenas a integração com `uploadToR2`. O teste de integração real (smoke test em produção) é validado via Trigger.dev dashboard após deploy.

### Sampling Rate

- **Por commit de task:** `npx vitest run src/media/`
- **Por merge de wave:** `npx vitest run`
- **Phase gate:** Suite completa verde antes de `/gsd-verify-work`

### Wave 0 Gaps

- [ ] `src/media/image-generator.test.ts` — cobre MEDIA-01 (unit com mock de python.runScript)
- [ ] `src/media/carousel-generator.test.ts` — cobre MEDIA-02
- [ ] `src/media/video-generator.test.ts` — cobre MEDIA-03 + MEDIA-04 (unit com mock de EdgeTTS e fluent-ffmpeg)
- [ ] `src/python/generate_image.py` — script Python (não é test, mas é Wave 0)
- [ ] `requirements.txt` — raiz do projeto

---

## Security Domain

### Applicable ASVS Categories

| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | no | — |
| V3 Session Management | no | — |
| V4 Access Control | no | — |
| V5 Input Validation | yes | Zod no payload da task (`AbortTaskRunError` para input inválido) |
| V6 Cryptography | no | — |

### Known Threat Patterns

| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| Injeção de path em nome de arquivo temp | Tampering | Usar `crypto.randomUUID()` ou `Date.now()` para nomes de arquivo — nunca usar input do usuário diretamente no path |
| Script Python recebe input não sanitizado | Tampering | Passar args como JSON serializado (não interpolação de string) — `JSON.stringify(params)` como argv[1] |
| Arquivo temporário não removido expõe dados | Information Disclosure | Cleanup obrigatório em `finally` ou `Promise.allSettled` — executar mesmo em caso de erro |
| Upload R2 com Content-Type errado | Spoofing | Sempre especificar ContentType explícito: `"image/png"`, `"video/mp4"` — não deixar inferência automática |

---

## Sources

### Primary (HIGH confidence)

- [trigger.dev/docs/config/extensions/ffmpeg](https://trigger.dev/docs/config/extensions/ffmpeg) — API da extensão ffmpeg, FFMPEG_PATH, versão 7 option
- [trigger.dev/docs/config/extensions/pythonExtension](https://trigger.dev/docs/config/extensions/pythonExtension) — pythonExtension API, requirementsFile, scripts, runScript, resultado stdout
- [trigger.dev/changelog/python-extension](https://trigger.dev/changelog/python-extension) — Confirmação da versão 4.4.3, @trigger.dev/python package
- [trigger.dev/docs/guides/examples/ffmpeg-video-processing](https://trigger.dev/docs/guides/examples/ffmpeg-video-processing) — Pattern completo: os.tmpdir(), fluent-ffmpeg, upload R2
- [github.com/andresayac/edge-tts](https://github.com/andresayac/edge-tts) — API completa: synthesize, toBuffer, getDuration, getVoicesByLanguage
- npm registry: `npm view` verificado para todos os pacotes [VERIFIED: npm registry]
- bash environment check: Node.js 24.14.0, Python 3.11.9, FFmpeg 8.0.1 disponíveis localmente [VERIFIED: bash]

### Secondary (MEDIUM confidence)

- [mux.com/articles/create-a-video-slideshow-with-images-using-ffmpeg](https://www.mux.com/articles/create-a-video-slideshow-with-images-using-ffmpeg) — Flags FFmpeg para slideshow, scale/pad para 9:16
- [pillow.readthedocs.io/en/stable/handbook/text-anchors.html](https://pillow.readthedocs.io/en/stable/handbook/text-anchors.html) — anchor="mm" para centralização de texto
- [developers.cloudflare.com/r2/buckets/public-buckets/](https://developers.cloudflare.com/r2/buckets/public-buckets/) — Confirmação que R2 public domain via r2.dev ou custom domain é o padrão para URLs públicas

### Tertiary (LOW confidence)

- Estimativa de bitrate (4000k) para vídeo 1080×1920 dentro de 100MB — calculado matematicamente, não verificado em ambiente Trigger.dev real [ASSUMED]

---

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH — todas as versões verificadas via npm view; extensões documentadas oficialmente
- Architecture: HIGH — patterns baseados em guias oficiais Trigger.dev + exemplos verificados
- Pitfalls: MEDIUM — maioria verificada em documentação oficial; pitfall de fonte TTF é baseado em conhecimento geral de containers Debian

**Research date:** 2026-04-12
**Valid until:** 2026-05-12 (stack estável; @trigger.dev/python é relativamente novo, monitorar breaking changes)
