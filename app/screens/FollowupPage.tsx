// One follow-up's own page, in place of the main window's content like a task's page: a header
// with the way back, the item's title and its state as an icon; then 现在检查, 结束跟进 (an active
// item, asking first) or 删除 (an ended one, asking first); what is watched, how it is checked,
// when it ends and how often (shadcn-nsh Cards); the last thing seen; and the recent checks,
// newest first, as shadcn-nsh Items: the time and why it ran, the verdict as an icon named for
// screen readers, the observation, and for a change or an end the sentence for the person and
// the evidence. A check whose record the daemon keeps (its 3 most recent) also shows what the
// check session did, as a task's steps are shown (TaskPage's Steps: one folded line, then the
// tools' names, then a step's input and output in CodeBlocks, as literal text), with how long
// it took and what it spent in a muted line. What a check, an end or a delete came to is a Toast.
// Observations, notes and evidence are what a checker read on web pages: shown as plain text,
// never as markup. Only an http or https address in the evidence is offered as a link (a
// Beautiful UI Button under the line), opened when it is pressed and never fetched by the app.

import { Scroll, Text, View, cleanup, openUrl, signal } from "nsh";
import { Button } from "../components/Button";
import { Icon } from "../components/Icon";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "../components/ui/alert-dialog";
import { Card, CardContent, CardHeader, CardTitle } from "../components/ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../components/ui/empty";
import { Item, ItemContent, ItemGroup, ItemMedia, ItemSeparator } from "../components/ui/item";
import { Spinner } from "../components/ui/spinner";
import { toast } from "../components/ui/toast";
import { hasTrace, isEnded, linksIn, newestFirst } from "../data/followups";
import { ago, backoffInWords, elapsedInWords, everyInWords, followupWhen, shortTime, upcoming } from "../data/format";
import type { Store } from "../data/store";
import type { CheckStep, CheckTrace, FollowupCheck, FollowupView, StepEntry } from "../data/types";
import { colors } from "../lib/ui/theme";
import { s } from "../strings";
import { LookIcon, isChecking, stateLook, stateOf, verdictLook } from "./followups";
import { Steps } from "./TaskPage";

const REASON: Record<string, () => string> = { due: () => s.reasonDue, idle: () => s.reasonIdle, now: () => s.reasonNow };

/** A label over a value the assistant or a page wrote: plain, selectable text. */
function Field(props: { label: string; value: string; testID?: string }) {
  return (
    <View class="flex-col gap-0.5">
      <Text class="text-[11.5px] font-medium text-ink-3">{props.label}</Text>
      <Text class="select-text text-[13px] leading-[20px] text-ink-2" testID={props.testID}>
        {props.value}
      </Text>
    </View>
  );
}

/**
 * One line of evidence: the line itself as text, then a link button for each http or https
 * address in it. Pressing one opens it in the browser; nothing is loaded before that.
 */
function Evidence(props: { line: string; testID: string }) {
  return (
    <View class="flex-col items-start gap-0.5">
      <Text class="select-text font-mono text-[12px] leading-[18px] text-ink-2" testID={props.testID}>
        {props.line}
      </Text>
      <Each of={linksIn(props.line)} key={(url: string) => url}>
        {(url) => (
          <Button
            variant="quiet"
            size="xs"
            class="max-w-full"
            label={url()}
            leading={<Icon glyph="external" size={12} />}
            accessibilityLabel={s.followupOpenLink(url())}
            onPress={() => void openUrl(url()).catch(() => undefined)}
            testID="evidence-link"
          />
        )}
      </Each>
    </View>
  );
}

/**
 * A record's steps as a task's steps, so the task page's rendering shows them. Numbers are
 * made unique per check (its `n` times 1000), as they name the steps' code blocks.
 */
function asSteps(check: FollowupCheck & { n: number }, steps: readonly CheckStep[]): StepEntry[] {
  return steps.map((step, i) => ({
    n: check.n * 1000 + i + 1,
    at: check.at,
    kind: "step",
    id: `check${check.n}-${i + 1}`,
    tool: step.tool,
    summary: step.summary,
    status: step.status === "error" ? "error" : "ok",
    output: step.output ?? "",
    ...(step.outputTruncated ? { outputTruncated: true } : {}),
    ...(step.outputChars !== undefined ? { outputChars: step.outputChars } : {}),
  }));
}

