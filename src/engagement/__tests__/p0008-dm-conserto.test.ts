// P-0008/T-04, passo 3 — conserto da gravação do comentário→DM (Playbook de
// @inteligenciafelix §8.17.1, D1 a D6, D9 e D10; testes (a) a (f)).
import { describe, it, expect, vi, afterEach } from "vitest";
import { sendPrivateReply } from "../comment-dm.js";
import { getMetaErrorCode, getMetaErrorSubcode } from "../../publish/error-classifier.js";

function respostaMeta(ok: boolean, body: unknown) {
  return vi.fn(async () => ({ ok, status: ok ? 200 : 400, statusText: "x", json: async () => body }) as Response);
}

afterEach(() => vi.unstubAllGlobals());

describe("D5 — subcódigo do erro da Meta", () => {
  it("200/2018028 (sem papel no app) chega com código e subcódigo", async () => {
    vi.stubGlobal(
      "fetch",
      respostaMeta(false, {
        error: { code: 200, error_subcode: 2018028, message: "Cannot message users who are not admins" },
      })
    );
    const err = await sendPrivateReply("ig", "c1", "oi", "tok").catch((e) => e);
    expect(getMetaErrorCode(err)).toBe(200);
    expect(getMetaErrorSubcode(err)).toBe(2018028);
    expect(String(err)).toContain("[200/2018028]");
    expect(String(err)).not.toContain("tok");
  });

  it("sem subcódigo na resposta: undefined, e o código continua", async () => {
    vi.stubGlobal("fetch", respostaMeta(false, { error: { code: 10, message: "x" } }));
    const err = await sendPrivateReply("ig", "c1", "oi", "tok").catch((e) => e);
    expect(getMetaErrorCode(err)).toBe(10);
    expect(getMetaErrorSubcode(err)).toBeUndefined();
  });

  it("erro que não é da Meta: undefined", () => {
    expect(getMetaErrorSubcode(new Error("rede"))).toBeUndefined();
    expect(getMetaErrorSubcode(null)).toBeUndefined();
  });
});

describe("D4 — message_id e recipient_id separados", () => {
  it("(c) envio certo: os dois ids, cada um no seu campo", async () => {
    vi.stubGlobal("fetch", respostaMeta(true, { recipient_id: "igsid-9", message_id: "mid-1" }));
    expect(await sendPrivateReply("ig", "c1", "oi", "tok")).toEqual({
      messageId: "mid-1",
      recipientId: "igsid-9",
    });
  });

  it("(d) resposta só com recipient_id: message_id nulo (nada confirma entrega)", async () => {
    vi.stubGlobal("fetch", respostaMeta(true, { recipient_id: "igsid-9" }));
    expect(await sendPrivateReply("ig", "c1", "oi", "tok")).toEqual({
      messageId: null,
      recipientId: "igsid-9",
    });
  });

  it("o campo genérico id nunca vira message_id", async () => {
    vi.stubGlobal("fetch", respostaMeta(true, { id: "thread-1" }));
    expect(await sendPrivateReply("ig", "c1", "oi", "tok")).toEqual({
      messageId: null,
      recipientId: null,
    });
  });
});

import { semLinhaGravada } from "../dm-dispatch.js";

describe("D1 — qualquer linha gravada tira o comentário do envio", () => {
  it("failed, enviando, sent e incerto excluem; só o sem linha segue", () => {
    const comentarios = ["c-failed", "c-enviando", "c-sent", "c-incerto", "c-novo"].map((id) => ({ id }));
    expect(
      semLinhaGravada(comentarios, ["c-failed", "c-enviando", "c-sent", "c-incerto"]).map((c) => c.id)
    ).toEqual(["c-novo"]);
  });
});
