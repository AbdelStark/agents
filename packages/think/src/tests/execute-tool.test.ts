import { describe, expect, it, vi } from "vitest";
import { createMemoryStateBackend } from "@cloudflare/shell";
import type { Workspace } from "@cloudflare/shell";
import type {
  Executor,
  ExecuteResult,
  ResolvedProvider
} from "@cloudflare/codemode";
import { createExecuteTool } from "../tools/execute";

function createMockExecutor(result: ExecuteResult = { result: null }) {
  const calls: Array<{
    code: string;
    providers: ResolvedProvider[];
  }> = [];

  const executor: Executor = {
    execute: vi.fn(async (code: string, providersOrFns: unknown) => {
      const providers = providersOrFns as ResolvedProvider[];
      calls.push({ code, providers });
      return result;
    })
  };

  return { executor, calls };
}

function createMockWorkspace(files: Record<string, string> = {}): Workspace {
  const store = new Map(Object.entries(files));

  return {
    readFile: async (path: string) => store.get(path) ?? null,
    writeFile: async (path: string, content: string) => {
      store.set(path, content);
    },
    readFileBytes: async (_path: string) => null,
    writeFileBytes: async () => {},
    appendFile: async () => {},
    exists: async (path: string) => store.has(path),
    stat: async (_path: string) => null,
    lstat: async (_path: string) => null,
    mkdir: async () => {},
    readDir: async () => [],
    rm: async () => {},
    cp: async () => {},
    mv: async () => {},
    symlink: async () => {},
    readlink: async () => "/",
    glob: async () => []
  } as unknown as Workspace;
}

describe("createExecuteTool", () => {
  it("supports state-only execution without custom codemode tools", async () => {
    const backend = createMemoryStateBackend({
      files: {
        "/hello.txt": "hello from state"
      }
    });

    const executor: Executor = {
      execute: vi.fn(async (_code: string, providersOrFns: unknown) => {
        const providers = providersOrFns as ResolvedProvider[];
        const state = providers.find((provider) => provider.name === "state");
        const result = await state!.fns.readFile("/hello.txt");
        return { result };
      })
    };

    const executeTool = createExecuteTool({ state: backend, executor });
    const result = await executeTool.execute?.(
      { code: "async () => null" },
      {} as unknown as Parameters<NonNullable<typeof executeTool.execute>>[1]
    );

    expect((result as { result: string }).result).toBe("hello from state");
  });

  it("auto-wires workspace as a state provider", async () => {
    const workspace = createMockWorkspace({
      "/notes.txt": "hello from workspace"
    });

    const executor: Executor = {
      execute: vi.fn(async (_code: string, providersOrFns: unknown) => {
        const providers = providersOrFns as ResolvedProvider[];
        const state = providers.find((provider) => provider.name === "state");
        const result = await state!.fns.readFile("/notes.txt");
        return { result };
      })
    };

    const executeTool = createExecuteTool({ workspace, executor });
    const result = await executeTool.execute?.(
      { code: "async () => null" },
      {} as unknown as Parameters<NonNullable<typeof executeTool.execute>>[1]
    );

    expect((result as { result: string }).result).toBe("hello from workspace");
  });

  it("adds a git provider when git is enabled", async () => {
    const { executor, calls } = createMockExecutor({ result: "ok" });
    const workspace = createMockWorkspace();

    const executeTool = createExecuteTool({
      workspace,
      git: true,
      executor
    });

    await executeTool.execute?.(
      { code: "async () => null" },
      {} as unknown as Parameters<NonNullable<typeof executeTool.execute>>[1]
    );

    expect(calls).toHaveLength(1);
    expect(calls[0].providers.map((provider) => provider.name)).toEqual([
      "codemode",
      "state",
      "git"
    ]);
    expect(Object.keys(calls[0].providers[2].fns)).toContain("status");
    expect(Object.keys(calls[0].providers[2].fns)).toContain("commit");
    expect(Object.keys(calls[0].providers[2].fns)).toContain("push");
  });

  it("rejects passing both workspace and state", () => {
    const { executor } = createMockExecutor();

    expect(() =>
      createExecuteTool({
        workspace: createMockWorkspace(),
        state: createMemoryStateBackend(),
        executor
      })
    ).toThrow("either `workspace` or `state`");
  });

  it("rejects git without workspace", () => {
    const { executor } = createMockExecutor();

    expect(() =>
      createExecuteTool({
        git: true,
        executor
      })
    ).toThrow("requires `workspace` when `git` is enabled");
  });

  it("rejects unnamed additional providers", () => {
    const { executor } = createMockExecutor();

    expect(() =>
      createExecuteTool({
        executor,
        providers: [{ tools: {} }]
      })
    ).toThrow("additional providers must set `name`");
  });

  it("rejects provider name collisions with auto-wired namespaces", () => {
    const { executor } = createMockExecutor();

    expect(() =>
      createExecuteTool({
        workspace: createMockWorkspace(),
        executor,
        providers: [{ name: "state", tools: {} }]
      })
    ).toThrow('provider name "state" collides');
  });
});
