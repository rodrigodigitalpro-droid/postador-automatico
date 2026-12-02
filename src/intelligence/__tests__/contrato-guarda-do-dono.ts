// src/intelligence/__tests__/contrato-guarda-do-dono.ts
//
// Fase 14 — O LEITOR POR PARSER DOS CONTRATOS DE ESCOPO (não é teste: é a peça
// que os contratos usam).
//
// Task que roda para clientes do SaaS (a montagem do tweet-reel, o painel…) só
// pode usar o que é do radar do dono — os sinais (radar-signals.js) e a
// leitura do X (x-watchlist.js / external-candidates.js) — DENTRO de um
// `if (isOwnerAccount(…))` ou `if (xTrendsOnlyFor(…))`. Revisão do 1c: o
// contrato que comparava a POSIÇÃO no texto da primeira guarda com a da
// primeira chamada aprovava guarda de outra coisa, guarda em outra função e
// guarda negada. Este leitor usa o parser do TypeScript e confere CADA uso.
//
// Uma peça só para os dois contratos (radar-signals.test.ts e
// x-watchlist.test.ts, desde o item 1g): duas cópias da mesma pergunta
// divergem no primeiro ajuste.
import ts from "typescript";

/** Guarda da conta do dono: as duas funções, e o módulo de onde têm de vir. */
const FUNCOES_DA_GUARDA = ["isOwnerAccount", "xTrendsOnlyFor"];
const MODULO_DA_GUARDA = /(?:^|\/)orchestration\/x-trends-only\.js$/;

/**
 * A condição de um `if` GARANTE a conta do dono? Só a chamada direta de uma
 * guarda (`guardas`: os nomes que o arquivo importa de x-trends-only.js),
 * sozinha ou somada a outras exigências com `&&`. Negada (`!`), como
 * alternativa (`||`) ou guardada antes numa variável, não é garantia que
 * este contrato saiba provar — e o que ele não prova, reprova.
 */
function garanteODono(condicao: ts.Expression, guardas: ReadonlySet<string>): boolean {
  if (ts.isParenthesizedExpression(condicao)) {
    return garanteODono(condicao.expression, guardas);
  }
  if (ts.isBinaryExpression(condicao)) {
    return (
      condicao.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken &&
      (garanteODono(condicao.left, guardas) || garanteODono(condicao.right, guardas))
    );
  }
  return (
    ts.isCallExpression(condicao) &&
    ts.isIdentifier(condicao.expression) &&
    guardas.has(condicao.expression.text)
  );
}

/**
 * O contrato para um módulo protegido. `ehOModulo` diz se um especificador de
 * import é o módulo ("../src/intelligence/radar-signals.js"…); `rotulo` dá
 * nome a ele na mensagem do achado que não é um nome importado.
 */
export function contratoDaGuardaDoDono(
  ehOModulo: (especificador: string) => boolean,
  rotulo: string
): {
  /** O que usosSemGuardaDoDono devolve quando o módulo aparece fora de um import estático. */
  FORA_DE_IMPORT_ESTATICO: string;
  usosSemGuardaDoDono: (src: string) => string[];
} {
  const FORA_DE_IMPORT_ESTATICO = `${rotulo} fora de import estático`;

  /**
   * O que a task importa do módulo e usa SEM a guarda do dono (cada nome uma
   * vez, na ordem em que aparece). Lista vazia = aprovada.
   *
   * Vale CADA uso do nome importado — chamada, cópia para outra variável,
   * passagem como argumento —, e "atrás da guarda" é estar DENTRO do `if` cuja
   * condição garante o dono (garanteODono). Na própria condição desse `if`, no
   * `else`, depois do `if` ou em outra função, não vale. Import só de tipo não
   * conta. O módulo citado fora de um import estático (import dinâmico,
   * reexportação) também reprova: o contrato não teria como seguir os nomes.
   *
   * O que o contrato NÃO prova é o argumento da guarda (se a conta conferida é
   * a do post): isso fica com o teste de conta de cliente de cada item.
   */
  function usosSemGuardaDoDono(src: string): string[] {
    const arvore = ts.createSourceFile("task.ts", src, ts.ScriptTarget.Latest, true);
    /** Nomes, NESTE arquivo, do que vem do módulo e das guardas do dono. */
    const doModulo = new Set<string>();
    const guardas = new Set<string>();
    for (const declaracao of arvore.statements) {
      if (!ts.isImportDeclaration(declaracao)) continue;
      if (!ts.isStringLiteral(declaracao.moduleSpecifier)) continue;
      const modulo = declaracao.moduleSpecifier.text;
      const clausula = declaracao.importClause;
      // `import type { … }` não traz nada que rode.
      if (!clausula || clausula.phaseModifier === ts.SyntaxKind.TypeKeyword) continue;
      /** [nome neste arquivo, nome no módulo] de cada import de valor. */
      const nomes: Array<[string, string]> = [];
      if (clausula.name) nomes.push([clausula.name.text, "default"]);
      const lista = clausula.namedBindings;
      if (lista && ts.isNamespaceImport(lista)) nomes.push([lista.name.text, "*"]);
      if (lista && ts.isNamedImports(lista)) {
        for (const item of lista.elements) {
          // `a as b` é usado como `b`; `type T` não roda.
          if (!item.isTypeOnly) nomes.push([item.name.text, (item.propertyName ?? item.name).text]);
        }
      }
      for (const [local, original] of nomes) {
        if (ehOModulo(modulo)) doModulo.add(local);
        else if (MODULO_DA_GUARDA.test(modulo) && FUNCOES_DA_GUARDA.includes(original)) {
          guardas.add(local);
        }
      }
    }

    /** O nó está dentro do `if` (no bloco do "então") de uma guarda do dono? */
    const atrasDaGuarda = (no: ts.Node): boolean => {
      for (let filho = no, pai = no.parent; pai; filho = pai, pai = pai.parent) {
        if (
          ts.isIfStatement(pai) &&
          pai.thenStatement === filho &&
          garanteODono(pai.expression, guardas)
        ) {
          return true;
        }
      }
      return false;
    };
    /** `obj.nome` e `{ nome: valor }` só têm o mesmo nome: não são uso do import. */
    const ehSoNomeDePropriedade = (id: ts.Identifier): boolean =>
      (ts.isPropertyAccessExpression(id.parent) || ts.isPropertyAssignment(id.parent)) &&
      id.parent.name === id;

    const achados: string[] = [];
    const visitar = (no: ts.Node): void => {
      if (ts.isImportDeclaration(no)) return; // o import em si não é uso
      if (ts.isStringLiteralLike(no) && ehOModulo(no.text)) {
        achados.push(FORA_DE_IMPORT_ESTATICO);
      } else if (
        ts.isIdentifier(no) &&
        doModulo.has(no.text) &&
        !ehSoNomeDePropriedade(no) &&
        !atrasDaGuarda(no)
      ) {
        achados.push(no.text);
      }
      ts.forEachChild(no, visitar);
    };
    visitar(arvore);
    return [...new Set(achados)];
  }

  return { FORA_DE_IMPORT_ESTATICO, usosSemGuardaDoDono };
}
