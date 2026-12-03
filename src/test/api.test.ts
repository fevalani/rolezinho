/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";

// ── mock do Supabase usado pelo notion-proxy ─────────────────────
const sb = {
  user: { id: "u1" } as
    | { id: string; email?: string; user_metadata?: { name?: string } }
    | null,
  conn: { access_token: "secret_tok" } as { access_token: string } | null,
  upsertError: null as { message: string } | null,
  upserts: [] as unknown[],
  deleteError: null as { message: string } | null,
  deletes: [] as [string, unknown][],
  tables: [] as string[],
  insertError: null as { message: string } | null,
  inserts: [] as unknown[],
  rpcs: [] as unknown[],
  passkeys: [] as { id: string; transports?: string[] }[],
  passkeysError: null as { message: string } | null,
  eqs: [] as [string, unknown][],
};
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    auth: { getUser: async () => ({ data: { user: sb.user } }) },
    rpc: async (...a: unknown[]) => {
      sb.rpcs.push(a);
      return { data: null };
    },
    from: (table: string) => {
      sb.tables.push(table);
      const del: any = {
        eq: (col: string, val: unknown) => {
          sb.deletes.push([col, val]);
          return del;
        },
        lt: (col: string, val: unknown) => {
          sb.deletes.push([`${col}<`, val]);
          return del;
        },
        then: (resolve: (v: unknown) => unknown) => resolve({ error: sb.deleteError }),
      };
      const chain: any = {
        select: () => chain,
        eq: (col: string, val: unknown) => {
          if (table === "user_passkeys") sb.eqs.push([col, val]);
          return chain;
        },
        then:
          table === "user_passkeys"
            ? (resolve: (v: unknown) => unknown) =>
                resolve({ data: sb.passkeys, error: sb.passkeysError })
            : undefined,
        delete: () => del,
        insert: (row: unknown) => {
          sb.inserts.push(row);
          return chain;
        },
        single: async () => ({
          data: sb.insertError ? null : { id: "ch1" },
          error: sb.insertError,
        }),
        maybeSingle: async () => ({ data: sb.conn }),
        upsert: async (row: unknown) => {
          sb.upserts.push(row);
          return { error: sb.upsertError };
        },
      };
      return chain;
    },
  }),
}));

import fdProxy from "../../api/fd-proxy";
import sportsdb from "../../api/sportsdb-proxy";
import lance from "../../api/lance-proxy";
import notion from "../../api/notion-proxy";
import { GET as ogAgenda } from "../../api/og-agenda";
import removePasskey from "../../api/webauthn/remove-passkey";
import registerOptions from "../../api/webauthn/register-options";

function mockRes() {
  const res: any = { statusCode: 200, body: undefined, headers: {} as Record<string, string> };
  res.status = (c: number) => {
    res.statusCode = c;
    return res;
  };
  res.json = (b: unknown) => {
    res.body = b;
    return res;
  };
  res.send = (b: unknown) => {
    res.body = b;
    return res;
  };
  res.setHeader = (k: string, v: string) => {
    res.headers[k] = v;
  };
  return res;
}

const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  sb.user = { id: "u1" };
  sb.conn = { access_token: "secret_tok" };
  sb.upsertError = null;
  sb.upserts = [];
  sb.deleteError = null;
  sb.deletes = [];
  sb.tables = [];
  sb.insertError = null;
  sb.inserts = [];
  sb.rpcs = [];
  sb.passkeys = [];
  sb.passkeysError = null;
  sb.eqs = [];
});
afterEach(() => vi.unstubAllGlobals());

const authed = (query: Record<string, unknown>) =>
  ({ query, headers: { authorization: "Bearer jwt-ok" } }) as any;

