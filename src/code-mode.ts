// Claude Code's experimental Code Mode as a per-thread option.
//
// Each model in the bridge's model/list responses gets a boolean session option
// "codeMode", so bb's new-thread picker shows a Code Mode toggle next to the
// model and reasoning level (and `bb thread spawn --option codeMode=true` sets
// it). bb stores the choice with the thread and sends it as
// options.sessionOptions on every command, so a thread keeps its own value
// across resumes regardless of what later threads pick. That matters because a
// Code Mode session can be resumed only with Code Mode on.
//
// The vendored bridge reads providerOptions.codeMode when it builds a session
// (thread/start, thread/resume, thread/fork) and then passes
// CLAUDE_CODE_EXPERIMENTAL_CODE_MODE in the --settings env block; claude -p and
// Agent SDK sessions ignore it in the process environment. This file copies the
// thread's selection into that field. Turns don't carry it: Code Mode is fixed
// for a session's lifetime.
//
// Inside a thread, bb's composer shows only options the agent reports as
// thread state, and its menu can't disable a boolean. So the bridge reports a
// separate one-value select, "Code Mode: On" (or Off), whose description
// explains that it is fixed. Once a thread has reported options, bb sends only
// selections that differ from them, so a resumed thread would arrive without
// its codeMode choice: the bridge keeps each thread's value in a small file
// (CodeModeThreads) and uses that on resume.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export const CODE_MODE_OPTION_ID = "codeMode";

export const CODE_MODE_OPTION = {
  type: "boolean",
  id: CODE_MODE_OPTION_ID,
  label: "Code Mode",
  description:
    "Experimental: Claude writes JavaScript that runs several tool calls in one step. Fixed for the thread once it starts.",
  value: false,
} as const;

const SESSION_METHODS = new Set(["thread/start", "thread/resume", "thread/fork"]);

/** A model/list result whose models offer the Code Mode option; other fields unchanged. */
export function withCodeModeOption<T>(result: T): T {
  if (result === null || typeof result !== "object") return result;
  const add = (models: unknown) =>
    Array.isArray(models)
      ? models.map((entry: unknown) => {
          if (entry === null || typeof entry !== "object") return entry;
          const record = entry as { sessionOptions?: unknown };
          const existing = Array.isArray(record.sessionOptions) ? record.sessionOptions : [];
          if (existing.some((option: { id?: unknown }) => option?.id === CODE_MODE_OPTION_ID)) return entry;
          return { ...record, sessionOptions: [...existing, CODE_MODE_OPTION] };
        })
      : models;
  const record = result as Record<string, unknown>;
  return {
    ...record,
    models: add(record.models),
    ...(record.selectedOnlyModels !== undefined ? { selectedOnlyModels: add(record.selectedOnlyModels) } : {}),
  } as T;
}

type SessionRequest = {
  id?: unknown;
  method?: unknown;
  params?: {
    threadId?: unknown;
    options?: { sessionOptions?: Record<string, unknown>; providerOptions?: Record<string, unknown> };
  };
};

export interface CodeModeSessionRequest {
  id: string | number;
  method: "thread/start" | "thread/resume" | "thread/fork";
  threadId: string;
  /** The thread's Code Mode selection, if bb sent one. */
  selection: boolean | undefined;
  message: SessionRequest;
  newline: boolean;
}

/** A thread/start, thread/resume or thread/fork request line, or null for any other line. */
export function parseSessionRequest(line: string): CodeModeSessionRequest | null {
  if (!line.includes('"thread/')) return null;
  let message: SessionRequest;
  try {
    message = JSON.parse(line) as SessionRequest;
  } catch {
    return null;
  }
  const { id, method, params } = message;
  if (typeof method !== "string" || !SESSION_METHODS.has(method)) return null;
  if (typeof id !== "string" && typeof id !== "number") return null;
  if (typeof params?.threadId !== "string" || !params.options || typeof params.options !== "object") return null;
  const selected = params.options.sessionOptions?.[CODE_MODE_OPTION_ID];
  return {
    id,
    method: method as CodeModeSessionRequest["method"],
    threadId: params.threadId,
    selection: typeof selected === "boolean" ? selected : undefined,
    message,
    newline: line.endsWith("\n"),
  };
}

/** The request line with providerOptions.codeMode set. */
export function withProviderCodeMode(request: CodeModeSessionRequest, codeMode: boolean): string {
  const { message } = request;
  const options = message.params?.options ?? {};
  const next = {
    ...message,
    params: { ...message.params, options: { ...options, providerOptions: { ...options.providerOptions, codeMode } } },
  };
  return `${JSON.stringify(next)}${request.newline ? "\n" : ""}`;
}

/** Each thread's Code Mode value, kept in a JSON file so resumes use the value the thread started with. */
export class CodeModeThreads {
  private values: Record<string, boolean> = {};

  constructor(private readonly path: string | null) {
    if (path === null) return;
    try {
      const parsed = JSON.parse(readFileSync(path, "utf8")) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        for (const [threadId, value] of Object.entries(parsed)) if (typeof value === "boolean") this.values[threadId] = value;
      }
    } catch {
      // no file yet, or unreadable: start empty
    }
  }

  get(threadId: string): boolean | undefined {
    return this.values[threadId];
  }

  /**
   * The Code Mode value for a session request: a new thread (start, fork) takes
   * its selection; a resumed thread keeps the value it started with, falling
   * back to the selection (threads from before this was recorded) and then off.
   */
  resolve(request: CodeModeSessionRequest): boolean {
    const known = this.values[request.threadId];
    const value = request.method === "thread/resume" && known !== undefined ? known : (request.selection ?? false);
    if (known !== value) {
      this.values[request.threadId] = value;
      this.save();
    }
    return value;
  }

  private save(): void {
    if (this.path === null) return;
    try {
      mkdirSync(dirname(this.path), { recursive: true });
      const tmp = `${this.path}.tmp`;
      writeFileSync(tmp, JSON.stringify(this.values));
      renameSync(tmp, this.path);
    } catch {
      // best effort: without the file, resumes fall back to bb's selection
    }
  }
}

export const CODE_MODE_STATUS_OPTION_ID = "codeModeStatus";

const FIXED_NOTE =
  "Claude Code can't turn Code Mode on or off in a running session, so it is fixed for this thread. Start a new thread to change it.";

/** The thread/delta notification line that shows a thread's fixed Code Mode value in its composer. */
export function codeModeStatusNotification(threadId: string, codeMode: boolean): string {
  const value = codeMode ? "on" : "off";
  return `${JSON.stringify({
    jsonrpc: "2.0",
    method: "thread/delta",
    params: {
      threadId,
      deltas: [
        {
          kind: "extension.state",
          extensionKind: "bb/session-options",
          payload: {
            options: [
              {
                type: "select",
                id: CODE_MODE_STATUS_OPTION_ID,
                label: "Code Mode",
                description: FIXED_NOTE,
                value,
                values: [{ id: value, label: codeMode ? "On" : "Off", description: "Fixed for this thread. Start a new thread to change it." }],
              },
            ],
          },
        },
      ],
    },
  })}\n`;
}

/** The id of a JSON-RPC success response line, or null. */
export function responseId(line: string): string | number | null {
  if (!line.startsWith("{") || !line.includes('"result"')) return null;
  try {
    const message = JSON.parse(line) as { id?: unknown; result?: unknown; method?: unknown };
    if (message.method !== undefined || message.result === undefined) return null;
    return typeof message.id === "string" || typeof message.id === "number" ? message.id : null;
  } catch {
    return null;
  }
}
