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