/** How long it ran and what it spent, how it ended when it did not finish, and what it shared. */
function traceMeta(trace: CheckTrace): string {
  const parts = [s.traceMeta(elapsedInWords(trace.ms), trace.tokens.toLocaleString("en-US"))];
  const ended = s.traceEndedFor(trace.ended);
  if (ended) parts.push(trace.detail ? `${ended}: ${trace.detail}` : ended);
  if (trace.items.length > 1) parts.push(s.traceSharedFor(trace.items.length - 1));
  if (trace.stepsLeftOut) parts.push(s.traceLeftOut(trace.stepsLeftOut));
  return parts.join(" · ");
}

/** What a check session did, asked for when the check is shown; nothing while it comes or once the daemon no longer keeps it. */
function Trace(props: { store: Store; id: string; check: FollowupCheck & { n: number }; index: number }) {
  void props.store.loadCheckTrace(props.id, props.check.n);
  const trace = () => props.store.traces()[`${props.id}:${props.check.n}`];
  return (
    <If when={trace()}>
      {(t) => (
        <View class="mt-1.5 flex-col gap-1" testID={`check-${props.index}-trace`}>
          <If when={t().steps.length > 0} else={<Text class="text-[12px] text-ink-3">{s.traceNoSteps}</Text>}>
            <Steps item={{ kind: "steps", key: `check${props.check.n}`, steps: asSteps(props.check, t().steps) }} />
          </If>
          <Text class="text-[11.5px] tabular-nums text-ink-3" testID={`check-${props.index}-trace-meta`}>
            {traceMeta(t())}
          </Text>
        </View>
      )}
    </If>
  );
}

function Check(props: { store: Store; id: string; check: FollowupCheck; index: number; now: number }) {
  const look = () => verdictLook(props.check.verdict);
  const reason = () => REASON[props.check.reason]?.() ?? props.check.reason;
  return (
    <Item size="sm" selectable={false} testID={`check-${props.index}`}>
      <ItemMedia class="self-start pt-0.5">
        <LookIcon look={look()} testID={`check-${props.index}-verdict`} />
      </ItemMedia>
      <ItemContent>
        <Text class="text-[12px] tabular-nums text-ink-3">{s.checkAtReason(shortTime(props.check.at, props.now), reason())}</Text>
        <If when={props.check.note}>
          {(note) => (
            <Text class="select-text text-[13px] font-medium leading-[20px] text-ink" testID={`check-${props.index}-note`}>
              {note()}
            </Text>
          )}
        </If>
        <Text class="select-text text-[13px] leading-[20px] text-ink-2" testID={`check-${props.index}-observation`}>
          {props.check.observation}
        </Text>
        <If when={props.check.notification === "unconfirmed"}>
          <Text class="text-[12px] text-ink-3" testID="followup-notification-unconfirmed">
            {s.followupNotificationUnconfirmed}
          </Text>
        </If>
        <If when={(props.check.evidence ?? []).length > 0}>
          <View class="mt-1 flex-col gap-1.5 border-l border-line pl-2.5">
            <Each of={props.check.evidence ?? []} key={(line: string, i: number) => `${i}:${line}`}>
              {(line, i) => <Evidence line={line()} testID={`check-${props.index}-evidence-${i()}`} />}
            </Each>
          </View>
        </If>
        <If when={hasTrace(props.check) ? props.check : null}>
          {(check) => <Trace store={props.store} id={props.id} check={check()} index={props.index} />}
        </If>
      </ItemContent>
    </Item>
  );
}

