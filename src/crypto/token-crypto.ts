// Duplicado entre motor e web — manter em sincronia.
//
// Criptografia em repouso de tokens de acesso (AES-256-GCM).
//
// Formato versionado do valor cifrado:
//   v1:<base64(iv)>:<base64(authTag)>:<base64(ciphertext)>
// - iv: 12 bytes aleatórios (recomendado para GCM)
// - authTag: 16 bytes (tag de autenticação do GCM)
//
// A chave vem de process.env.TOKEN_ENCRYPTION_KEY (base64 de 32 bytes = 256 bits).
// Gere com: openssl rand -base64 32
//
// SEGURANÇA: nunca logar o token nem a chave. decryptToken tolera texto puro
// (valores não versionados) para permitir migração de dados existentes.
import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
} from "node:crypto";

const VERSION_PREFIX = "v1";
const ALGORITHM = "aes-256-gcm";
const IV_LENGTH = 12; // bytes
const KEY_LENGTH = 32; // bytes (256 bits)

/**
 * Lê e valida a chave de TOKEN_ENCRYPTION_KEY. Lança erro claro se ausente
 * ou se não decodificar para exatamente 32 bytes.
 */
function getKey(): Buffer {
  const raw = process.env.TOKEN_ENCRYPTION_KEY;
  if (!raw) {
    throw new Error(
      "TOKEN_ENCRYPTION_KEY ausente. Defina uma chave base64 de 32 bytes " +
        "(gere com: openssl rand -base64 32)."
    );
  }

  let key: Buffer;
  try {
    key = Buffer.from(raw, "base64");
  } catch {
    throw new Error(
      "TOKEN_ENCRYPTION_KEY inválida: não é base64 válido " +
        "(esperado base64 de 32 bytes)."
    );
  }

  if (key.length !== KEY_LENGTH) {
    throw new Error(
      `TOKEN_ENCRYPTION_KEY inválida: decodificou para ${key.length} bytes, ` +
        `esperado ${KEY_LENGTH} (gere com: openssl rand -base64 32).`
    );
  }

  return key;
}

/**
 * true se o valor está no formato versionado (cifrado por este módulo).
 */
export function isEncrypted(value: string): boolean {
  return typeof value === "string" && value.startsWith(`${VERSION_PREFIX}:`);
}

/**
 * Cifra um texto puro e retorna o formato versionado.
 * Lança erro se a chave estiver ausente/inválida.
 */
export function encryptToken(plain: string): string {
  const key = getKey();
  const iv = randomBytes(IV_LENGTH);

  const cipher = createCipheriv(ALGORITHM, key, iv);
  const ciphertext = Buffer.concat([
    cipher.update(plain, "utf8"),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();

  return [
    VERSION_PREFIX,
    iv.toString("base64"),
    authTag.toString("base64"),
    ciphertext.toString("base64"),
  ].join(":");
}

/**
 * Decifra um valor versionado. Tolerância a texto puro: se o valor NÃO estiver
 * no formato versionado, retorna-o como está (migração de dados existentes) e
 * loga UM aviso (sem vazar o valor).
 *
 * Em falha de decifragem (tag inválida / valor corrompido), lança erro claro
 * em vez de retornar lixo.
 */
export function decryptToken(value: string): string {
  if (!isEncrypted(value)) {
    // Tolerância a texto puro — não logar o valor.
    console.warn(
      "decryptToken: valor não está no formato versionado; tratando como " +
        "texto puro (migração de dados legados)."
    );
    return value;
  }

  const parts = value.split(":");
  // Esperado: ["v1", ivB64, tagB64, ctB64]
  if (parts.length !== 4) {
    throw new Error(
      "decryptToken: valor versionado malformado (estrutura inválida)."
    );
  }

  const [, ivB64, tagB64, ctB64] = parts;

  try {
    const key = getKey();
    const iv = Buffer.from(ivB64, "base64");
    const authTag = Buffer.from(tagB64, "base64");
    const ciphertext = Buffer.from(ctB64, "base64");

    const decipher = createDecipheriv(ALGORITHM, key, iv);
    decipher.setAuthTag(authTag);

    const plain = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]);
    return plain.toString("utf8");
  } catch (error) {
    // Não vazar valor nem chave; só a natureza do erro.
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(
      `decryptToken: falha ao decifrar (tag inválida ou valor corrompido): ${reason}`
    );
  }
}
