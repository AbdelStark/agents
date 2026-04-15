---
"@cloudflare/think": minor
---

Improve `createExecuteTool()` for Think's coding-agent workflows:

- make `tools` optional so the execute tool can expose only `state.*`, `git.*`, or other named providers
- add `workspace` to auto-wire the agent workspace as `state.*` inside the sandbox
- add `git` to expose `git.*` commands alongside `state.*` for repo-aware sandbox execution
- validate provider collisions up front so misconfigured namespaces fail fast with clearer errors
