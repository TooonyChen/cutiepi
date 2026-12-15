import { expect, test } from "nsh/test";
import { createConnectionActions, type ConnectionCheckResult } from "../data/settings";
import { type Connection } from "../data/api";
import { createConnectDraft } from "../screens/ConnectForm";

const original = { address: "http://first.example.test", token: "test-first" };
const obsolete = { address: "http://obsolete.example.test", token: "test-obsolete" };
const chosen = { address: "http://chosen.example.test", token: "test-chosen" };
const valid = { ok: true } as const;

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

test("a late validation cannot undo disconnect or tell the old form it saved", async () => {
  const checking = deferred<ConnectionCheckResult>();
  let stored: Connection | null = original;
  let active: Connection | null = original;
  const requests: string[] = [];
  const actions = createConnectionActions({
    check: (next) => { requests.push(next.address); return checking.promise; },
    activate: (next) => { active = next; },
    deactivate: () => { active = null; },
    save: async (next) => { stored = next; },
    remove: async () => { stored = null; },
  });
  const draft = createConnectDraft({ initialAddress: obsolete.address, keepToken: () => obsolete.token, onConnect: actions.use });
  const saving = draft.submit();
  expect(requests).toEqual([obsolete.address]);
  expect(draft.busy()).toBe(true);
  await actions.forget();
  checking.resolve(valid);
  await saving;

  expect(stored).toBe(null);
  expect(active).toBe(null);
  expect(draft.done()).toBe(false);
  expect(draft.error()).toBe(null);
  expect(draft.busy()).toBe(false);
});

for (const fail of [false, true]) {
  test(`forget runs after an already-started ${fail ? "failed" : "successful"} write, before a deliberate new connect`, async () => {
    const held = deferred<void>();
    const started = deferred<void>();
    const removing = deferred<void>();
    const removeStarted = deferred<void>();
    const operations: string[] = [];
    let stored: Connection | null = original;
    let active: Connection | null = original;
    const actions = createConnectionActions({
      check: async () => valid,
      activate: (next) => { active = next; operations.push("activate " + next.address); },
      deactivate: () => { active = null; operations.push("deactivate"); },
      save: async (next) => {
        operations.push("save " + next.address);
        if (next === obsolete) {
          started.resolve(undefined);
          await held.promise;
        }
        stored = next;
      },
      remove: async () => {
        operations.push("remove");
        removeStarted.resolve(undefined);
        await removing.promise;
        stored = null;
      },
    });
    const before = actions.use(obsolete);
    await started.promise;
    const forgetting = actions.forget();
    expect(active).toBe(null);
    expect(operations).toEqual(["save " + obsolete.address, "deactivate"]);
    const after = actions.use(chosen);
    if (fail) held.reject(new Error("fixture write failed"));
    else held.resolve(undefined);
    await removeStarted.promise;
    expect(operations).toEqual(["save " + obsolete.address, "deactivate", "remove"]);
    expect(await before).toEqual({ ok: false, cancelled: true });
    expect(active).toBe(null);
    removing.resolve(undefined);
    await forgetting;
    expect(await after).toEqual(valid);
    expect(stored).toEqual(chosen);
    expect(active).toEqual(chosen);
    expect(operations).toEqual(["save " + obsolete.address, "deactivate", "remove", "save " + chosen.address, "activate " + chosen.address]);
  });
}
