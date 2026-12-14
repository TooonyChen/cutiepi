// M21: GitHub is the gh CLI on the daemon's machine. The status route says whether it is
// installed, its version, and which accounts it is logged in to, and never passes on its output
// (which can name a token).

import { afterEach, beforeEach, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { githubStatus, GH_LOGIN_HINT, parseAuthStatus } from "../src/gh-status.ts";

let dir: string;
beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "cutiepi-gh-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function fakeGh(authOutput: string, exit = 0): string {
	const path = join(dir, "gh");
	writeFileSync(
		path,
		`#!/bin/sh\nif [ "$1" = "--version" ]; then echo "gh version 2.91.0 (2026-11-02)"; echo "https://github.com/cli/cli/releases/tag/v2.91.0"; exit 0; fi\ncat <<'EOF' >&2\n${authOutput}\nEOF\nexit ${exit}\n`,
	);
	chmodSync(path, 0o755);
	return path;
}

const LOGGED_IN = `github.com
  ✓ Logged in to github.com account octocat (keyring)
  - Active account: true
  - Git operations protocol: https
  - Token: gho_SECRETSECRETSECRET
  - Token scopes: 'gist', 'read:org', 'repo'
  ✓ Logged in to github.com account other-me (keyring)
  - Active account: false
ghe.example.com
  ✓ Logged in to ghe.example.com as alice (oauth_token)`;

test("a logged-in gh: version, accounts and hosts, which one is active, and no token", async () => {
	const status = await githubStatus(fakeGh(LOGGED_IN));
	expect(status).toEqual({
		installed: true,
		version: "2.91.0",
		loggedIn: true,
		accounts: [
			{ host: "github.com", login: "octocat", active: true },
			{ host: "github.com", login: "other-me", active: false },
			{ host: "ghe.example.com", login: "alice", active: true },
		],
		howToLogIn: GH_LOGIN_HINT,
	});
	expect(JSON.stringify(status)).not.toContain("gho_");
});

test("gh without a login, and no gh at all", async () => {
	expect(await githubStatus(fakeGh("You are not logged into any GitHub hosts. To log in, run: gh auth login", 1))).toMatchObject({ installed: true, loggedIn: false, accounts: [] });
	expect(await githubStatus(join(dir, "missing-gh"))).toEqual({ installed: false, version: null, loggedIn: false, accounts: [], howToLogIn: GH_LOGIN_HINT });
	expect(parseAuthStatus("X Failed to log in to github.com account octocat (keyring)")).toEqual([]);
});