describe("api/fd-proxy", () => {
  it("sem token responde 401 e não chama a API externa", async () => {
    const res = mockRes();
    await fdProxy({ query: { path: "/matches/1" }, headers: {} } as any, res);
    expect(res.statusCode).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("token inválido responde 401", async () => {
    sb.user = null;
    const res = mockRes();
    await fdProxy(authed({ path: "/matches/1" }), res);
    expect(res.statusCode).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("repassa o path permitido com a chave do servidor", async () => {
    process.env.VITE_FOOTBALL_DATA_KEY = "KEY123";
    fetchMock.mockResolvedValue({ status: 200, json: async () => ({ matches: [] }) });
    const res = mockRes();
    await fdProxy(authed({ path: "/competitions/WC/matches?season=2026" }), res);
    expect(fetchMock.mock.calls[0][0]).toBe(
      "https://api.football-data.org/v4/competitions/WC/matches?season=2026",
    );
    expect(fetchMock.mock.calls[0][1].headers).toEqual({ "X-Auth-Token": "KEY123" });
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ matches: [] });
    expect(res.headers["Cache-Control"]).toContain("max-age=60");
  });
  it("prefere FOOTBALL_DATA_KEY (sem prefixo VITE_) quando existe", async () => {
    process.env.FOOTBALL_DATA_KEY = "SERVER";
    fetchMock.mockResolvedValue({ status: 200, json: async () => ({}) });
    await fdProxy(authed({ path: "/matches/42" }), mockRes());
    expect(fetchMock.mock.calls[0][1].headers).toEqual({ "X-Auth-Token": "SERVER" });
    delete process.env.FOOTBALL_DATA_KEY;
  });
  it.each([
    "/competitions",
    "/teams/1",
    "/competitions/WC/matches/../../areas",
    "//evil.com/x",
    "/matches/1?x=<script>",
    "",
  ])("path fora da whitelist (%s) responde 400", async (path) => {
    const res = mockRes();
    await fdProxy(authed({ path }), res);
    expect(res.statusCode).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("path em array (?path=a&path=b) é rejeitado", async () => {
    const res = mockRes();
    await fdProxy(authed({ path: ["/matches/1", "/matches/2"] }), res);
    expect(res.statusCode).toBe(400);
  });
  it("devolve o status do upstream (ex.: 429), sem cache", async () => {
    fetchMock.mockResolvedValue({ status: 429, json: async () => ({ message: "rate" }) });
    const res = mockRes();
    await fdProxy(authed({ path: "/matches/1" }), res);
    expect(res.statusCode).toBe(429);
    expect(res.headers["Cache-Control"]).toBeUndefined();
  });
  it("API externa fora do ar vira 502 curto", async () => {
    fetchMock.mockRejectedValue(new Error("timeout"));
    const res = mockRes();
    await fdProxy(authed({ path: "/matches/1" }), res);
    expect(res.statusCode).toBe(502);
    expect(res.body).toEqual({ error: "Serviço externo indisponível" });
  });
});

describe("api/sportsdb-proxy", () => {
  it("sem token responde 401", async () => {
    const res = mockRes();
    await sportsdb({ query: { path: "/eventsday.php?d=2026-06-11&s=Soccer" }, headers: {} } as any, res);
    expect(res.statusCode).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("repassa para o TheSportsDB", async () => {
    fetchMock.mockResolvedValue({ status: 200, json: async () => ({ ok: 1 }) });
    const res = mockRes();
    await sportsdb(authed({ path: "/eventsday.php?d=2026-06-11&s=Soccer" }), res);
    expect(fetchMock.mock.calls[0][0]).toBe(
      "https://www.thesportsdb.com/api/v1/json/3/eventsday.php?d=2026-06-11&s=Soccer",
    );
    expect(res.body).toEqual({ ok: 1 });
    expect(res.headers["Cache-Control"]).toContain("max-age=60");
  });
  it.each(["/../admin", "/eventsday", "https://evil.com", "/x.php?a=<b>"])(
    "path inválido (%s) responde 400",
    async (path) => {
      const res = mockRes();
      await sportsdb(authed({ path }), res);
      expect(res.statusCode).toBe(400);
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );
  it("upstream fora do ar vira 502", async () => {
    fetchMock.mockRejectedValue(new Error("down"));
    const res = mockRes();
    await sportsdb(authed({ path: "/eventsday.php?d=2026-06-11&s=Soccer" }), res);
    expect(res.statusCode).toBe(502);
  });
});

describe("api/lance-proxy", () => {
  it("devolve o HTML com cache curto", async () => {
    fetchMock.mockResolvedValue({ text: async () => "<html>tabela</html>" });
    const res = mockRes();
    await lance({} as any, res);
    expect(res.statusCode).toBe(200);
    expect(res.body).toBe("<html>tabela</html>");
    expect(res.headers["Content-Type"]).toContain("text/html");
    expect(res.headers["Cache-Control"]).toContain("s-maxage=180");
  });
});

describe("api/og-agenda", () => {
  const req = (qs: string) =>
    new Request(`https://rolezinho-amigos.vercel.app/api/og-agenda${qs}`, {
      headers: { host: "rolezinho-amigos.vercel.app", "x-forwarded-proto": "https" },
    });
  const baseHtml = "<html><head><title>Rolezinho</title></head><body></body></html>";

  it("injeta as meta tags do evento", async () => {
    fetchMock.mockResolvedValue({ text: async () => baseHtml });
    const r = await ogAgenda(
      req("?evento=ev1&t=Churrasco&d=2026-12-20&h=19:30&l=Casa%20do%20Ze&x=Leve%20bebida"),
    );
    const html = await r.text();
    expect(html).toContain('<meta property="og:title" content="🎉 Churrasco" />');
    expect(html).toContain("19:30");
    expect(html).toContain("Casa do Ze");
    expect(html).toContain("Leve bebida");
    expect(html).toContain("/api/og-agenda-image?d=2026-12-20&amp;h=19%3A30");
    expect(html).toContain("https://rolezinho-amigos.vercel.app/agenda?evento=ev1");
    expect(html).not.toContain("<title>Rolezinho</title>");
    expect(r.headers.get("Content-Type")).toContain("text/html");
  });
  it("escapa HTML do título (sem injeção)", async () => {
    fetchMock.mockResolvedValue({ text: async () => baseHtml });
    const r = await ogAgenda(req("?evento=1&t=%3Cscript%3Ealert(1)%3C/script%3E&d=2026-12-20"));
    const html = await r.text();
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;");
  });
  it("sem dados válidos devolve o index.html intacto", async () => {
    fetchMock.mockResolvedValue({ text: async () => baseHtml });
    expect((await (await ogAgenda(req("?evento=1"))).text())).toBe(baseHtml);
    expect((await (await ogAgenda(req("?evento=1&t=X&d=20/12/2026"))).text())).toBe(baseHtml);
  });
});

describe("api/notion-proxy", () => {
  const call = async (body: any, headers: Record<string, string> = { authorization: "Bearer jwt" }, method = "POST") => {
    const res = mockRes();
    await notion({ method, headers, body } as any, res);
    return res;
  };

  it("só aceita POST", async () => {
    expect((await call({}, {}, "GET")).statusCode).toBe(405);
  });
  it("exige autenticação", async () => {
    expect((await call({ action: "list", tableId: "t" }, {})).statusCode).toBe(401);
  });
  it("rejeita sessão inválida", async () => {
    sb.user = null;
    const res = await call({ action: "list", tableId: "t" });
    expect(res.statusCode).toBe(401);
    expect(res.body).toEqual({ error: "Sessão inválida" });
  });
  it("exige tableId", async () => {
    expect((await call({ action: "list" })).statusCode).toBe(400);
  });
  it("connect: exige token", async () => {
    const res = await call({ action: "connect", tableId: "t", token: "  " });
    expect(res.statusCode).toBe(400);
    expect(res.body).toEqual({ error: "Token obrigatório" });
  });
  it("connect: token recusado pelo Notion", async () => {
    fetchMock.mockResolvedValue({ status: 401, json: async () => ({}) });
    const res = await call({ action: "connect", tableId: "t", token: "bad" });
    expect(res.statusCode).toBe(400);
    expect(res.body).toEqual({ error: "Token inválido no Notion" });
    expect(sb.upserts).toHaveLength(0);
  });
  it("connect: salva a conexão e devolve o workspace", async () => {
    fetchMock.mockResolvedValue({
      status: 200,
      json: async () => ({ name: "Bot", bot: { workspace_name: "Mesa do Zé" } }),
    });
    const res = await call({ action: "connect", tableId: "t1", token: " tok " });
    expect(res.body).toEqual({ workspace_name: "Mesa do Zé", bot_name: "Bot" });
    expect(sb.upserts[0]).toMatchObject({ table_id: "t1", owner_id: "u1", access_token: "tok" });
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe("Bearer tok");
  });
  it("connect: quem não é mestre recebe 403", async () => {
    fetchMock.mockResolvedValue({ status: 200, json: async () => ({ name: "Bot" }) });
    sb.upsertError = { message: "rls" };
    const res = await call({ action: "connect", tableId: "t1", token: "tok" });
    expect(res.statusCode).toBe(403);
  });
  it("sem conexão salva = 404", async () => {
    sb.conn = null;
    const res = await call({ action: "list", tableId: "t1" });
    expect(res.statusCode).toBe(404);
  });
  it("ação desconhecida = 400", async () => {
    const res = await call({ action: "hackear", tableId: "t1" });
    expect(res.statusCode).toBe(400);
    expect(res.body).toEqual({ error: "Ação inválida" });
  });
  it("sync_page exige notionId e runId", async () => {
    const res = await call({ action: "sync_page", tableId: "t1" });
    expect(res.statusCode).toBe(400);
  });
});

describe("api/webauthn/remove-passkey", () => {
  beforeAll(() => {
    process.env.SUPABASE_URL ??= "http://localhost:54321";
    process.env.SUPABASE_SERVICE_ROLE_KEY ??= "service-key-teste";
  });

  let errSpy: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => errSpy.mockRestore());

  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");

    const jwt = (amr?: unknown) => `${b64({ alg: "HS256" })}.${b64({ amr })}.sig`;
  const nowS = () => Math.floor(Date.now() / 1000);
  const recent = () => jwt([{ method: "password", timestamp: nowS() - 10 }]);

  const call = async (
    body: any = { id: "pk1" },
    token: string | null = recent(),
    method = "POST",
  ) => {
    const res = mockRes();
    const headers = token === null ? {} : { authorization: `Bearer ${token}` };
    await removePasskey({ method, headers, body } as any, res);
    return res;
  };

  it("só aceita POST", async () => {
    expect((await call({}, recent(), "GET")).statusCode).toBe(405);
  });
  it("sem token responde 401", async () => {
    expect((await call({ id: "pk1" }, null)).statusCode).toBe(401);
    expect(sb.deletes).toHaveLength(0);
  });
  it("sessão inválida responde 401", async () => {
    sb.user = null;
    expect((await call()).statusCode).toBe(401);
    expect(sb.deletes).toHaveLength(0);
  });
  it.each([
    ["sem amr", jwt()],
    ["amr de outro método", jwt([{ method: "otp", timestamp: nowS() }])],
    ["senha antiga (10 min)", jwt([{ method: "password", timestamp: nowS() - 600 }])],
    ["amr sem timestamp", jwt([{ method: "password" }])],
    ["token malformado", "abc"],
  ])("%s responde 403 e não apaga nada", async (_n, token) => {
    const res = await call({ id: "pk1" }, token);
    expect(res.statusCode).toBe(403);
    expect(sb.deletes).toHaveLength(0);
  });
  it.each([{}, { id: "" }, { id: 123 }, { id: ["a"] }, null])(
    "id inválido (%j) responde 400",
    async (body) => {
      const res = await call(body);
      expect(res.statusCode).toBe(400);
      expect(sb.deletes).toHaveLength(0);
    },
  );
  it("remove só a chave do id, filtrando pelo usuário do token", async () => {
    const res = await call({ id: "pk1" });
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ removed: true });
    expect(sb.tables).toContain("user_passkeys");
    expect(sb.deletes).toEqual([
      ["user_id", "u1"],
      ["id", "pk1"],
    ]);
  });
  it("ignora user_id enviado no body", async () => {
    await call({ id: "pk1", user_id: "outro" });
    expect(sb.deletes).toContainEqual(["user_id", "u1"]);
    expect(sb.deletes).not.toContainEqual(["user_id", "outro"]);
  });
  it("erro do banco vira 500 sem vazar a mensagem", async () => {
    sb.deleteError = { message: "detalhe interno do banco" };
    const res = await call();
    expect(res.statusCode).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain("interno");
  });
});

describe("api/webauthn/register-options", () => {
  beforeAll(() => {
    process.env.SUPABASE_URL ??= "http://localhost:54321";
    process.env.SUPABASE_SERVICE_ROLE_KEY ??= "service-key-teste";
  });

  let errSpy: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    sb.user = { id: "u1", email: "ze@test.com", user_metadata: { name: "Zé" } };
  });
  afterEach(() => errSpy.mockRestore());

  const call = async (token: string | null = "jwt", method = "POST") => {
    const res = mockRes();
    const headers = token === null ? {} : { authorization: `Bearer ${token}` };
    await registerOptions({ method, headers, body: {} } as any, res);
    return res;
  };

  it("só aceita POST", async () => {
    expect((await call("jwt", "GET")).statusCode).toBe(405);
  });
  it("sem token responde 401", async () => {
    expect((await call(null)).statusCode).toBe(401);
    expect(sb.inserts).toHaveLength(0);
  });
  it("sessão inválida responde 401", async () => {
    sb.user = null;
    expect((await call()).statusCode).toBe(401);
  });
  it("usuário sem e-mail responde 401", async () => {
    sb.user = { id: "u1" };
    expect((await call()).statusCode).toBe(401);
  });
  it("primeira chave: exige chave descobrível e verificação do usuário", async () => {
    const res = await call();
    expect(res.statusCode).toBe(200);
    const o = res.body.options;
    expect(o.authenticatorSelection.residentKey).toBe("required");
    expect(o.authenticatorSelection.userVerification).toBe("required");
    expect(o.excludeCredentials ?? []).toHaveLength(0);
  });
  it("segunda chave é permitida e exclui as já cadastradas", async () => {
    sb.passkeys = [{ id: "cred-1", transports: ["internal"] }];
    const res = await call();
    expect(res.statusCode).toBe(200);
    expect(res.body.options.excludeCredentials.map((c: any) => c.id)).toEqual(["cred-1"]);
  });
  it("lista só as chaves do usuário do token", async () => {
    await call();
    expect(sb.eqs).toContainEqual(["user_id", "u1"]);
  });
  it("grava o desafio com o user_id e apaga os vencidos", async () => {
    await call();
    expect(sb.inserts[0]).toMatchObject({ user_id: "u1" });
    expect(sb.deletes.some(([c]) => c === "expires_at<")).toBe(true);
  });
  it("erro ao listar chaves vira 500 genérico", async () => {
    sb.passkeysError = { message: "detalhe interno do banco" };
    const res = await call();
    expect(res.statusCode).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain("interno");
  });
  it("erro ao salvar o desafio vira 500 genérico", async () => {
    sb.passkeysError = { message: "SEGREDO_DO_BANCO" };
    const res = await call();
    expect(res.statusCode).toBe(500);
    expect(res.body).toEqual({ error: "Erro ao verificar chaves de acesso"});
  });
  it("erro ao salvar o desafio vira 500 genérico", async () => {
    sb.insertError = {message: "SEGREDO_DO_BAANCO"};
    const res = await call();
    expect(res.statusCode).toBe(500);
    expect(res.body).toEqual({ error: "Erro ao gerar chave"});
  })
});