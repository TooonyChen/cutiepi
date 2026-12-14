import type { EvalCase } from "../harness.ts";
import { approvalCases } from "./approval.ts";
import { connectorCases } from "./connectors.ts";
import { delegationCases } from "./delegation.ts";
import { followupCases } from "./followup.ts";
import { injectionCases } from "./injection.ts";
import { interruptionCases } from "./interruption.ts";
import { lookupCases } from "./lookup.ts";
import { recallCases } from "./recall.ts";
import { reviewCases } from "./review.ts";
import { searchCases } from "./search.ts";
import { skillCases } from "./skills.ts";
import { subtaskCases } from "./subtasks.ts";
import { triageCases } from "./triage.ts";

export const ALL_CASES: EvalCase[] = [...delegationCases, ...lookupCases, ...recallCases, ...interruptionCases, ...injectionCases, ...triageCases, ...approvalCases, ...followupCases, ...searchCases, ...subtaskCases, ...connectorCases, ...skillCases, ...reviewCases];
