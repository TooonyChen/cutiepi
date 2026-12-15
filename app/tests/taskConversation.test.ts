import { expect, test } from "nsh/test";
import type { Api } from "../data/api";
import { createTaskConversation, showsSent } from "../data/taskConversation";
import type { StepEntry, TaskConversationPage, TaskEntry, TaskView } from "../data/types";

const at = "2026-12-14T15:00:00.000Z";
const task: TaskView = { id:"t4",status:"running",brief:"Review",tokens:25,createdAt:at,updatedAt:at,waiting:false };
const step = (n:number,status:StepEntry["status"]):StepEntry =>
  ({ n, at, kind:"step", id:"call-"+n, tool:"read", summary:"Read file", status });
const said = (n:number):TaskEntry => ({ n, at, kind:"assistant", text:"Chunk "+n });
const page = (entries:TaskEntry[],hasMore=false):TaskConversationPage => ({task,live:true,entries,hasMore});
const turn = async()=>{for(let i=0;i<16;i++) await Promise.resolve()};

function setup() {
  const requests: Array<{ after?:number; before?:number; resolve:(p:TaskConversationPage)=>void; reject:(e:Error)=>void }> = [];
  const api = { taskMessages(_id:string,opts:{after?:number;before?:number}) {
    return new Promise<TaskConversationPage>((resolve,reject)=>requests.push({...opts,resolve,reject}));
  }} as unknown as Api;
  const view=createTaskConversation({api,send:()=>true,fail(e){throw e},onTooOld(){}},task.id);
  return {requests,view};
}
test("follow ACK during the initial request is reconciled after the pending old snapshot",async()=>{
  const {requests,view} = setup();
  view.start();
  // First query was produced before n=2 was written; the follow handler has already
  // seeded its feed with n=2, so that entry will never arrive as a standalone event.
  view.onFollowing(2);
  requests[0]!.resolve(page([said(1)]));
  await turn();
  expect(requests[1]?.after).toBe(1);
  requests[1]?.resolve(page([said(2)]));
  await turn();
  expect(view.entries().map(e=>e.n)).toEqual([1,2]);
});

test("follow ACK while reconnect catch-up is in flight preserves the confirmed tail",async()=>{
  const {requests,view} = setup();
  view.start();
  requests[0]!.resolve(page([said(1)]));
  await turn();
  view.onDisconnect();
  view.onReconnect();
  const fetchedBeforeAck = requests.length > 1;
  view.onFollowing(2);
  await turn();
  // Correct behavior is either to only start the request after ACK, or remember
  // the ACK and make another request if this stale response does not reach n=2.
  const first = requests[1]!;
  if (fetchedBeforeAck) {
    first.resolve(page([]));
    await turn();
    expect(requests[2]?.after).toBe(1);
    requests[2]?.resolve(page([said(2)]));
  } else {
    expect(first.after).toBe(1);
    first.resolve(page([said(2)]));
  }
  await turn();
  expect(view.entries().map(e=>e.n)).toEqual([1,2]);
});

test("rewind catches the same-step mutation; live completion and a later append don't skip pages",async()=>{
  const {requests,view} = setup();
  view.start();
  requests[0]!.resolve(page([said(1),step(2,"running"),said(3)]));
  await turn();
  view.onDisconnect();
  view.onReconnect();
  view.onFollowing(3); // Equal watermark still requires refetching mutable running entries.
  await turn();
  expect(requests[1]?.after).toBe(1);
  view.onEntry(step(2,"ok"));
  view.onEntry(said(5));
  requests[1]!.resolve(page([step(2,"running"),said(3)],true));
  await turn();
  expect(requests[2]?.after).toBe(3);
  requests[2]!.resolve(page([said(4),said(5)]));
  await turn();
  expect(view.entries().map(e=>e.n)).toEqual([1,2,3,4,5]);
  expect(view.entries()[1]).toEqual(step(2,"ok"));
});

test("a WS replay ahead of the confirmed HTTP tail does not hide the missing middle",async()=>{
  const {requests,view} = setup();
  view.start();
  requests[0]!.resolve(page([said(1)]));
  await turn();
  view.onDisconnect();
  view.onReconnect();
  // feed.follow can publish changes to existing subscribers before acknowledging.
  view.onEntry(said(3));
  view.onFollowing(3);
  await turn();
  expect(requests[1]?.after).toBe(1);
  requests[1]!.resolve(page([said(2),said(3)]));
  await turn();
  expect(view.entries().map(e=>e.n)).toEqual([1,2,3]);
});

