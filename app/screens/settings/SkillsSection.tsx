// 技能: the skills the assistant follows in its background tasks (docs/api.md "Skills"). The
// owner decided: view and delete only; the assistant writes and changes skills itself, or when
// asked. At the top what a skill is, the folder the daemon names and one line on how to add one;
// then the list (name, description, who wrote it: shipped with cutiepi, added by the person or
// written by the assistant, from the daemon's `author`, its size, whether it has scripts, when
// and by whom it last changed), with what the daemon could not load; a skill opens to its
// SKILL.md, its text files and the earlier texts of its SKILL.md, each as literal text
// in a CodeBlock (a skill is instructions for the model: never rendered as markup, its links
// never followed), and 删除技能 for one that may be deleted, asking first. Kept current by the
// `skills` event. A daemon from before skills shows no section (screens/settings/Settings.tsx).
//
// Composed from the libraries (app/README.md): shadcn-nsh Items in Pressables on a card, Alert,
// Empty, CodeBlock, AlertDialog and Toast; Beautiful UI Buttons; View and Text for layout.

import { Text, View, cleanup, signal } from "nsh";
import { Button } from "../../components/Button";
import { Icon } from "../../components/Icon";
import { Alert, ALERT_ICON, AlertDescription, AlertTitle } from "../../components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "../../components/ui/alert-dialog";
import { CodeBlock, CodeBlockActions, CodeBlockContent, CodeBlockCopyButton, CodeBlockHeader, CodeBlockTitle } from "../../components/ui/code-block";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle, EMPTY_ICON } from "../../components/ui/empty";
import { FieldDescription } from "../../components/ui/field";
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemSeparator, ItemTitle } from "../../components/ui/item";
import { Pressable } from "../../components/ui/pressable";
import { Spinner } from "../../components/ui/spinner";
import { colors } from "../../lib/ui/theme";
import { ago, fileSize } from "../../data/format";
import { type SkillReadResult, type Skills, skillOrigin } from "../../data/skills";
import type { SkillDetail, SkillView } from "../../data/types";
import { s } from "../../strings";
import { shadow } from "../../theme/tokens";
import { Actions, notify } from "./common";

/** Where a skill came from, in words. */
export function originText(skill: SkillView): string {
  switch (skillOrigin(skill)) {
    case "bundled":
      return s.skillOriginBundled;
    case "person":
      return s.skillOriginPerson;
    case "assistant":
      return s.skillOriginAssistant;
    default:
      return s.skillOriginAdded;
  }
}

/** When and by whom it last changed: the daemon's index where it keeps one, else the file's time. */
function changedText(skill: SkillView, now: number): string | undefined {
  if (skill.changedAt) return skill.changedBy === "assistant" ? s.skillChangedByAssistant(ago(skill.changedAt, now)) : s.skillChangedByPerson(ago(skill.changedAt, now));
  return skill.modifiedAt ? s.skillChanged(ago(skill.modifiedAt, now)) : undefined;
}

/** One line about a skill: who wrote it, its size, scripts, its latest change, and whether tasks are told of it. */
function metaLine(skill: SkillView, now: number): string {
  const changed = changedText(skill, now);
  return [
    originText(skill),
    fileSize(skill.size),
    ...(skill.hasScripts ? [s.skillHasScripts] : []),
    ...(changed ? [changed] : []),
    ...(skill.sessions && skill.sessions.length === 0 ? [s.skillNoSessions] : []),
  ].join(" · ");
}

/** Who wrote an earlier text, in words. */
const byText = (by: string, task?: string) => (by === "assistant" ? (task ? s.skillByAssistantTask(task) : s.skillByAssistant) : s.skillByPerson);

/** Why a delete was refused, by the daemon's `code`, in the app's words. */
export function skillRefusal(code: string | undefined, reason: string): string {
  if (code === "unknown_skill") return s.skillRefusedUnknown;
  if (code === "bundled") return s.skillRefusedBundled;
  if (code === "outside") return s.skillRefusedOutside;
  return s.skillRefusedOther(reason);
}

/** A file's text in a CodeBlock with its path and Copy: literal text, wrapped; a cut file says so. */
function FileText(props: { title: string; text: string; truncated?: boolean; testID: string }) {
  return (
    <View class="gap-1 py-1.5">
      <CodeBlock size="sm" testID={props.testID}>
        <CodeBlockHeader>
          <CodeBlockTitle>{props.title}</CodeBlockTitle>
          <CodeBlockActions>
            <CodeBlockCopyButton value={props.text} testID={`${props.testID}-copy`} />
          </CodeBlockActions>
        </CodeBlockHeader>
        <CodeBlockContent wrap>{props.text}</CodeBlockContent>
      </CodeBlock>
      <If when={props.truncated}>
        <Text class="text-[11.5px] text-ink-3">{s.skillTextCut}</Text>
      </If>
    </View>
  );
}

