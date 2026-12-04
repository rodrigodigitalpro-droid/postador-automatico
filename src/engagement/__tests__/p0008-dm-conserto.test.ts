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

import {
  atenderComReserva,
  corteDaReservaIncerta,
  type DmStore,
  type Classificador,
} from "../dm-dispatch.js";

/** dm_replies de mentira: comment_id único, como no banco. */
function bancoDeMentira(opts: { falharConcluir?: boolean } = {}) {
  const linhas = new Map<string, { id: string; commentId: string; status: string; [k: string]: unknown }>();
  let n = 0;
  const store: DmStore = {
    async reservar(r) {
      if ([...linhas.values()].some((l) => l.commentId === r.commentId)) return null;
      const id = `row-${++n}`;
      linhas.set(id, { id, ...r, status: "enviando" });
      return id;
    },
    async concluir(id, campos) {
      if (opts.falharConcluir) throw new Error("banco fora do ar");
      Object.assign(linhas.get(id)!, campos);
    },
    async liberar(id) {
      linhas.delete(id);
    },
  };
  return { store, linhas };
}

const classificar: Classificador = {
  codigo: (e) => (e as { metaErrorCode?: number })?.metaErrorCode,
  subcodigo: (e) => (e as { metaErrorSubcode?: number })?.metaErrorSubcode,
  ehRateLimit: (c) => c === 4 || c === 17 || c === 32 || c === 613,
  ehPermissao: (c) => [3, 10, 200, 803].includes(c),
};
const erroMeta = (code: number, sub?: number) =>
  Object.assign(new Error(`[${code}]`), { metaErrorCode: code, ...(sub ? { metaErrorSubcode: sub } : {}) });
const dados = { commentId: "c1", publicationId: "p1", userId: "u1", commentUsername: "fulano" };

/** Um ciclo do cron para um comentário: filtro D1 + atendimento com reserva. */
async function ciclo(store: DmStore, linhas: Map<string, { commentId: string }>, enviar: () => Promise<{ messageId: string | null; recipientId: string | null }>) {
  const pendentes = semLinhaGravada([{ id: "c1" }], [...linhas.values()].map((l) => l.commentId));
  if (pendentes.length === 0) return null;
  return atenderComReserva(dados, store, enviar, classificar);
}

describe("D2 + D9 — reserva antes do envio", () => {
  it("(a) 2 ciclos com envio que falha: 1 linha failed e 1 chamada de envio", async () => {
    const { store, linhas } = bancoDeMentira();
    const enviar = vi.fn(async () => {
      throw erroMeta(100, 2534025);
    });
    const r1 = await ciclo(store, linhas, enviar);
    const r2 = await ciclo(store, linhas, enviar);
    expect(r1).toMatchObject({ tipo: "falhou", metaCode: 100, metaSubcode: 2534025, gravado: true });
    expect(r2).toBeNull(); // o comentário não volta (D1)
    expect(enviar).toHaveBeenCalledTimes(1);
    expect([...linhas.values()]).toEqual([
      expect.objectContaining({ commentId: "c1", status: "failed", metaCode: 100, metaSubcode: 2534025 }),
    ]);
  });

  it("envio certo: a reserva vira sent com os dois ids (nunca uma 2ª linha)", async () => {
    const { store, linhas } = bancoDeMentira();
    const r = await atenderComReserva(dados, store, async () => ({ messageId: "mid", recipientId: "igsid" }), classificar);
    expect(r).toEqual({ tipo: "enviado", messageId: "mid", recipientId: "igsid", gravado: true });
    expect([...linhas.values()]).toEqual([
      expect.objectContaining({ status: "sent", messageId: "mid", recipientIgsid: "igsid", commentUsername: "fulano" }),
    ]);
  });

  it("(e) a gravação falha depois do envio: a linha fica enviando e 0 reenvios", async () => {
    const { store, linhas } = bancoDeMentira({ falharConcluir: true });
    const enviar = vi.fn(async () => ({ messageId: "mid", recipientId: "igsid" }));
    const r1 = await ciclo(store, linhas, enviar);
    const r2 = await ciclo(store, linhas, enviar);
    expect(r1).toMatchObject({ tipo: "enviado", gravado: false });
    expect(r2).toBeNull();
    expect(enviar).toHaveBeenCalledTimes(1);
    expect([...linhas.values()][0].status).toBe("enviando");
  });

  it("corrida: a reserva não volta → não chama a Meta", async () => {
    const { store } = bancoDeMentira();
    await store.reservar(dados); // outro ciclo pegou antes
    const enviar = vi.fn(async () => ({ messageId: "m", recipientId: "r" }));
    expect(await atenderComReserva(dados, store, enviar, classificar)).toEqual({ tipo: "ja_reservado" });
    expect(enviar).not.toHaveBeenCalled();
  });

  it("rate-limit: a reserva é apagada (a Meta recusou; o comentário volta depois)", async () => {
    const { store, linhas } = bancoDeMentira();
    const r = await atenderComReserva(dados, store, async () => {
      throw erroMeta(4);
    }, classificar);
    expect(r).toEqual({ tipo: "rate_limit", metaCode: 4 });
    expect(linhas.size).toBe(0);
  });

  it("D9: o corte da reserva incerta é 1 hora antes de agora", () => {
    const agora = new Date("2026-12-04T10:00:00Z");
    expect(corteDaReservaIncerta(agora).toISOString()).toBe("2026-12-04T09:00:00.000Z");
  });
});