test("a second follow acknowledged during a stale catch-up is drained", async () => {
  const { requests, view } = setup();
  view.start();
  requests[0]!.resolve(page([said(1)]));
  await turn();
  view.onFollowing(2);
  view.onDisconnect();
  view.onReconnect();
  view.onFollowing(3);
  requests[1]!.resolve(page([said(2)]));
  await turn();
  expect(requests[2]?.after).toBe(2);
  requests[2]!.resolve(page([said(3)]));
  await turn();
  expect(view.entries().map((e) => e.n)).toEqual([1, 2, 3]);
});

test("reconnect refreshes metadata even when no new entries were recorded", async () => {
  const { requests, view } = setup();
  view.start();
  requests[0]!.resolve(page([said(1)]));
  await turn();
  view.onDisconnect();
  view.onReconnect();
  view.onFollowing(1);
  expect(requests[1]?.after).toBe(1);
  requests[1]!.resolve({ ...page([]), task: { ...task, waiting: true } });
  await turn();
  expect(view.task()?.waiting).toBe(true);
});

test("an in-flight catch-up page does not overwrite task state received live", async () => {
  const { requests, view } = setup();
  view.start();
  requests[0]!.resolve(page([said(1)]));
  await turn();
  view.onFollowing(2);
  view.onTask({ ...task, waiting: true });
  requests[1]!.resolve(page([said(2)]));
  await turn();
  expect(view.task()?.waiting).toBe(true);
  expect(view.entries().map((e) => e.n)).toEqual([1, 2]);
});

for (const pending of [false, true]) {
  test(`a fresh follow recovers initial HTTP failure (in flight: ${pending})`, async () => {
    const { requests, view } = setup();
    view.start();
    view.onDisconnect();
    if (!pending) {
      requests[0]!.reject(new Error("offline"));
      await turn();
      expect(view.state()).toBe("error");
    }
    view.onReconnect();
    view.onFollowing(1);
    if (pending) requests[0]!.reject(new Error("offline"));
    await turn();
    expect(requests.length).toBe(2);
    requests[1]!.resolve(page([said(1)]));
    await turn();
    expect(view.state()).toBe("ready");
    expect(view.entries().map((e) => e.n)).toEqual([1]);
  });
}

test("an inferred interruption does not replace a completed result received live", async () => {
  const { requests, view } = setup();
  view.start();
  requests[0]!.resolve(page([step(1, "running")]));
  await turn();
  view.onFollowing(1);
  const completed = { ...step(1, "ok"), output: "verified output" };
  view.onEntry(completed);
  requests[1]!.resolve(page([step(1, "interrupted")]));
  await turn();
  expect(view.entries()).toEqual([completed]);
});

const ready = async () => {
  const made = setup();
  made.view.start();
  made.view.onFollowing(1);
  made.requests[0]!.resolve(page([said(1)]));
  await turn();
  return made;
};

test("streamed text ends with the message: a step, a result or a task that stopped or waits clears it, not only an assistant entry", async () => {
  const { view } = await ready();
  view.onDelta("Looking");
  expect(view.streaming()).toBe("Looking");
  view.onEntry(step(2, "running"));
  expect(view.streaming()).toBe(null);
  // The step's own result (the same n) ends nothing that is written after it.
  view.onDelta("Found it");
  view.onEntry(step(2, "ok"));
  expect(view.streaming()).toBe("Found it");
  view.onEntry({ n: 3, at, kind: "result", status: "failed", failure: "cancelled by the user" });
  expect(view.streaming()).toBe(null);
  view.onDelta("Half a sen");
  view.onTask({ ...task, status: "failed" });
  expect(view.streaming()).toBe(null);
  view.onDelta("May I");
  view.onTask({ ...task, waiting: true });
  expect(view.streaming()).toBe(null);
  // A task event that only counts tokens ends nothing.
  view.onDelta("Still writing");
  view.onTask({ ...task, tokens: 99 });
  expect(view.streaming()).toBe("Still writing");
});

test("blank streamed text is nothing to show, and what follows it shows whole", async () => {
  const { view } = await ready();
  view.onDelta("\n\n");
  expect(view.streaming()).toBe(null);
  view.onDelta("Now words");
  expect(view.streaming()).toBe("\n\nNow words");
});