/** One skill read in full, with 删除技能 when it may be deleted. */
function SkillReader(props: { skills: Skills; id: string; now: number; onBack: () => void }) {
  const result = signal<SkillReadResult | null>(null);
  const askDelete = signal(false);
  const load = () => void props.skills.read(props.id).then((r) => result.set(r));
  load();
  const remove = async () => {
    const r = result();
    const name = r?.ok ? r.detail.skill.name : props.id;
    const outcome = await props.skills.remove(props.id);
    if (outcome.ok) {
      notify("skill-delete", { tone: "ok", text: s.skillDeleted(name) });
      props.onBack();
    } else notify("skill-delete", { tone: "bad", text: skillRefusal(outcome.code, outcome.reason) });
  };
  return (
    <View testID="skill-reader">
      <View class="flex-row pb-2 pt-1">
        <Button variant="quiet" size="xs" label={s.skillAll} leading={<Icon glyph="chevronLeft" size={14} />} onPress={props.onBack} testID="skill-back" />
      </View>
      <If
        when={result()}
        else={
          <View class="flex-row items-center gap-2.5 py-6">
            <Spinner size="sm" tint={colors.mutedForeground} />
            <Text class="text-[13px] text-ink-2">{s.skillLoading}</Text>
          </View>
        }
      >
        {(r) => (
          <If
            when={r().ok ? (r() as Extract<SkillReadResult, { ok: true }>).detail : null}
            else={
              <Empty testID="skill-gone">
                <EmptyHeader>
                  <EmptyTitle>
                    {(r() as Extract<SkillReadResult, { ok: false }>).gone
                      ? s.skillGone
                      : s.skillReadFailed((r() as Extract<SkillReadResult, { ok: false }>).reason)}
                  </EmptyTitle>
                </EmptyHeader>
              </Empty>
            }
          >
            {(detail) => (
              <View class="gap-1">
                <View class="flex-row items-center gap-2">
                  <View class="text-ink-3">
                    <Icon glyph="skill" size={16} />
                  </View>
                  <Text class="select-text text-[15px] font-semibold text-ink" testID="skill-name">
                    {detail().skill.name}
                  </Text>
                </View>
                <Text class="select-text text-[13px] leading-5 text-ink-2" testID="skill-description">
                  {detail().skill.description}
                </Text>
                <FieldDescription testID="skill-meta">{metaLine(detail().skill, props.now)}</FieldDescription>
                <If when={detail().skill.createdAt}>
                  <FieldDescription testID="skill-written">
                    {detail().skill.author === "assistant" && detail().skill.createdByTask
                      ? s.skillWrittenByTask(detail().skill.createdByTask ?? "", ago(detail().skill.createdAt ?? "", props.now))
                      : s.skillFirstSeen(ago(detail().skill.createdAt ?? "", props.now))}
                  </FieldDescription>
                </If>
                <Text class="select-text font-mono text-[11.5px] text-ink-3">{detail().skill.location}</Text>
                <FileText title="SKILL.md" text={detail().text} truncated={detail().textTruncated} testID="skill-file-SKILL.md" />
                <Each of={detail().files.filter((file) => file.path !== "SKILL.md")} key={(file: SkillDetail["files"][number]) => file.path}>
                  {(file) => (
                    <If
                      when={!file().binary && file().text !== undefined}
                      else={<Text class="py-1 font-mono text-[12px] text-ink-3">{s.skillFileBinary(file().path)}</Text>}
                    >
                      <FileText title={file().path} text={file().text ?? ""} truncated={file().truncated} testID={`skill-file-${file().path}`} />
                    </If>
                  )}
                </Each>
                <If when={(detail().history?.length ?? 0) > 0}>
                  <Text class="pb-0.5 pt-3 text-[13px] font-medium text-ink" testID="skill-history">
                    {s.skillHistory}
                  </Text>
                  <Each of={detail().history ?? []} key={(h: NonNullable<SkillDetail["history"]>[number]) => h.replacedAt}>
                    {(h, i) => (
                      <FileText
                        title={s.skillHistoryEntry(ago(h().replacedAt, props.now), byText(h().by, h().byTask))}
                        text={h().text}
                        testID={`skill-history-${i()}`}
                      />
                    )}
                  </Each>
                </If>
                <If when={detail().skill.deletable}>
                  <Actions>
                    <Button variant="secondary" size="sm" label={s.skillDelete} leading={<Icon glyph="trash" size={14} />} onPress={() => askDelete.set(true)} testID="skill-delete" />
                  </Actions>
                </If>
              </View>
            )}
          </If>
        )}
      </If>
      <AlertDialog
        open={askDelete()}
        onOpenChange={(open) => askDelete.set(open)}
        onAction={({ action }) => {
          if (action === "delete") void remove();
        }}
      >
        <AlertDialogContent>
          <AlertDialogTitle>{s.skillDeleteTitle(result()?.ok ? (result() as Extract<SkillReadResult, { ok: true }>).detail.skill.name : props.id)}</AlertDialogTitle>
          <AlertDialogDescription>{s.skillDeleteBody}</AlertDialogDescription>
          <AlertDialogCancel>{s.cancel}</AlertDialogCancel>
          <AlertDialogAction id="delete" role="destructive">
            {s.delete}
          </AlertDialogAction>
        </AlertDialogContent>
      </AlertDialog>
    </View>
  );
}

