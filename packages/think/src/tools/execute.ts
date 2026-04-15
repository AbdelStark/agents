import type { ToolSet } from "ai";
import { createCodeTool } from "@cloudflare/codemode/ai";
import { DynamicWorkerExecutor } from "@cloudflare/codemode";
import type { Executor, ToolProvider } from "@cloudflare/codemode";
import { createWorkspaceStateBackend } from "@cloudflare/shell";
import type { StateBackend, Workspace } from "@cloudflare/shell";
import { gitTools } from "@cloudflare/shell/git";
import { stateToolsFromBackend } from "@cloudflare/shell/workers";

export interface ExecuteGitOptions {
  /**
   * Default directory for git operations. Defaults to `/`.
   */
  dir?: string;

  /**
   * Auth token auto-injected into clone/fetch/pull/push when omitted
   * in the sandboxed git call.
   */
  token?: string;
}

export interface CreateExecuteToolOptions {
  /**
   * The tools available inside the sandboxed code as `codemode.*`.
   *
   * Optional. When omitted, the sandbox still gets `state.*`, `git.*`,
   * and any named providers you register below.
   */
  tools?: ToolSet;

  /**
   * Workspace to expose as `state.*` inside the sandbox.
   *
   * This is a convenience wrapper around `createWorkspaceStateBackend()`
   * for the common Think case.
   *
   * Use `workspace` when the sandbox should operate on the agent's
   * durable filesystem. Use `state` when you already have a custom
   * backend. Pass only one of `workspace` or `state`.
   *
   * @example
   * ```ts
   * createExecuteTool({
   *   workspace: this.workspace,
   *   loader: this.env.LOADER
   * });
   * // sandbox: state.readFile(), state.planEdits(), state.writeJson(), ...
   * ```
   */
  workspace?: Workspace;

  /**
   * Optional StateBackend to expose as `state.*` inside the sandbox.
   *
   * When provided, the sandbox has both `codemode.*` tool calls and
   * the full `state.*` filesystem API (readFile, writeFile, glob,
   * searchFiles, replaceInFiles, planEdits, etc.).
   *
   * This is the preferred way to give the LLM rich filesystem access:
   * use individual workspace tools for simple one-shot operations,
   * and `state.*` for coordinated multi-file work.
   *
   * @example
   * ```ts
   * import { createWorkspaceStateBackend } from "@cloudflare/shell";
   *
   * createExecuteTool({
   *   tools: myDomainTools,
   *   state: createWorkspaceStateBackend(this.workspace),
   *   loader: this.env.LOADER,
   * });
   * // sandbox: codemode.myTool() AND state.readFile() AND state.planEdits()
   * ```
   */
  state?: StateBackend;

  /**
   * Optional git provider to expose as `git.*` inside the sandbox.
   *
   * Requires `workspace`, since git commands operate on the workspace
   * filesystem.
   *
   * @example
   * ```ts
   * createExecuteTool({
   *   workspace: this.workspace,
   *   git: { token: this.env.GITHUB_TOKEN },
   *   loader: this.env.LOADER
   * });
   * // sandbox: git.status(), git.diff(), git.commit(), git.push(), ...
   * ```
   */
  git?: boolean | ExecuteGitOptions;

  /**
   * Additional named tool providers for the sandbox beyond the default
   * `codemode.*`, `state.*`, and `git.*` namespaces.
   */
  providers?: ToolProvider[];

  /**
   * The executor that runs the generated code.
   *
   * Use `DynamicWorkerExecutor` for Cloudflare Workers (requires a
   * `worker_loaders` binding in wrangler.jsonc), or implement the
   * `Executor` interface for other runtimes.
   *
   * If not provided, you must provide a `loader` instead.
   */
  executor?: Executor;

  /**
   * WorkerLoader binding for creating a `DynamicWorkerExecutor`.
   * This is a convenience alternative to passing a full `executor`.
   *
   * Requires `"worker_loaders": [{ "binding": "LOADER" }]` in wrangler.jsonc.
   */
  loader?: WorkerLoader;

  /**
   * Timeout in milliseconds for code execution. Defaults to 30000 (30s).
   * Only used when `loader` is provided (ignored if `executor` is given).
   */
  timeout?: number;

  /**
   * Controls outbound network access from sandboxed code.
   * - `null` (default): fetch() and connect() throw — sandbox is fully isolated.
   * - `undefined`: inherits parent Worker's network access.
   * - A `Fetcher`: all outbound requests route through this handler.
   *
   * Only used when `loader` is provided (ignored if `executor` is given).
   */
  globalOutbound?: Fetcher | null;