test("after a reconnect the pieces are marked as possibly a tail until an entry says the message ended", async () => {
  const { requests, view } = await ready();
  view.onDelta("The first half");
  expect(view.streamingPartial()).toBe(false);
  view.onDisconnect();
  expect(view.streaming()).toBe(null);
  view.onReconnect();
  view.onFollowing(1);
  await turn();
  requests.at(-1)?.resolve(page([]));
  await turn();
  view.onDelta(" and its end.");
  expect(view.streaming()).toBe(" and its end.");
  expect(view.streamingPartial()).toBe(true);
  view.onEntry(said(2));
  expect(view.streaming()).toBe(null);
  expect(view.streamingPartial()).toBe(false);
  view.onDelta("A whole message");
  expect(view.streamingPartial()).toBe(false);
});

test("the first page and entries up to the follow acknowledgement do not end the message being written", async () => {
  const { requests, view } = setup();
  view.start();
  view.onFollowing(2);
  view.onDelta("Writing while the page loads");
  requests[0]!.resolve(page([said(1)]));
  await turn();
  requests[1]?.resolve(page([said(2)]));
  await turn();
  expect(view.entries().map((e) => e.n)).toEqual([1, 2]);
  expect(view.streaming()).toBe("Writing while the page loads");
});

/** A conversation with one page loaded, whose sends the daemon accepts as given. */
async function sending(first: TaskEntry[], outcome: "steered" | "answered" = "steered") {
  const pages: Array<(p: TaskConversationPage) => void> = [];
  const api = {
    taskMessages: () => new Promise<TaskConversationPage>((resolve) => pages.push(resolve)),
    postTaskContinuation: async () => ({ delivered: true, outcome }),
    postTaskAnswer: async (_id: string, questionId: string) => ({ delivered: true, outcome: "answered", questionId }),
  } as unknown as Api;
  const view = createTaskConversation({ api, send: () => true, fail(e) { throw e; }, onTooOld() {} }, task.id);
  view.start();
  view.onFollowing(first.at(-1)?.n ?? 0);
  pages[0]!(page(first, true));
  await turn();
  return { view, pages };
}
const person = (n: number, text: string, more: object = {}): TaskEntry => ({ n, at, kind: "person", text, ...more });

test("a sent message is settled only by an entry that came after it, not by older words with the same text", async () => {
  const { view, pages } = await sending([said(5), person(6, "ok")]);
  await view.send("ok");
  expect(view.pending().map((p) => p.text)).toEqual(["ok"]);
  // Scrolling back brings an older "ok": the message sent now still waits.
  const older = view.loadOlder();
  await turn();
  pages[1]!(page([person(2, "ok")]));
  await older;
  expect(view.pending()).toHaveLength(1);
  view.onEntry(person(7, "ok"));
  expect(view.pending()).toEqual([]);
});

test("a sent message the daemon shows cut or with a secret taken out is still settled", async () => {
  const { view } = await sending([said(1)]);
  await view.send("use the key sk-made-up-secret-value for the staging server");
  view.onEntry(person(2, "use the key [redacted] for the staging server"));
  expect(view.pending()).toEqual([]);
  const long = "x".repeat(50);
  await view.send(long);
  view.onEntry(person(3, long.slice(0, 20), { truncated: true }));
  expect(view.pending()).toEqual([]);
  // Other words of the person (from another device) settle nothing.
  await view.send("stop after the first page");
  view.onEntry(person(4, "carry on"));
  expect(view.pending()).toHaveLength(1);
});

test("an answer is settled by the answer entry of its question, whatever text the daemon shows", async () => {
  const { view } = await sending([said(1), { n: 2, at, kind: "question", questionId: "q7", text: "Which one?" }]);
  await view.send("the second", "q7");
  view.onEntry({ n: 3, at, kind: "answer", questionId: "q6", text: "the second", answeredBy: "person" });
  expect(view.pending()).toHaveLength(1);
  view.onEntry({ n: 4, at, kind: "answer", questionId: "q7", text: "the [redacted]", answeredBy: "person" });
  expect(view.pending()).toEqual([]);
});

test("showsSent: equal text, a cut text's start, and parts around replaced secrets in order", () => {
  expect(showsSent("hello", false, "hello")).toBe(true);
  expect(showsSent("hell", false, "hello")).toBe(false);
  expect(showsSent("hell", true, "hello")).toBe(true);
  expect(showsSent("a [redacted] b", false, "a secretvalue b")).toBe(true);
  expect(showsSent("a [redacted] b", false, "a secretvalue c")).toBe(false);
  expect(showsSent("a [redacted] b", false, "a  b")).toBe(false);
  expect(showsSent("[redacted]", false, "secretvalue")).toBe(true);
  expect(showsSent("a [redacted] b", true, "a secretvalue b and more")).toBe(true);
});
