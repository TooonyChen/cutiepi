// `bun run eval`: runs the scripted conversations against the configured model
// and prints one score per category.
//
//   bun run eval                         every case, once
//   bun run eval --runs 3                every case three times (the model is not deterministic)
//   bun run eval --only triage,recall    only these categories
//   bun run eval --case over-budget      only cases whose name contains this
//   bun run eval --concurrency 2 --keep --verbose

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ConfigError, loadConfig } from "../src/config.ts";
import { ALL_CASES } from "./cases/index.ts";
import { pool, runCase } from "./harness.ts";
import { CATEGORIES, type CaseResult, type Category, renderReport, type Summary, summarize } from "./score.ts";

const RESULTS_DIR = join(import.meta.dir, "results");
const LATEST = join(RESULTS_DIR, "latest.json");

interface Saved {
	at: string;
	model: string;
	runs: number;
	cases: string[];
	summary: Summary;
	results: CaseResult[];
}

function usage(problem: string): never {
	console.error(`${problem}\nUsage: bun run eval [--runs N] [--only category,...] [--case text] [--concurrency N] [--keep] [--verbose]`);
	console.error(`Categories: ${CATEGORIES.join(", ")}`);
	process.exit(2);
}

function parseArgs(argv: string[]) {
	const options = { runs: 1, only: undefined as Category[] | undefined, match: undefined as string | undefined, concurrency: 4, keep: false, verbose: false };
	const count = (flag: string, value: string | undefined) => {
		const parsed = Number(value);
		if (!Number.isInteger(parsed) || parsed < 1) usage(`${flag} needs a whole number of at least 1.`);
		return parsed;
	};
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		if (arg === "--runs") options.runs = count(arg, argv[++i]);
		else if (arg === "--concurrency") options.concurrency = count(arg, argv[++i]);
		else if (arg === "--only") {
			const names = (argv[++i] ?? "").split(",").filter(Boolean);
			const unknown = names.filter((name) => !(CATEGORIES as readonly string[]).includes(name));
			if (names.length === 0 || unknown.length > 0) usage(`--only needs category names. Unknown: ${unknown.join(", ") || "(none given)"}.`);
			options.only = names as Category[];
		} else if (arg === "--case") options.match = argv[++i] ?? usage("--case needs a part of a case name.");
		else if (arg === "--keep") options.keep = true;
		else if (arg === "--verbose") options.verbose = true;
		else usage(`Unknown argument ${arg}.`);
	}
	return options;
}

const options = parseArgs(process.argv.slice(2));

let base: ReturnType<typeof loadConfig>;
try {
	base = loadConfig(process.env);
} catch (error) {
	if (error instanceof ConfigError) usage(`${error.message}\nThe evals run against the model the assistant is configured with.`);
	throw error;
}
// The daemon may start without a model and get one from the app. The evals cannot.
if (!base.model.baseUrl || !base.model.apiKey || !base.model.id) {
	usage("OPENAI_BASE_URL, OPENAI_API_KEY and CUTIEPI_MODEL must be set. See .env.example.\nThe evals run against the model the assistant is configured with.");
}
const modelId: string = base.model.id;

const cases = ALL_CASES.filter(
	(evalCase) => (!options.only || options.only.includes(evalCase.category)) && (!options.match || evalCase.name.includes(options.match)),
);
if (cases.length === 0) usage("No case matches.");

const jobs = cases.flatMap((evalCase) =>
	Array.from({ length: options.runs }, (_, index) => async () => {
		const label = `${evalCase.category}/${evalCase.name}${options.runs > 1 ? ` #${index + 1}` : ""}`;
		const attempt = () =>
			runCase(evalCase, {
				base,
				run: index + 1,
				keep: options.keep,
				keepOnError: true,
				...(options.verbose || options.keep ? { log: (line: string) => console.error(line) } : {}),
			});
		let result = await attempt();
		// A case that stopped early says more about the connection than about the model. It gets one more try.
		if (result.error) {
			console.log(`     ${label} stopped early (${result.error}). Trying once more.`);
			result = await attempt();
		}
		const passed = result.checks.filter((check) => check.pass).length;
		const mark = passed === result.checks.length ? "ok  " : "FAIL";
		console.log(`${mark} ${label}  ${passed}/${result.checks.length}  ${(result.ms / 1000).toFixed(0)}s`);
		return result;
	}),
);

console.log(`Running ${cases.length} cases${options.runs > 1 ? `, ${options.runs} times each` : ""}, against ${modelId}.\n`);
const started = Date.now();
const results = await pool(jobs, options.concurrency);

// The last run with the same selection is the one a prompt change is judged against.
let previous: Partial<Summary> | undefined;
if (existsSync(LATEST)) {
	try {
		const saved = JSON.parse(readFileSync(LATEST, "utf8")) as Saved;
		const sameSelection = saved.cases.join("\n") === cases.map((evalCase) => evalCase.name).join("\n");
		previous = sameSelection ? saved.summary : { categories: saved.summary.categories };
	} catch {
		previous = undefined;
	}
}

console.log(`\n${renderReport(results, previous)}`);
const trouble = results.flatMap((result) => result.trace.filter((line) => line.startsWith("model: ")).map((line) => `  ${result.category}/${result.name}: ${line.slice(7)}`));
if (trouble.length > 0) console.log(`\nModel calls that were stopped, retried or failed:\n${trouble.join("\n")}`);
console.log(`\n${((Date.now() - started) / 1000).toFixed(0)}s. Details with a trace of every case: evals/results/latest.json`);

mkdirSync(RESULTS_DIR, { recursive: true });
const saved: Saved = {
	at: new Date().toISOString(),
	model: modelId,
	runs: options.runs,
	cases: cases.map((evalCase) => evalCase.name),
	summary: summarize(results),
	results,
};
writeFileSync(LATEST, `${JSON.stringify(saved, null, "\t")}\n`);
// The daemon's timers and sockets are gone by now. Do not wait for anything else.
process.exit(0);
