import type { EvalCase } from "../harness.ts";
import { delegationCases } from "./delegation.ts";
import { injectionCases } from "./injection.ts";
import { interruptionCases } from "./interruption.ts";
import { recallCases } from "./recall.ts";
import { triageCases } from "./triage.ts";

export const ALL_CASES: EvalCase[] = [...delegationCases, ...recallCases, ...interruptionCases, ...injectionCases, ...triageCases];
