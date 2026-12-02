/**
 * HARNESS (manual, fora do npm test) — o GANCHO LEIGO com o Gemini de verdade
 * (fase 14, 3b).
 *
 * Para cada post da amostra, faz UMA chamada da legenda do post pelo caminho
 * da montagem (generateTweetReelCopyDetailed com o pedido do gancho — a mesma
 * escada de modelos da produção) e passa as opções pelo escolherGanchoDaTela
 * (validateHook contra o texto do post). Grava a frase da descoberta, as
 * opções, o veredito de cada uma e o que iria para a tela.
 *
 * Amostra: AMOSTRA_3B = arquivo JSON com [{ id, title, suggested_phrase,
 * transcricao? }] (títulos reais lidos do banco, fora do repositório). Sem ele,
 * roda com um post de exemplo. Saída: SAIDA_3B (default: pasta temporária).
 *
 *   node --env-file=<.env com GEMINI_API_KEY> node_modules/vitest/vitest.mjs run \
 *     --config vitest.harness.config.ts src/generation/__tests__/_gancho-leigo-3b.harness.test.ts
 *
 * Cada post gasta 1 requisição (mais as da reserva, se o primário recusar).
 */
import { describe, it, expect, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { generateTweetReelCopyDetailed } from "../tweet-reel-copy.js";
import { escolherGanchoDaTela, ganchoLeigoMaxPalavras, validateHook } from "../tweet-reel-hook.js";

interface Post {
  id: string;
  title: string;
  suggested_phrase: string;
  transcricao?: string | null;
}

const EXEMPLO: Post[] = [
  {
    id: "exemplo",
    title: "Figure robot folding laundry, fully autonomous.",
    suggested_phrase: "Robô humanoide dobra roupa sozinho em demonstração ao vivo",
  },
];

describe("fase 14 (3b) — gancho leigo com o Gemini de verdade", () => {
  it("gera, valida e escolhe o gancho de cada post da amostra", async () => {
    expect(process.env.GEMINI_API_KEY, "carregue a chave com node --env-file").toBeTruthy();
    const posts: Post[] = process.env.AMOSTRA_3B
      ? JSON.parse(fs.readFileSync(process.env.AMOSTRA_3B, "utf8"))
      : EXEMPLO;
    const maxPalavras = ganchoLeigoMaxPalavras();
    // Os avisos da escada de modelos (cota, sobrecarga) dizem quem respondeu.
    const avisos: string[] = [];
    const warn = console.warn.bind(console);
    vi.spyOn(console, "warn").mockImplementation((...args: unknown[]) => {
      avisos.push(args.map(String).join(" "));
      warn(...args);
    });
    const resultado = [];
    for (const post of posts) {
      avisos.length = 0;
      const r = await generateTweetReelCopyDetailed({
        tweetText: post.title,
        phrase: post.suggested_phrase,
        niche: "inteligência artificial",
        ganchoNaTela: { maxPalavras },
      });
      const fontes = { titulo: post.title, transcricao: post.transcricao ?? null };
      const opcoes = r.copy?.ganchos ?? [];
      const escolha = escolherGanchoDaTela({
        opcoes,
        fraseDaDescoberta: post.suggested_phrase,
        fontes,
        maxPalavras,
      });
      resultado.push({
        id: post.id,
        fraseDaDescoberta: post.suggested_phrase,
        motivoDaCopy: r.motivo,
        detalhe: r.copy ? null : r.detalhe,
        opcoes: opcoes.map((o) => ({ gancho: o, veredito: validateHook(o, fontes, maxPalavras) })),
        naTela: escolha,
        legenda: r.copy?.caption ?? null,
        escadaDeModelos: avisos.filter((a) => /gemini-(quota|overload)/.test(a)),
      });
    }
    const saida = process.env.SAIDA_3B || path.join(os.tmpdir(), "gancho-leigo-3b.json");
    fs.writeFileSync(saida, JSON.stringify(resultado, null, 2));
    console.log(`[harness 3b] ${resultado.length} post(s) → ${saida}`);
  }, 600_000);
});
