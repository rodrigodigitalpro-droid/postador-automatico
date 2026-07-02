// Liga VIDEO_STYLE=slideshow no ambiente PROD do Trigger.dev (runtime, sem deploy).
import { envvars, configure } from "@trigger.dev/sdk";
configure({ secretKey: process.env.TRIGGER_SECRET_KEY });
const PROJECT = "proj_jpkqvjiwjdqcxuclruzn";
const SLUG = "prod";
const NAME = "VIDEO_STYLE";
const VALUE = "slideshow";

try {
  const r = await envvars.create(PROJECT, SLUG, { name: NAME, value: VALUE });
  console.log("CRIADO:", JSON.stringify(r));
} catch (e) {
  console.log("create falhou (provável já existe):", e?.message || String(e));
  try {
    const r = await envvars.update(PROJECT, SLUG, NAME, { value: VALUE });
    console.log("ATUALIZADO:", JSON.stringify(r));
  } catch (e2) {
    console.log("update falhou:", e2?.message || String(e2));
  }
}
// confirma
try {
  const cur = await envvars.retrieve(PROJECT, SLUG, NAME);
  console.log("VALOR ATUAL:", JSON.stringify(cur));
} catch (e) {
  console.log("retrieve falhou:", e?.message || String(e));
}
