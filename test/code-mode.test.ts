import { describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CODE_MODE_OPTION,
  codeModeStatusNotification,
  CodeModeThreads,
  parseSessionRequest,
  responseId,
  withCodeModeOption,
  withProviderCodeMode,
} from "../src/code-mode";

describe("withCodeModeOption", () => {
  it("adds the Code Mode session option to every listed model, keeping existing options", () => {
    const other = { type: "boolean", id: "other", label: "Other", value: true };
    const result = withCodeModeOption({
      models: [{ model: "a" }, { model: "b", sessionOptions: [other] }],
      selectedOnlyModels: [{ model: "c" }],
    });
    expect(result.models[0]).toEqual({ model: "a", sessionOptions: [CODE_MODE_OPTION] });
    expect(result.models[1]).toEqual({ model: "b", sessionOptions: [other, CODE_MODE_OPTION] });
    expect(result.selectedOnlyModels[0]).toEqual({ model: "c", sessionOptions: [CODE_MODE_OPTION] });
  });

  it("does not add it twice and leaves non-objects alone", () => {
    const once = withCodeModeOption({ models: [{ model: "a" }] });
    expect(withCodeModeOption(once)).toEqual(once);
    expect(withCodeModeOption(null)).toBeNull();
    expect(withCodeModeOption({ models: "x" })).toEqual({ models: "x" });
  });

  it("offers it off by default", () => {
    expect(CODE_MODE_OPTION).toMatchObject({ type: "boolean", id: "codeMode", value: false });
  });
});

const request = (method: string, sessionOptions?: Record<string, unknown>, threadId = "thr_1") =>
  JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method,
    params: { threadId, options: { model: "m", providerOptions: { sandboxEnabled: true }, ...(sessionOptions ? { sessionOptions } : {}) } },
  }) + "\n";

describe("parseSessionRequest / withProviderCodeMode", () => {
  it.each(["thread/start", "thread/resume", "thread/fork"])("reads the selection of %s and sets providerOptions.codeMode", (method) => {
    const parsed = parseSessionRequest(request(method, { codeMode: true }));
    expect(parsed).toMatchObject({ id: 1, method, threadId: "thr_1", selection: true });
    const line = withProviderCodeMode(parsed!, true);
    expect(JSON.parse(line).params.options.providerOptions).toEqual({ sandboxEnabled: true, codeMode: true });
    expect(line.endsWith("\n")).toBe(true);
    expect(parseSessionRequest(request(method))?.selection).toBeUndefined();
  });

  it("ignores turns, other methods and bad lines", () => {
    expect(parseSessionRequest(request("turn/start", { codeMode: true }))).toBeNull();
    expect(parseSessionRequest('{"method":"thread/start"')).toBeNull();
    expect(parseSessionRequest(JSON.stringify({ id: 2, method: "model/list", params: {} }))).toBeNull();
  });
});

describe("CodeModeThreads", () => {
  const resolve = (threads: CodeModeThreads, method: string, codeMode?: boolean, threadId = "thr_1") =>
    threads.resolve(parseSessionRequest(request(method, codeMode === undefined ? undefined : { codeMode }, threadId))!);

  it("keeps the value a thread started with across resumes, whatever the selection says later", () => {
    const dir = mkdtempSync(join(tmpdir(), "code-mode-"));
    try {
      const path = join(dir, "threads.json");
      const threads = new CodeModeThreads(path);
      expect(resolve(threads, "thread/start", true)).toBe(true);
      // after options are reported bb omits the selection; a changed one is ignored too
      expect(resolve(threads, "thread/resume")).toBe(true);
      expect(resolve(threads, "thread/resume", false)).toBe(true);
      // persisted for a new bridge process
      expect(resolve(new CodeModeThreads(path), "thread/resume")).toBe(true);
      expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({ thr_1: true });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("falls back to the selection for unknown threads, then off; forks take their own selection", () => {
    const threads = new CodeModeThreads(null);
    expect(resolve(threads, "thread/resume", true, "thr_old")).toBe(true);
    expect(resolve(threads, "thread/resume", undefined, "thr_none")).toBe(false);
    expect(resolve(threads, "thread/fork", false, "thr_old")).toBe(false);
  });
});

describe("codeModeStatusNotification", () => {
  it("reports a one-value Code Mode option as thread state", () => {
    const line = codeModeStatusNotification("thr_1", true);
    expect(line.endsWith("\n")).toBe(true);
    const message = JSON.parse(line);
    expect(message.method).toBe("thread/delta");
    expect(message.params.threadId).toBe("thr_1");
    const [delta] = message.params.deltas;
    expect(delta).toMatchObject({ kind: "extension.state", extensionKind: "bb/session-options" });
    const [option] = delta.payload.options;
    expect(option).toMatchObject({ type: "select", id: "codeModeStatus", label: "Code Mode", value: "on" });
    expect(option.values).toEqual([expect.objectContaining({ id: "on", label: "On" })]);
    expect(option.description).toMatch(/fixed for this thread/);
    expect(JSON.parse(codeModeStatusNotification("thr_1", false)).params.deltas[0].payload.options[0].values[0].label).toBe("Off");
  });
});

describe("responseId", () => {
  it("returns the id of success responses only", () => {
    expect(responseId('{"jsonrpc":"2.0","id":7,"result":{"providerThreadId":"s"}}\n')).toBe(7);
    expect(responseId('{"jsonrpc":"2.0","id":7,"error":{"code":1,"message":"x"}}')).toBeNull();
    expect(responseId('{"jsonrpc":"2.0","method":"thread/delta","params":{"result":1}}')).toBeNull();
    expect(responseId("not json")).toBeNull();
  });
});