/** The list: what a skill is, the folder, how to add one, the skills, what could not be loaded. */
function SkillList(props: { skills: Skills; now: number; onOpen: (id: string) => void }) {
  const list = () => props.skills.list();
  return (
    <View class="gap-3 pt-1">
      <View class="gap-1">
        <Text class="text-[13px] font-medium leading-5 text-ink">{s.skillsIntroTitle}</Text>
        <Text class="text-[12.5px] leading-[19px] text-ink-2">{s.skillsIntroBody}</Text>
        <Text class="text-[12.5px] leading-[19px] text-ink-2" testID="skills-how">
          {s.skillsHowToAdd}
        </Text>
        <If when={list()?.directory}>
          <View class="flex-row items-center gap-1.5 pt-1 text-ink-3" testID="skills-folder">
            <Icon glyph="folder" size={14} />
            <Text class="text-[12px] text-ink-3">{s.skillsFolder}</Text>
            <Text class="min-w-0 shrink select-text font-mono text-[12px] text-ink-2">{list()?.directory ?? ""}</Text>
          </View>
        </If>
      </View>
      <If when={(list()?.problems.length ?? 0) > 0}>
        <Alert variant="destructive" testID="skills-problems">
          <Icon glyph="warning" size={ALERT_ICON} />
          <AlertTitle>{s.skillProblemsTitle}</AlertTitle>
          <AlertDescription>
            <Each of={list()?.problems ?? []} key={(p: { path: string; message: string }) => `${p.path}:${p.message}`}>
              {(problem) => <Text class="select-text text-[12.5px] leading-[19px]">{`${problem().path}: ${problem().message}`}</Text>}
            </Each>
          </AlertDescription>
        </Alert>
      </If>
      <If
        when={(list()?.skills.length ?? 0) > 0}
        else={
          <Empty testID="skills-empty">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Icon glyph="skill" size={EMPTY_ICON} />
              </EmptyMedia>
              <EmptyTitle>{s.skillsEmptyTitle}</EmptyTitle>
              <EmptyDescription>{s.skillsHowToAdd}</EmptyDescription>
            </EmptyHeader>
          </Empty>
        }
      >
        <View class={`w-full overflow-hidden rounded-card bg-surface px-1 py-1 ${shadow.card}`}>
          <ItemGroup>
            <Each of={list()?.skills ?? []} key={(skill: SkillView) => skill.id}>
              {(skill, index) => (
                <View>
                  <If when={index() > 0}>
                    <ItemSeparator />
                  </If>
                  <Pressable onPress={() => props.onOpen(skill().id)} accessibilityLabel={s.skillOpenFor(skill().name)} testID={`skill-${skill().id}`}>
                    <Item size="sm" selectable={false}>
                      <ItemMedia>
                        <View class="text-ink-3">
                          <Icon glyph={skill().hasScripts ? "script" : "skill"} size={16} />
                        </View>
                      </ItemMedia>
                      <ItemContent>
                        <ItemTitle>{skill().name}</ItemTitle>
                        <ItemDescription style={{ numberOfLines: 2 }}>{skill().description}</ItemDescription>
                        <ItemDescription style={{ numberOfLines: 1 }} testID={`skill-meta-${skill().id}`}>
                          {metaLine(skill(), props.now)}
                        </ItemDescription>
                      </ItemContent>
                      <ItemActions>
                        <View class="text-ink-3">
                          <Icon glyph="chevronRight" size={15} />
                        </View>
                      </ItemActions>
                    </Item>
                  </Pressable>
                </View>
              )}
            </Each>
          </ItemGroup>
        </View>
      </If>
    </View>
  );
}

export function SkillsSection(props: { skills: Skills }) {
  const reading = signal<string | null>(null);
  const now = signal(Date.now());
  const tick = setInterval(() => now.set(Date.now()), 30_000);
  cleanup(() => clearInterval(tick));
  void props.skills.refresh();
  return (
    <View testID="skills-section">
      <Each of={reading() ? [reading() as string] : []} key={(id: string) => id}>
        {(id) => <SkillReader skills={props.skills} id={id()} now={now()} onBack={() => reading.set(null)} />}
      </Each>
      <If when={reading() === null}>
        <SkillList skills={props.skills} now={now()} onOpen={(id) => reading.set(id)} />
      </If>
    </View>
  );
}
