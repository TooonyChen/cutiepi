import { mount } from "nsh";
import { ApprovalCard } from "../../components/ApprovalCard";
import { TaskRows } from "../../components/TaskRows";
import { ToolChips } from "../../components/ToolChips";
import * as data from "../../gallery/data";
import { Harness, log } from "./Log";

mount(() => (
  <Harness>
    <TaskRows rows={data.tasks} onSelect={(key) => log(`select:${key}`)} onRetry={(key) => log(`retry:${key}`)} />
    <ApprovalCard
      questions={data.approvalQuestions.slice(0, 2)}
      onSubmit={(answers) => log(`submit:${JSON.stringify(answers)}`)}
      onDismiss={() => log("dismiss")}
    />
    <ToolChips
      steps={data.toolSteps}
      diffs={data.toolDiffs}
      diffLines={data.toolDiffLines}
      labels={{ header: "4 tool calls", more: "+1 more" }}
      onToggleRow={(label, open) => log(`toggle:${label}:${open}`)}
      onDiffPress={(file) => log(`diff:${file}`)}
    />
  </Harness>
));