  /**
   * Custom tool description. Use `{{types}}` as a placeholder for the
   * auto-generated TypeScript type definitions of the available tools.
   */
  description?: string;
}

/**
 * Create a code execution tool that lets the LLM write and run JavaScript
 * with access to your tools in a sandboxed environment.
 *
 * The LLM sees typed `codemode.*` functions and writes code that calls them.
 * Code runs in an isolated Worker via `DynamicWorkerExecutor` — external
 * network access is blocked by default.
 *
 * Think users will usually want one of these setups:
 *
 * - `workspace` for `state.*` access to the agent's durable filesystem
 * - `workspace` + `git` for coding-agent repo workflows
 * - `tools` for domain-specific `codemode.*` helpers
 * - `state` when you already have a custom backend
 *
 * Pass `workspace` for the common Think case:
 *
 * @example
 * ```ts
 * getTools() {
 *   return {
 *     execute: createExecuteTool({
 *       workspace: this.workspace,
 *       loader: this.env.LOADER
 *     })
 *   };
 * }
 * // sandbox: state.readFile(), state.planEdits(), state.writeJson(), ...
 * ```
 *
 * Add git for repository-aware workflows:
 *
 * @example
 * ```ts
 * getTools() {
 *   return {
 *     execute: createExecuteTool({
 *       workspace: this.workspace,
 *       git: { token: this.env.GITHUB_TOKEN },
 *       loader: this.env.LOADER
 *     })
 *   };
 * }
 * // sandbox: state.* AND git.*
 * ```
 *
 * Pass `state` to expose the full `state.*` filesystem API alongside
 * optional `codemode.*` helpers:
 *
 * @example
 * ```ts
 * import { createWorkspaceTools, createExecuteTool } from "@cloudflare/think";
 * import { createWorkspaceStateBackend } from "@cloudflare/shell";
 *
 * getTools() {
 *   const workspaceTools = createWorkspaceTools(this.workspace);
 *   const backend = createWorkspaceStateBackend(this.workspace);
 *   return {
 *     ...workspaceTools,
 *     execute: createExecuteTool({
 *       tools: myDomainTools, // codemode.* — non-filesystem tools
 *       state: backend, // state.* — full filesystem API
 *       loader: this.env.LOADER
 *     })
 *   };
 * }
 * ```
 *
 * @example Tools only (no filesystem in sandbox)
 * ```ts
 * createExecuteTool({
 *   tools: myTools,
 *   loader: this.env.LOADER
 * });
 * ```
 *
 * @example Custom executor
 * ```ts
 * import { DynamicWorkerExecutor } from "@cloudflare/codemode";
 *
 * const executor = new DynamicWorkerExecutor({
 *   loader: this.env.LOADER,
 *   timeout: 60000
 * });
 *
 * createExecuteTool({ tools: myTools, executor });
 * ```
 */
export function createExecuteTool(options: CreateExecuteToolOptions) {
  const description = options.description;

  if (options.workspace && options.state) {
    throw new Error(
      "createExecuteTool accepts either `workspace` or `state`, not both."
    );
  }

  if (options.git && !options.workspace) {
    throw new Error(
      "createExecuteTool requires `workspace` when `git` is enabled."
    );
  }

  let executor: Executor;
  if (options.executor) {
    executor = options.executor;
  } else if (options.loader) {
    executor = new DynamicWorkerExecutor({
      loader: options.loader,
      timeout: options.timeout,
      globalOutbound: options.globalOutbound
    });
  } else {
    throw new Error(
      "createExecuteTool requires either an `executor` or a `loader` (WorkerLoader binding)."
    );
  }

  const state =
    options.state ??
    (options.workspace
      ? createWorkspaceStateBackend(options.workspace)
      : undefined);

  const providers: ToolProvider[] = [{ tools: options.tools ?? {} }];
  const reservedNames = new Set<string>(["codemode"]);

  if (state) {
    providers.push(stateToolsFromBackend(state));
    reservedNames.add("state");
  }

  if (options.git && options.workspace) {
    providers.push(
      gitTools(
        options.workspace,
        options.git === true ? undefined : options.git
      )
    );
    reservedNames.add("git");
  }

  for (const provider of options.providers ?? []) {
    if (!provider.name) {
      throw new Error(
        "createExecuteTool additional providers must set `name`; unnamed providers collide with the default `codemode` namespace."
      );
    }
    if (reservedNames.has(provider.name)) {
      throw new Error(
        `createExecuteTool provider name "${provider.name}" collides with an existing namespace.`
      );
    }
    reservedNames.add(provider.name);
    providers.push(provider);
  }

  return createCodeTool({ tools: providers, executor, description });
}
