// Teste pontual da chave LMNT + voz clonada. Lê LMNT_API_KEY e LMNT_VOICE_ID do
// env (NÃO hardcode — a chave é secreta). Salva um MP3 pra conferência auditiva.
const apiKey = process.env.LMNT_API_KEY;
const voiceId = process.env.LMNT_VOICE_ID || "v_fS5pVoQrmzRaozkusveg8i";
if (!apiKey) {
  console.error("ERRO: LMNT_API_KEY ausente no env");
  process.exit(1);
}

const text =
  "Fala pessoal, aqui é o Rodrigo. Os agentes de inteligência artificial já " +
  "saíram do laboratório e estão mudando o jogo nas empresas agora.";

const res = await fetch("https://api.lmnt.com/v1/ai/speech/bytes", {
  method: "POST",
  headers: {
    "X-API-Key": apiKey,
    "lmnt-version": "1.1",
    "Content-Type": "application/json",
    Accept: "audio/mpeg",
  },
  body: JSON.stringify({
    text,
    voice: voiceId,
    model: "blizzard",
    format: "mp3",
    language: "pt",
    sample_rate: 24000,
  }),
});

console.log("HTTP_STATUS:", res.status);
if (!res.ok) {
  const body = await res.text();
  console.error("LMNT_ERRO:", body.slice(0, 500));
  process.exit(2);
}

const buf = Buffer.from(await res.arrayBuffer());
console.log("MP3_BYTES:", buf.length);
const fs = await import("fs/promises");
const out = "/tmp/reel-qa/lmnt-test.mp3";
await fs.writeFile(out, buf);
console.log("SALVO_EM:", out);
console.log(buf.length > 2000 ? "OK_VOZ_GERADA" : "SUSPEITO_MP3_PEQUENO");
