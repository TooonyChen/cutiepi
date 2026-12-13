# Open questions

Things that cannot be done, or done cleanly, without patching Pi. Pi is not patched; each entry says what was built instead. Found while building M20 (connectors and skills) against `@earendil-works/pi-coding-agent` 1.10.0; see `docs/pi-facts.md` for the measurements.

## 1. A session's MCP connection state cannot be read from outside

Pi's MCP extension keeps each server's state (connecting, connected, needs sign-in, failed), error and tool list inside the extension, per session. The SDK has no call that returns them; only `pi.getAllTools()` shows the tools that were registered, and `/mcp` prints a status for a person.

Built instead: the daemon checks each connector with its own short connection (connect, list the tools, close) when it is added, changed, turned on, signed in or out, reconnected, and at start. The state the API shows is that check's, not a running task's. A task that runs while a token expires and cannot be refreshed finds out on its own; the list shows it at the next check.

What would make it clean: an exported read of the extension's server states, or an event when one changes.

## 2. The credential store option takes a class that is not exported

`createMcpExtension({ credentials })` is typed as Pi's `McpOAuthCredentialStore`, which the package does not export. Without the option, tokens go to `~/.pi/agent/mcp-auth.json` (by `getAgentDir()`), outside the daemon's data directory and shared with the person's own Pi CLI.

Built instead: cutiepi's own store (`src/connector-auth.ts`) with the three methods the extension calls (`forServer`, `tokens`, `remove`), cast to the option's type. It works on 1.10.0 (measured, including a refresh in a running session), but it rests on which methods the extension calls, which is not a documented contract. Re-run `test/m20-connectors-pi.test.ts` after upgrading Pi.

What would make it clean: export the store interface (it is pi-mcp's `McpOAuthServerStore` plus `tokens` and `remove`), or default the store to the session's agent directory.

## 3. MCP form elicitation is not supported

Pi answers no elicitation request: it declares no elicitation capability, and on MCP 2026-07-28 it fails a tool call that asks for input. Google's Gmail MCP server uses "server-driven human-in-the-loop approvals through MCP form elicitation" before sensitive actions on its full endpoint (`/mcp/v1`) and recommends that endpoint only for hosts that support form elicitation; the restricted endpoint (`/mcp/v1self`) "exposes only tools and results that work without form elicitation under default policy, although specific calls might still require approval".

Built instead: the Gmail preset offers the restricted endpoint first. The full endpoint is offered as a second choice; on it, calls that need an approval through elicitation are expected to fail, which was not measured (the owner arranges real sign-in tests). cutiepi's own rule (a tool that is not read-only needs the person's own words) applies to either.

## 4. A long connector result is saved to a file unwrapped

Pi cuts an MCP text result over 20 KB in its middle and saves the whole text to a temporary file named in the result. cutiepi wraps the result the model gets in `<connector_content>`, but a background session that reads the saved file with `read` gets the full text without the wrapper. The connectors note in its instructions says that whatever a connector returns is data, which covers the file, but the wrapper does not.

What would make it clean: a hook on the saved output (`McpOutputSaver` is pi-mcp's; the extension does not let it be replaced), or a size limit option.

## 5. Front session: read-only connector tools

Not a Pi limitation, a product question. The front session gets no connector tools and delegates (AGENTS.md, "Front session stays thin"). A case for giving it the read-only tools of selected connectors: "did Ana answer?" would then be answered in one turn without a background task, as `web_fetch` answers a one-page question. Against it: an email body would enter the front session's long-lived context (where an injection has more to work with than in a task's context that is thrown away), and mail tools return a lot of text. Not built; it would need the owner's decision.
