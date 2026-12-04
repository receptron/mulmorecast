import { afterEach, describe, expect, it, type Mock, vi } from "vitest";
import { providers } from "../examples/plugins/openai_compatible.js";
import { isRecord } from "../src/is_record.js";
import { buildRegistry, pickTextProvider } from "../src/providers/registry.js";
import type { ProviderOptions, TextModel } from "../src/providers/types.js";

const noCommands = { run: () => Promise.reject(new Error("no command should run")) };

const createModel = (options: ProviderOptions): TextModel => pickTextProvider(buildRegistry(providers), "openai-compatible").create(options, noCommands);

const sentBody = (init: unknown): unknown => (isRecord(init) && typeof init["body"] === "string" ? JSON.parse(init["body"]) : undefined);

const answerWith = (body: unknown, status = 200): Mock<typeof fetch> =>
  vi.fn<typeof fetch>(() => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("the example openai-compatible plugin", () => {
  it("posts the prompt to the chat endpoint and returns the answer", async () => {
    const fetchMock = answerWith({ choices: [{ message: { content: "hello" } }] });
    vi.stubGlobal("fetch", fetchMock);
    vi.stubEnv("MY_KEY", "secret");
    const model = createModel({ baseUrl: "http://localhost:1234/v1/", model: "m1", apiKeyEnv: "MY_KEY" });
    await expect(model.ask("hi")).resolves.toBe("hello");
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe("http://localhost:1234/v1/chat/completions");
    expect(init).toMatchObject({ method: "POST", headers: { authorization: "Bearer secret" } });
    expect(sentBody(init)).toStrictEqual({ model: "m1", messages: [{ role: "user", content: "hi" }] });
  });

  it("names the URL and status when the server refuses, without quoting its body", async () => {
    vi.stubGlobal("fetch", answerWith({ error: "invalid key sk-secret-123" }, 401));
    const failure = createModel({ model: "m1" }).ask("hi");
    await expect(failure).rejects.toThrow("https://api.openai.com/v1/chat/completions: HTTP 401");
    await expect(failure).rejects.not.toThrow("sk-secret-123");
  });

  it.each([
    [404, { error: "x" }],
    [200, { choices: [] }],
  ])("keeps credentials and a query in baseUrl out of the error (status %i)", async (status, body) => {
    vi.stubGlobal("fetch", answerWith(body, status));
    const failure = createModel({ model: "m1", baseUrl: "https://user:pa55@api.example.test/v1?sig=s3cret#frag" }).ask("hi");
    await expect(failure).rejects.toThrow("https://api.example.test/v1/chat/completions");
    await expect(failure).rejects.not.toThrow(/pa55|s3cret|user:/);
  });

  it("puts the endpoint on the path and keeps a query in baseUrl as a query", async () => {
    const fetchMock = answerWith({ choices: [{ message: { content: "ok" } }] });
    vi.stubGlobal("fetch", fetchMock);
    await createModel({ model: "m1", baseUrl: "https://api.example.test/v1/?api-version=2024#frag" }).ask("hi");
    expect(fetchMock.mock.calls[0]?.[0]).toBe("https://api.example.test/v1/chat/completions?api-version=2024");
  });

  it("rejects an answer without content", async () => {
    vi.stubGlobal("fetch", answerWith({ choices: [] }));
    await expect(createModel({ model: "m1" }).ask("hi")).rejects.toThrow("without choices[0].message.content");
  });

  it("gives up after the timeout", async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_url: string, init: RequestInit) =>
          new Promise((_resolve, reject) => {
            init.signal?.addEventListener("abort", () => {
              reject(new Error("aborted"));
            });
          }),
      ),
    );
    const asking = createModel({ model: "m1", timeout_ms: 50 }).ask("hi");
    const settled = expect(asking).rejects.toThrow("aborted");
    await vi.advanceTimersByTimeAsync(50);
    await settled;
  });

  it.each([
    [{}, '"model" is required'],
    [{ model: "m", baseUrl: 1 }, '"baseUrl" must be'],
    [{ model: "m", baseUrl: "not a url" }, '"baseUrl" must be a URL'],
    [{ model: "m", timeout_ms: 0 }, '"timeout_ms" must be'],
  ])("rejects the options %j", (options, message) => {
    expect(() => createModel(options)).toThrow(message);
  });
});