describe("D3 — erro de permissão no envio grava failed", () => {
  it("(b) erro 200/2018028: linha failed com meta_code 200 e o comentário não volta", async () => {
    const { store, linhas } = bancoDeMentira();
    const enviar = vi.fn(async () => {
      throw erroMeta(200, 2018028);
    });
    const r1 = await ciclo(store, linhas, enviar);
    const r2 = await ciclo(store, linhas, enviar);
    expect(r1).toEqual({ tipo: "permissao", metaCode: 200, metaSubcode: 2018028, gravado: true });
    expect(r2).toBeNull();
    expect(enviar).toHaveBeenCalledTimes(1);
    expect([...linhas.values()]).toEqual([
      expect.objectContaining({ status: "failed", metaCode: 200, metaSubcode: 2018028 }),
    ]);
  });
});

import { contaNoTeto } from "../dm-dispatch.js";

describe("D6 — o teto por execução conta tentativas", () => {
  it("enviada e falha somam; reserva tomada, permissão e rate-limit não", () => {
    expect(contaNoTeto({ tipo: "enviado", messageId: null, recipientId: null, gravado: true })).toBe(true);
    expect(contaNoTeto({ tipo: "falhou", metaCode: 100, metaSubcode: null, gravado: true })).toBe(true);
    expect(contaNoTeto({ tipo: "ja_reservado" })).toBe(false);
    expect(contaNoTeto({ tipo: "rate_limit", metaCode: 4 })).toBe(false);
    expect(contaNoTeto({ tipo: "permissao", metaCode: 200, metaSubcode: null, gravado: true })).toBe(false);
  });
});

import { semComentarioDoFunilDm } from "../dm-dispatch.js";

describe("D10 — sem resposta pública dupla", () => {
  it("(f) 'LINK' num post com dm_keyword LINK: 0 respostas do reply-comments", () => {
    const comentarios = [
      { id: "c1", text: "LINK" },
      { id: "c2", text: "quero o link por favor" },
      { id: "c3", text: "que ferramenta incrível" },
    ];
    expect(semComentarioDoFunilDm(comentarios, "LINK", []).map((c) => c.id)).toEqual(["c3"]);
  });

  it("comentário com linha na dm_replies também sai, mesmo sem a palavra", () => {
    const comentarios = [
      { id: "c1", text: "valeu!" },
      { id: "c2", text: "show" },
    ];
    expect(semComentarioDoFunilDm(comentarios, "LINK", ["c1"]).map((c) => c.id)).toEqual(["c2"]);
  });

  it("post sem dm_keyword: só a dm_replies pesa ('linkedin' nunca casa 'link')", () => {
    const comentarios = [
      { id: "c1", text: "LINK" },
      { id: "c2", text: "me acha no linkedin" },
    ];
    expect(semComentarioDoFunilDm(comentarios, null, []).map((c) => c.id)).toEqual(["c1", "c2"]);
    expect(semComentarioDoFunilDm(comentarios, "LINK", []).map((c) => c.id)).toEqual(["c2"]);
  });
});