function Details(props: {
  store: Store; item: FollowupView; now: number; snoozing: boolean;
  onCheck: () => void; onSnooze: () => void; onEnd: () => void; onDelete: () => void;
}) {
  const item = () => props.item;
  const checking = () => isChecking(props.store, item());
  const snoozedUntil = () => {
    const until = item().snoozedUntil;
    return !isEnded(item()) && until && Date.parse(until) > props.now ? until : null;
  };
  return (
    <Scroll class="min-h-0 flex-1" contentClass="items-center px-4 pb-16 pt-6 sm:px-8">
      <View class="w-full max-w-[720px] flex-col gap-5">
        <View class="flex-col gap-2.5">
          <If when={item().backoffMinutes !== undefined && !isEnded(item())}>
            <View class="flex-row items-center gap-1.5" testID="followup-backoff">
              <LookIcon look={stateLook("cannot")} size={14} />
              <Text class="text-[12.5px] text-ink-2">{backoffInWords(item().backoffMinutes ?? 0)}</Text>
            </View>
          </If>
          <Text class="text-[12.5px] text-ink-3" testID="followup-when">
            {followupWhen(item(), props.now, { backoff: false })}
          </Text>
          <If when={snoozedUntil()}>
            {(until) => (
              <Text class="text-[12.5px] text-ink-2" testID="followup-snoozed-until">
                {s.followupSnoozedUntil(upcoming(until(), props.now))}
              </Text>
            )}
          </If>
          <View class="flex-row flex-wrap gap-2">
            <If when={!isEnded(item())}>
              <Button
                variant="secondary"
                size="sm"
                label={s.followupCheckNow}
                disabled={checking()}
                leading={checking() ? <Spinner size="sm" tint={colors.foreground} /> : <Icon glyph="retry" size={13} />}
                onPress={props.onCheck}
                testID="followup-check"
              />
              <Button
                variant="secondary"
                size="sm"
                label={s.followupSnooze}
                disabled={checking() || props.snoozing}
                leading={<Icon glyph="clock" size={13} />}
                onPress={props.onSnooze}
                testID="followup-snooze"
              />
              <Button variant="secondary" size="sm" label={s.followupEnd} leading={<Icon glyph="ended" size={13} />} onPress={props.onEnd} testID="followup-end" />
            </If>
            <If when={isEnded(item())}>
              <Button variant="secondary" size="sm" label={s.delete} leading={<Icon glyph="trash" size={13} />} onPress={props.onDelete} testID="followup-delete" />
            </If>
          </View>
        </View>
        <Card testID="followup-about">
          <CardHeader>
            <CardTitle>{s.followupAbout}</CardTitle>
          </CardHeader>
          <CardContent>
            <View class="flex-col gap-3">
              <Field label={s.followupGoal} value={item().goal} testID="followup-goal" />
              <Field label={s.followupHow} value={item().check} testID="followup-how" />
              <Field label={s.followupEndWhen} value={item().endWhen} testID="followup-end-when" />
              <Field label={s.followupEvery} value={everyInWords(item().everyMinutes)} />
              <If when={isEnded(item()) && item().endReason}>
                <Field label={s.followupEndReason} value={item().endReason ?? ""} testID="followup-end-reason" />
              </If>
            </View>
          </CardContent>
        </Card>
        <Card testID="followup-last">
          <CardHeader>
            <CardTitle>{s.followupLastSeen}</CardTitle>
          </CardHeader>
          <CardContent>
            <View class="flex-col gap-1">
              <Text class="select-text text-[13px] leading-[20px] text-ink-2" testID="followup-last-observation">
                {item().lastObservation ?? s.followupNothingSeen}
              </Text>
              <If when={item().lastObservedAt}>
                {(at) => <Text class="text-[11.5px] text-ink-3">{s.followupSeenAgo(ago(at(), props.now))}</Text>}
              </If>
            </View>
          </CardContent>
        </Card>
        <Card testID="followup-history">
          <CardHeader>
            <CardTitle>{s.followupHistory}</CardTitle>
          </CardHeader>
          <CardContent>
            <If when={item().history.length > 0} else={<Text class="text-[12.5px] text-ink-3">{s.followupNoChecks}</Text>}>
              <ItemGroup>
                <Each of={newestFirst(item().history)} key={(check: FollowupCheck) => (check.n !== undefined ? `n${check.n}` : `${check.at}:${check.verdict}`)}>
                  {(check, index) => (
                    <View>
                      <If when={index() > 0}>
                        <ItemSeparator />
                      </If>
                      <Check store={props.store} id={item().id} check={check()} index={index()} now={props.now} />
                    </View>
                  )}
                </Each>
              </ItemGroup>
            </If>
          </CardContent>
        </Card>
      </View>
    </Scroll>
  );
}

