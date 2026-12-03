// src/__tests__/codigo-do-motor.ts
//
// O CÓDIGO DE PRODUÇÃO DO MOTOR LIDO COMO TEXTO (não é teste: é a peça que os
// contratos estáticos usam).
//
// Os contratos de escopo ("só a montagem do tweet-reel chama X", "só o leitor
// lê a flag Y", "toda env lida está no .env.example") varrem os .ts de src/ e
// trigger/. Cada arquivo de teste tinha a sua cópia da varredura, e cada
// pergunta relia a árvore inteira do disco: o "só a montagem lê a flag e
// decide o destino do candidato" (visual-qa-radar-clip.test.ts) fazia três
// varreduras e estourou os 5 s do Vitest numa rodada com a máquina carregada
// (revisão da integração do master na Etapa 3, 03/12/2026). Agora a árvore é
// lida do disco UMA vez por arquivo de teste — o Vitest isola os módulos por
// arquivo, então cada um tem a sua leitura, feita na primeira pergunta — e as
// perguntas seguintes só passam a regex no texto já lido.
//
// A varredura é a mesma das cópias: fora node_modules, __tests__ e *.test.ts.
// As linhas que são só comentário saem (citar um nome num comentário não é
// usá-lo) e o fim de linha vira "\n" (no Windows o git entrega "\r\n").
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

/** Um arquivo .ts de produção do motor. */
export interface ArquivoDoMotor {
  /** Caminho a partir da raiz do repositório, com "/" (ex.: "src/generation/visual-qa.ts"). */
  readonly rel: string;
  /** O texto sem as linhas que são só comentário, com fim de linha "\n". */
  readonly codigo: string;
}

const RAIZ = process.cwd();
const PASTAS = ["src", "trigger"] as const;

/** Remove as linhas que são só comentário (// ..., /* ... e * ... de bloco JSDoc). */
export function semComentarios(texto: string): string {
  return texto
    .split("\n")
    .filter((linha) => !/^\s*(\/\/|\/\*|\*)/.test(linha))
    .join("\n");
}

function listar(rel: string, saida: string[]): void {
  for (const nome of readdirSync(join(RAIZ, rel))) {
    if (nome === "node_modules" || nome === "__tests__") continue;
    const filho = `${rel}/${nome}`;
    if (statSync(join(RAIZ, filho)).isDirectory()) listar(filho, saida);
    else if (nome.endsWith(".ts") && !nome.endsWith(".test.ts")) saida.push(filho);
  }
}

let lidos: readonly ArquivoDoMotor[] | null = null;

/**
 * Os .ts de produção de src/ e trigger/, em ordem alfabética do caminho. Só a
 * primeira chamada do arquivo de teste vai ao disco; as outras devolvem a
 * mesma leitura (nenhum teste escreve em src/ ou trigger/).
 */
export function codigoDoMotor(): readonly ArquivoDoMotor[] {
  if (lidos) return lidos;
  const rels: string[] = [];
  for (const pasta of PASTAS) listar(pasta, rels);
  lidos = Object.freeze(
    rels.sort().map((rel) =>
      Object.freeze({
        rel,
        codigo: semComentarios(readFileSync(join(RAIZ, rel), "utf8").replace(/\r\n/g, "\n")),
      })
    )
  );
  return lidos;
}

/** Os arquivos (caminho com "/", em ordem alfabética) cujo CÓDIGO casa com o padrão. */
export function quemCasa(padrao: RegExp): string[] {
  // Com /g ou /y o lastIndex passaria de um arquivo para o outro e pularia
  // arquivo: a pergunta é sempre "casa em algum lugar?", sem as duas flags.
  const re =
    padrao.global || padrao.sticky
      ? new RegExp(padrao.source, padrao.flags.replace(/[gy]/g, ""))
      : padrao;
  return codigoDoMotor()
    .filter(({ codigo }) => re.test(codigo))
    .map(({ rel }) => rel);
}
