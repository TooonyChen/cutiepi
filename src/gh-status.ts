// GitHub is not a connector: background tasks use the GitHub CLI (`gh`) on the daemon's machine
// through their shell, with whatever account it is logged in to there. This reads, for the app,
// whether `gh` is installed, its version, and which accounts it is logged in to on which hosts.
// `gh auth status` masks tokens unless asked to show them; still, only the host, account and
// whether it is active are taken from its output, and the output itself is never returned or
// logged. No Pi imports here.

export interface GithubAccount {
	host: string;
	login: string;
	active: boolean;
}

export interface GithubStatus {
	installed: boolean;
	version: string | null;
	loggedIn: boolean;
	accounts: GithubAccount[];
	/** One line on how to log in, for the app to show when nobody is logged in. */
	howToLogIn: string;
	/** Why the status could not be read, when `gh` is installed but did not answer. */
	problem?: string;
}

export const GH_LOGIN_HINT = "On the daemon's machine, run `gh auth login` as the user the daemon runs as, then check with `gh auth status`.";
const TIMEOUT_MS = 5000;

async function run(gh: string, args: string[]): Promise<{ code: number; out: string } | undefined> {
	try {
		const child = Bun.spawn([gh, ...args], { stdout: "pipe", stderr: "pipe", stdin: "ignore", env: { ...process.env, GH_PROMPT_DISABLED: "1", NO_COLOR: "1", GH_NO_UPDATE_NOTIFIER: "1" } });
		const timer = setTimeout(() => child.kill(), TIMEOUT_MS);
		const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
		clearTimeout(timer);
		return { code, out: `${out}\n${err}` };
	} catch {
		return undefined;
	}
}

/** The accounts in `gh auth status` output, in the current and the older format. Nothing else is kept. */
export function parseAuthStatus(output: string): GithubAccount[] {
	const accounts: GithubAccount[] = [];
	for (const line of output.split("\n")) {
		const current = /Logged in to (\S+) account (\S+)/.exec(line) ?? /Logged in to (\S+) as (\S+)/.exec(line);
		if (current && !/Failed to log in/i.test(line)) {
			accounts.push({ host: current[1] as string, login: (current[2] as string).replace(/[^\w.-]/g, ""), active: true });
			continue;
		}
		const active = /Active account:\s*(true|false)/.exec(line);
		const last = accounts[accounts.length - 1];
		if (active && last) last.active = active[1] === "true";
	}
	return accounts;
}

export async function githubStatus(gh = "gh"): Promise<GithubStatus> {
	const version = await run(gh, ["--version"]);
	if (!version || version.code !== 0) return { installed: false, version: null, loggedIn: false, accounts: [], howToLogIn: GH_LOGIN_HINT };
	const versionLine = /gh version (\S+)/.exec(version.out)?.[1] ?? null;
	const auth = await run(gh, ["auth", "status"]);
	if (!auth) return { installed: true, version: versionLine, loggedIn: false, accounts: [], howToLogIn: GH_LOGIN_HINT, problem: "gh auth status did not answer" };
	const accounts = parseAuthStatus(auth.out);
	return { installed: true, version: versionLine, loggedIn: accounts.length > 0, accounts, howToLogIn: GH_LOGIN_HINT };
}