export function FollowupPage(props: { store: Store; id: string; onBack: () => void }) {
  const store = props.store;
  const now = signal(Date.now());
  const tick = setInterval(() => now.set(Date.now()), 30_000);
  cleanup(() => clearInterval(tick));
  const item = () => store.followups().find((f) => f.id === props.id);
  const snoozing = signal(false);
  /** The question before ending or deleting is open, and which one (kept while it closes). */
  const askOpen = signal(false);
  const asked = signal<"end" | "delete">("end");
  const ask = (which: "end" | "delete") => {
    asked.set(which);
    askOpen.set(true);
  };
  /** The title as last seen, for the header and the questions once the item is gone. */
  let lastTitle = props.id;
  const title = () => {
    const current = item();
    if (current) lastTitle = current.title;
    return lastTitle;
  };
  const look = () => {
    const current = item();
    return current ? stateLook(stateOf(store, current, now())) : null;
  };

  const check = async () => {
    const result = await store.checkFollowup(props.id);
    if (result.ok) toast.success(s.followupCheckStarted, { id: "followup-action", testID: "followup-outcome" });
    else toast.error(s.followupCheckRefusedFor(result.code, result.reason), { id: "followup-action", testID: "followup-refusal" });
  };
  const snooze = async () => {
    if (snoozing()) return;
    snoozing.set(true);
    try {
      const result = await store.snoozeFollowup(props.id);
      if (result.ok) {
        if (item()?.status === "active") toast.success(s.followupSnoozedToast, { id: "followup-action", testID: "followup-outcome" });
      } else toast.error(s.followupSnoozeRefusedFor(result.code, result.reason), { id: "followup-action", testID: "followup-refusal" });
    } finally {
      snoozing.set(false);
    }
  };
  const end = async () => {
    const result = await store.endFollowup(props.id);
    if (result.ok) toast.success(s.followupEndedToast, { id: "followup-action", testID: "followup-outcome" });
    else toast.error(s.followupEndRefusedFor(result.code, result.reason), { id: "followup-action", testID: "followup-refusal" });
  };
  const remove = async () => {
    const result = await store.deleteFollowup(props.id);
    if (result.ok) {
      toast.success(s.followupDeletedToast, { id: "followup-action", testID: "followup-outcome" });
      props.onBack();
    } else toast.error(s.followupDeleteRefusedFor(result.code, result.reason), { id: "followup-action", testID: "followup-refusal" });
  };

  return (
    <View class="min-h-0 flex-1 flex-col" testID="followup-page">
      <View class="h-12 shrink-0 flex-row items-center gap-2 border-b border-line px-2.5 sm:px-4">
        <Button
          variant="quiet"
          size="xs"
          label={s.taskBack}
          leading={<Icon glyph="chevronLeft" size={15} />}
          onPress={props.onBack}
          testID="followup-back"
        />
        <Text class="min-w-0 shrink truncate text-[13.5px] font-semibold text-ink" testID="followup-title">
          {title()}
        </Text>
        <If when={look()}>{(l) => <LookIcon look={l()} size={15} testID="followup-state" />}</If>
      </View>
      <If when={item()}>
        {(current) => (
          <Details
            store={store}
            item={current()}
            now={now()}
            snoozing={snoozing()}
            onCheck={() => void check()}
            onSnooze={() => void snooze()}
            onEnd={() => ask("end")}
            onDelete={() => ask("delete")}
          />
        )}
      </If>
      <If when={!item() && store.followupsAvailable() === true}>
        <Empty testID="followup-not-found">
          <EmptyHeader>
            <EmptyTitle>{s.followupNotFoundTitle}</EmptyTitle>
            <EmptyDescription>{s.followupNotFoundBody}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      </If>
      <If when={store.followupsAvailable() === false}>
        <Empty testID="followup-too-old">
          <EmptyHeader>
            <EmptyTitle>{s.followupTooOldTitle}</EmptyTitle>
          </EmptyHeader>
        </Empty>
      </If>
      <AlertDialog
        open={askOpen()}
        onOpenChange={(open) => askOpen.set(open)}
        onAction={({ action }) => {
          // One action id: the question's kind decides what it does (an action's id is read once).
          if (action !== "confirm") return;
          if (asked() === "delete") void remove();
          else void end();
        }}
      >
        <AlertDialogContent>
          <AlertDialogTitle>{asked() === "delete" ? s.deleteTitle(title()) : s.followupEndTitle(title())}</AlertDialogTitle>
          <AlertDialogDescription>{asked() === "delete" ? s.followupDeleteBody : s.followupEndBody}</AlertDialogDescription>
          <AlertDialogCancel>{s.cancel}</AlertDialogCancel>
          <AlertDialogAction id="confirm" role="destructive">
            {asked() === "delete" ? s.delete : s.followupEnd}
          </AlertDialogAction>
        </AlertDialogContent>
      </AlertDialog>
    </View>
  );
}
