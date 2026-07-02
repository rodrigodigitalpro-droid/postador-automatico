// Teste da API Atomesus (Cipher) — chat completions estilo OpenAI. Lê
// ATOMESUS_API_KEY do env. Mede: funciona? latência? copy PT-BR? respeita JSON?
const key = process.env.ATOMESUS_API_KEY;
if (!key) {
  console.error("ERRO: ATOMESUS_API_KEY ausente");
  process.exit(1);
}

const system =
  "Você é um redator de social media para IA. Sua resposta DEVE ser UM ÚNICO objeto " +
  "JSON e NADA MAIS — comece com { e termine com }. Sem markdown, sem comentário, " +
  "sem texto antes ou depois. Campos EXATOS: " +
  '{"hookFrase": string (5-9 palavras CAIXA ALTA PT-BR), "script": string (roteiro ' +
  "narrado 30-45s ~90 palavras PT-BR, gancho→valor→CTA), \"caption\": string (legenda " +
  'curta CTA honesta), "hashtags": array de 3 strings}. NÃO invente fatos: só afirme o ' +
  "que tem certeza sobre a ferramenta. Proibido clichê 'no mundo de hoje'.";
const user =
  "Reel sobre a Perplexity (busca com IA que cita fontes). PT-BR, direto. " +
  "Responda SÓ o JSON.";

const t0 = Date.now();
const res = await fetch("https://api.atomesus.com/v1/chat/completions", {
  method: "POST",
  headers: {
    Authorization: `Bearer ${key}`,
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    model: "cipher",
    messages: [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
    temperature: 0.2,
  }),
});
const ms = Date.now() - t0;

console.log("HTTP_STATUS:", res.status, "| LATENCIA_MS:", ms);
console.log("COST_HEADER:", res.headers.get("x-request-cost-inr") ?? "(n/a)");
const bodyText = await res.text();
if (!res.ok) {
  console.error("ERRO_CORPO:", bodyText.slice(0, 800));
  process.exit(2);
}

let parsed;
try {
  parsed = JSON.parse(bodyText);
} catch {
  console.error("RESPOSTA_NAO_JSON_DA_API:", bodyText.slice(0, 800));
  process.exit(3);
}

const content = parsed?.choices?.[0]?.message?.content ?? "(sem content)";
console.log("\n=== CONTENT BRUTO DO CIPHER ===\n" + content);

// Tenta extrair/validar o JSON que pedimos (o modelo deve ter devolvido JSON).
const cleaned = content.trim().replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
try {
  const obj = JSON.parse(cleaned);
  console.log("\n=== JSON VÁLIDO? SIM ===");
  console.log("hookFrase:", obj.hookFrase);
  console.log("script:", obj.script);
  console.log("caption:", obj.caption);
  console.log("hashtags:", JSON.stringify(obj.hashtags));
  console.log("\nTEM_TODOS_CAMPOS:", ["hookFrase","script","caption","hashtags"].every((k)=>k in obj));
} catch {
  console.log("\n=== JSON VÁLIDO? NÃO (o modelo não devolveu JSON limpo) ===");
}
console.log("\nUSAGE:", JSON.stringify(parsed?.usage ?? {}));
