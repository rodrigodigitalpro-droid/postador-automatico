# Modelos locais do motor

## `silero_vad.onnx` — detector de fala (Fase 14, item 2b)

Usado por `src/python/detect_speech.py` para medir, sem depender do Gemini, se o
clipe do tweet-reel tem fala (ver `src/media/speech-check.ts`).

| | |
|---|---|
| Origem | pacote oficial `silero-vad` do PyPI, versão **6.3** (`silero_vad-6.3-py3-none-any.whl`), arquivo `silero_vad/data/silero_vad.onnx` |
| Projeto | https://github.com/snakers4/silero-vad |
| Licença | MIT — Copyright (c) 2020-present Silero Team (texto abaixo) |
| Tamanho | 2.204.103 bytes |
| SHA-256 | `f6f4407b41e05e277e7f5cfd9b9ae957b1dfe763c6076a934734c0b448e09b31` |
| SHA-256 do wheel | `4ac390372ab796e13051684f3f61bb87e2ee49ed947626285f4d55a19e6a3b90` |

Interface (conferida com onnxruntime 1.25.1): entradas `input` (float32
`[lote, 64 de contexto + 512 amostras]` a 16 kHz), `state` (float32
`[2, lote, 128]`) e `sr` (int64); saídas `output` (probabilidade de fala da
janela de 32 ms) e `stateN`.

Para atualizar: `pip download silero-vad --no-deps -d <pasta fora do repositório>`,
descompactar o `.whl`, copiar `silero_vad/data/silero_vad.onnx` para cá, atualizar
esta tabela e rodar o harness
`src/media/__tests__/_speech-check.harness.test.ts` — as réguas do
`speech-check.ts` foram medidas com esta versão.

O harness roda sem nenhuma variável de ambiente
(`npx vitest run --config vitest.harness.config.ts src/media/__tests__/_speech-check.harness.test.ts`)
e tem de passar inteiro. O bloco "controle positivo (voz sintética)" é o que
prova que o detector ouve: ele gera uma voz sintética, sempre igual, e exige
classe `fala`, `p_max` a partir de 0,9 e os segundos de fala da referência
(6,432 s em 8 s com a versão 6.3). Os outros casos sintéticos só esperam "sem
fala", e um detector surdo passa neles. A voz sintética não é fala de gente: se
uma versão nova do modelo mudar esse número, ou deixar de ouvi-la, medir com
fala de verdade (`AMOSTRA_FALA` e `AMOSTRA_MUSICA`, no cabeçalho do harness)
antes de trocar, e atualizar a referência do harness junto com esta tabela.

O deploy leva o arquivo pelo `additionalFiles` do `trigger.config.ts`
(`./src/python/models/*.onnx`), no mesmo esquema das fontes.

### Licença do Silero VAD

```
MIT License

Copyright (c) 2020-present Silero Team

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
