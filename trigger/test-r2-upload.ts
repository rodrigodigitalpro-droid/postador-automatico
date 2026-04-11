import { task } from "@trigger.dev/sdk";
import { uploadToR2 } from "../src/r2-client";

/**
 * Task de teste do upload R2.
 * Smoke test: faz upload de um arquivo de texto simples e retorna a URL pública.
 * Verificação manual: curl -I <url_retornada> deve retornar HTTP 200.
 */
export const testR2UploadTask = task({
  id: "test-r2-upload",
  run: async (payload: { filename?: string }) => {
    const filename = payload.filename ?? `test-${Date.now()}.txt`;
    const key = `smoke-tests/${filename}`;
    const content = `Arquivo de teste criado em ${new Date().toISOString()}`;

    console.log(`[test-r2-upload] Fazendo upload: ${key}`);

    const url = await uploadToR2(
      key,
      Buffer.from(content, "utf-8"),
      "text/plain"
    );

    console.log(`[test-r2-upload] Upload concluído: ${url}`);
    console.log(`[test-r2-upload] Verificar com: curl -I ${url}`);

    return {
      success: true,
      key,
      url,
      message: `Verificar manualmente: curl -I ${url}`,
    };
  },
});
