// What triggers and the tasks they start are called on screen.

import { expect, test } from "nsh/test";
import { shortBrief } from "../data/format";
import { taskLabel, triggerLabel } from "../data/names";
import type { TriggerView } from "../data/types";

const brief = "每天早上查一次上海到大阪 12 月 20 日的机票价格，比现在低才告诉用户。";
const titled: TriggerView = { name: "osaka-flights", title: "大阪机票降价", kind: "cron", schedule: "0 8 * * *", brief, fired: 0, dropped: 0 };
const untitled: TriggerView = { name: "disk-space", kind: "cron", schedule: "0 9 * * 1", brief: "每周一检查磁盘。还剩多少。", fired: 0, dropped: 0 };

test("a trigger is called by its title, else by the start of its brief", () => {
  expect(triggerLabel(titled)).toBe("大阪机票降价");
  expect(triggerLabel(untitled)).toBe("每周一检查磁盘");
  expect(triggerLabel({ ...titled, title: "  " })).toBe(shortBrief(brief));
});

test("a task a trigger started is called by the trigger's title while it exists", () => {
  const task = { trigger: "osaka-flights", brief: "查机票：上海到大阪。" };
  expect(taskLabel(task, [titled, untitled])).toBe("大阪机票降价");
  // The trigger is gone, has no title, or there is none: the task's own brief.
  expect(taskLabel(task, [untitled])).toBe("查机票");
  expect(taskLabel({ trigger: "disk-space", brief: "看磁盘：今天。" }, [titled, untitled])).toBe("看磁盘");
  expect(taskLabel({ brief: "整理待办：清单。" }, [titled])).toBe("整理待办");
});
