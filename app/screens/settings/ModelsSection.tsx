// 模型, around the three things models are used for: 前台对话 (the conversation, models.main),
// 后台任务 (background tasks, models.background) and 跟进检查 (follow-up checks, models.checker).
// Each is one row: its name and what runs on it, and two outline pickers (shadcn-nsh Select in its
// outline variant), the model and the thinking effort. Choosing in a picker saves at once. The
// model's list is the endpoint's (fetched the first time it opens), searchable, with 手动填写 for a
// name it does not list; background tasks and follow-up checks also offer to follow the purpose
// before them (跟前台对话一样, 跟后台任务一样), and a value they follow is shown muted with the
// followed value, as `inherited` says. Each purpose has one 高级 disclosure: for background tasks
// and checks it holds another endpoint (用另一个接口: own address, key, connection test, own web
// search switch, 改回同一个接口) above the context window and output limit, and opens by itself
// while `inherited` says the endpoint or key is the purpose's own; the conversation's holds the
// two limits only. Below, 接口: the main endpoint and key (typed,
// saved with 保存; the key is write-only), 获取模型, 测试连接, and the endpoint's own web search
// with 测试搜索. A list fetched under 接口 for an address or key typed and not saved is the
// conversation picker's until they are saved: a model chosen from it waits in the same draft and is
// saved with them (other purposes keep the saved endpoint's list). A kept list is dropped when the
// saved address or key it came from changes. The history search model keeps its row. A daemon
// without a field shows nothing of what it lacks: no third row without `checker`, no effort
// without efforts, no switch without `webSearch`; without `inherited` a slot of its own is shown
// as its own.

import type { JSX } from "nsh";
import { Text, View, effect, signal, untracked } from "nsh";
import { Button } from "../../components/Button";
import { Icon } from "../../components/Icon";
import { glyphs } from "../../components/icons";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "../../components/ui/alert-dialog";
import { FieldDescription, FieldError } from "../../components/ui/field";
import { Input } from "../../components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger } from "../../components/ui/select";
import { Switch } from "../../components/ui/switch";
import type { DaemonSettings, SearchTestOutcome } from "../../data/daemonSettings";
import type { ListedModel, ModelCheckFields, ModelPatch, ModelSlot, ModelView, SettingsView } from "../../data/types";
import { s } from "../../strings";
import { Actions, DaemonGate, Group, notify, pendingMark, Row, fieldStyle, testRefusal } from "./common";

/** Picker values that are not a model or an effort: an effort or a model name is one word, so these cannot be one. */
const FOLLOW = "(follow)";
const DEFAULT_EFFORT = "(default)";
const MANUAL = "(manual)";

/** The fields a background or checker model may take from the model it follows. */
const FOLLOWED_FIELDS = ["baseUrl", "apiKey", "contextWindow", "maxTokens", "effort", "webSearch"] as const;

const purposeName = (which: ModelSlot) => (which === "main" ? s.purposeMain : which === "background" ? s.purposeBackground : s.purposeChecker);
const purposeHint = (which: ModelSlot) => (which === "main" ? s.purposeMainHint : which === "background" ? s.purposeBackgroundHint : s.purposeCheckerHint);
/** What a purpose follows when it has nothing of its own. */
const sameAs = (which: ModelSlot) => (which === "checker" ? s.sameAsBackground : s.sameAsMain);
const parentOf = (which: ModelSlot): ModelSlot => (which === "checker" ? "background" : "main");

/** What the section knows of the daemon's models, and the lists of the endpoints' models. */
function createModels(settings: DaemonSettings, view: () => SettingsView) {
  /** The endpoint's models, by the slot whose endpoint they came from. */
  const lists = signal<Partial<Record<ModelSlot, ListedModel[]>>>({});
  const listing = signal<Partial<Record<ModelSlot, boolean>>>({});
  const listErrors = signal<Partial<Record<ModelSlot, string>>>({});
  /** The daemon answered 404 to the list: it cannot list models. */
  const listGone = signal(false);
  /** A refusal of a choice, shown by the purpose's row. */
  const errors = signal<Partial<Record<ModelSlot, string>>>({});
  /** Counts the times a slot's kept list was dropped, so a list on its way for the old endpoint is not kept. */
  const dropped: Record<ModelSlot, number> = { main: 0, background: 0, checker: 0 };
  /**
   * The main endpoint as typed under 接口, with the list fetched for it while it is not saved and
   * the conversation's model chosen from that list: they are saved together. Typing in the
   * address or key again drops the list and the choice, which came from what was typed before.
   */
  const draftList = signal<ListedModel[] | null>(null);
  const draftChoice = signal<ModelPatch | null>(null);
  let draftEdits = 0;
  const mainDraft = createEndpointDraft(() => {
    draftEdits++;
    if (draftList() !== null) draftList.set(null);
    if (draftChoice() !== null) draftChoice.set(null);
  });

  /** The slot as the daemon shows it; null when it follows as a whole. */
  const slot = (which: ModelSlot): ModelView | null =>
    which === "main" ? view().models.main : which === "background" ? view().models.background : (view().models.checker ?? null);
  /** The model the purpose runs on: its own, or the one it follows. */
  const inEffect = (which: ModelSlot): ModelView => slot(which) ?? inEffect(parentOf(which));
  /** Whether the value shown for a field comes from the purpose followed. A daemon without `inherited` shows its own as its own. */
  const inherits = (which: ModelSlot, field: string): boolean => {
    if (which === "main") return false;
    const own = slot(which);
    return own === null || (own.inherited?.includes(field) ?? false);
  };
  /** The purpose has its own endpoint or key. */
  const ownEndpoint = (which: ModelSlot) => which !== "main" && slot(which) !== null && (!inherits(which, "baseUrl") || !inherits(which, "apiKey"));
  /** The slot whose endpoint a purpose's list comes from. */
  const endpointOf = (which: ModelSlot): ModelSlot => (which === "main" || ownEndpoint(which) ? which : endpointOf(parentOf(which)));
  const fallback = () => view().models.fallbackEfforts ?? view().models.efforts;
  /** The efforts a purpose's model offers: its own, or the fallback when they are not known. */
  const choices = (which: ModelSlot): readonly string[] => inEffect(which).efforts ?? fallback() ?? [];

  /** Drops the list kept for a slot's endpoint: its saved address or key is no longer the one the list came from. */
  function forgetList(which: ModelSlot) {
    dropped[which]++;
    if (lists()[which] !== undefined) lists.set({ ...lists(), [which]: undefined });
    if (listErrors()[which] !== undefined) listErrors.set({ ...listErrors(), [which]: undefined });
  }
  // A saved address that changed, or a key set or removed (here or in another client), is another
  // endpoint: its list goes. A key replaced by another one shows nothing in the view; this
  // client's own saves drop the list themselves.
  for (const which of ["main", "background", "checker"] as const) {
    let seen: string | undefined;
    effect(() => {
      const own = slot(which);
      const endpoint = JSON.stringify([own?.baseUrl ?? null, own?.apiKeySet ?? null]);
      untracked(() => {
        if (seen !== undefined && seen !== endpoint) forgetList(which);
        seen = endpoint;
      });
    });
  }

  /**
   * The models of a purpose's endpoint, kept for the pickers, and its failure shown by them. With
   * `draft`, the address and key typed under 接口 and not saved: the list is the draft's (the
   * conversation's picker offers it, a choice from it waits for the save), and a failure is only
   * given back, for 接口 to show.
   */
  async function fetchList(which: ModelSlot, typed: { baseUrl?: string; apiKey?: string } = {}, draft = false) {
    const root = endpointOf(which);
    const drops = dropped[root];
    const edits = draftEdits;
    listing.set({ ...listing(), [root]: true });
    if (!draft) listErrors.set({ ...listErrors(), [root]: undefined });
    const result = await settings.listModels({ which, ...typed });
    listing.set({ ...listing(), [root]: false });
    if (result.ok) {
      if (draft) {
        if (edits === draftEdits) {
          draftList.set(result.models);
          draftChoice.set(null);
        }
      } else if (drops === dropped[root]) lists.set({ ...lists(), [root]: result.models });
      return result;
    }
    if ("unsupported" in result) listGone.set(true);
    else if (!draft) listErrors.set({ ...listErrors(), [root]: "field" in result ? s.settingError(result.field, result.message) : s.listFailed(result.error) });
    return result;
  }

  /**
   * Saves a change of one slot: the outcome as a toast, a refusal under the field it names when
   * `refuse` shows it there, else by the purpose's row.
   */
  async function save(which: ModelSlot, patch: ModelPatch | null, refuse?: (field: string, message: string) => boolean): Promise<boolean> {
    errors.set({ ...errors(), [which]: undefined });
    const result = await settings.save({ models: { [which]: patch } });
    if (!result.ok) {
      const text = s.settingError(result.field, result.message);
      if (!refuse?.(result.field, text)) errors.set({ ...errors(), [which]: text });
      return false;
    }
    notify(`model-${which}`, { tone: "quiet", text: s.saved });
    return true;
  }

  /** A change to a slot that follows as a whole names the model it runs on: the daemon needs one. */
  const withName = (which: ModelSlot, patch: ModelPatch): ModelPatch =>
    which !== "main" && slot(which) === null && patch.id === undefined ? { id: inEffect(which).id ?? "", ...patch } : patch;

  /** The model a test of a purpose's endpoint names: for the conversation, the one waiting to be saved with what is typed. */
  const testedId = (which: ModelSlot): string | null | undefined => {
    const waiting = which === "main" ? draftChoice()?.id : undefined;
    return waiting ?? inEffect(which).id;
  };

  /** The draft's list and choice are saved or no longer apply. */
  const clearDraft = () => {
    draftList.set(null);
    draftChoice.set(null);
  };

  return {
    lists,
    listing,
    listErrors,
    listGone,
    errors,
    mainDraft,
    draftList,
    draftChoice,
    clearDraft,
    testedId,
    slot,
    inEffect,
    inherits,
    ownEndpoint,
    endpointOf,
    fallback,
    choices,
    fetchList,
    forgetList,
    save,
    withName,
  };
}

type ModelsState = ReturnType<typeof createModels>;

/** What 测试搜索 came to, in the app's words; an unconfirmed search keeps the answer's first line, shown as text. */
function searchOutcome(result: SearchTestOutcome): { tone: "ok" | "bad" | "quiet"; text: string; answer?: string } | null {
  if (result.ok) {
    if (result.searched === true) return { tone: "ok", text: s.searchTestSearchedFor(result.searches, result.tokens?.total ?? null, Math.round(result.ms / 100) / 10) };
    if (result.searched === false) return { tone: "quiet", text: s.searchTestNoSearch };
    const first = result.answer.split("\n")[0]?.trim() ?? "";
    // An empty answer has no first line to judge it by: say so rather than show nothing.
    return first ? { tone: "quiet", text: s.searchTestUnconfirmed, answer: first } : { tone: "quiet", text: s.searchTestUnconfirmedEmpty };
  }
  if ("unsupported" in result) return null;
  if ("field" in result) return { tone: "bad", text: s.settingError(result.field, result.message) };
  return { tone: "bad", text: s.searchTestFailed(result.error) };
}

/**
 * 使用接口自带的联网搜索 for one purpose: a switch that saves at once, what it means and the
 * fallback, and 测试搜索 with the endpoint and key typed above it. The test can take half a minute;
 * only its own button waits. A purpose that follows shows the choice it follows, and says so.
 */
function SearchSwitch(props: {
  which: ModelSlot;
  models: ModelsState;
  settings: DaemonSettings;
  /** The endpoint and key typed (unsaved) above the switch. */
  typed: () => ModelCheckFields;
  /** A refused typed value goes under its field there. */
  refuse: (field: string, message: string) => boolean;
  compact?: boolean;
}) {
  const testing = signal(false);
  const outcome = signal<ReturnType<typeof searchOutcome>>(null);
  const on = () => props.models.inEffect(props.which).webSearch === "endpoint";
  const following = () => props.models.inherits(props.which, "webSearch");
  const description = () =>
    [s.webSearchHint, s.webSearchFallback, ...(props.which !== "main" && following() ? [s.inheritedNote(sameAs(props.which))] : [])].join("\n");
  const test = async () => {
    outcome.set(null);
    testing.set(true);
    const id = props.models.testedId(props.which);
    const typed = props.typed();
    const result = await props.settings.searchTest({ which: props.which, ...(id ? { id } : {}), ...typed });
    testing.set(false);
    // A value the daemon refused is shown under its own field, as for a save or a connection test.
    if (!result.ok && "field" in result && props.refuse(result.field, testRefusal(result.field, result.message, typed))) return;
    outcome.set(searchOutcome(result));
  };
  return (
    <Row title={s.webSearch} description={description()} stacked={props.compact} testID={`settings-row-${props.which}-webSearch`}>
      <View class="gap-2" style={fieldStyle(props.compact)}>
        <View class="flex-row flex-wrap items-center gap-2">
          <Switch
            checked={on()}
            onCheckedChange={(next) => void props.models.save(props.which, props.models.withName(props.which, { webSearch: next ? "endpoint" : "off" }))}
            accessibilityLabel={s.fieldOf(purposeName(props.which), s.webSearch)}
            testID={`model-${props.which}-webSearch`}
          />
          <If when={props.which !== "main" && !following() && props.models.slot(props.which) !== null}>
            <Button
              size="sm"
              variant="quiet"
              label={s.followAgain(sameAs(props.which))}
              onPress={() => void props.models.save(props.which, { webSearch: null })}
              testID={`model-${props.which}-webSearch-follow`}
            />
          </If>
        </View>
        <View class="flex-row flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="secondary"
            label={s.searchTest}
            leading={pendingMark(testing())}
            disabled={testing()}
            onPress={() => void test()}
            testID={`model-${props.which}-search-test`}
          />
        </View>
        <If when={testing()}>
          <FieldDescription testID={`model-${props.which}-search-pending`}>{s.searchTestPending}</FieldDescription>
        </If>
        <If when={testing() ? null : outcome()}>
          {(result) => (
            <If
              when={result().tone === "bad"}
              else={
                <View class="gap-1" testID={`model-${props.which}-search-outcome`}>
                  <FieldDescription>{result().text}</FieldDescription>
                  <If when={result().answer !== undefined}>
                    <Text class="select-text font-mono text-[12px] leading-[18px] text-ink-2" testID={`model-${props.which}-search-answer`}>
                      {result().answer ?? ""}
                    </Text>
                  </If>
                </View>
              }
            >
              <FieldError testID={`model-${props.which}-search-outcome`} errors={[{ message: result().text }]} />
            </If>
          )}
        </If>
      </View>
    </Row>
  );
}

/**
 * An address and a key typed for an endpoint; the key is write-only and never filled in.
 * `onEdit` is told when the person types in either field.
 */
function createEndpointDraft(onEdit?: () => void) {
  const baseUrl = signal("");
  const apiKey = signal("");
  const dirty = signal(false);
  const errors = signal<{ baseUrl?: string; apiKey?: string }>({});
  /** The saved address, as last heard from the daemon. */
  let saved = "";
  /** The person typed in the address since the draft was filled (a key typed alone leaves it the saved one). */
  let addressTouched = false;
  return {
    baseUrl,
    apiKey,
    dirty,
    errors,
    load(address: string) {
      saved = address;
      addressTouched = false;
      baseUrl.set(address);
      apiKey.set("");
      dirty.set(false);
    },
    /**
     * The saved address changed (in another client) while something is typed here: an address
     * the person has not touched follows it, so a key typed alone never carries an old address
     * back. What came from the address shown before goes with it (`onEdit`).
     */
    follow(address: string) {
      saved = address;
      if (addressTouched || baseUrl() === address) return;
      baseUrl.set(address);
      onEdit?.();
    },
    set(field: "baseUrl" | "apiKey", value: string) {
      (field === "baseUrl" ? baseUrl : apiKey).set(value);
      if (field === "baseUrl") addressTouched = true;
      dirty.set(true);
      onEdit?.();
      // A refusal is about the address and key together (a key the address needs, say): typing in either clears it.
      if (errors().baseUrl || errors().apiKey) errors.set({});
    },
    /**
     * Only what the person changed, for a save: the address when they typed another one than the
     * saved one ("" clears it), the key when one is typed.
     */
    changes(): { baseUrl?: string; apiKey?: string } {
      const out: { baseUrl?: string; apiKey?: string } = {};
      const typed = baseUrl().trim();
      if (addressTouched && typed !== saved) out.baseUrl = typed;
      if (apiKey().trim()) out.apiKey = apiKey().trim();
      return out;
    },
    /** The values typed, for a test or a list: those not typed are the saved ones. */
    typed(): { baseUrl?: string; apiKey?: string } {
      const out: { baseUrl?: string; apiKey?: string } = {};
      if (baseUrl().trim()) out.baseUrl = baseUrl().trim();
      if (apiKey().trim()) out.apiKey = apiKey().trim();
      return out;
    },
    /** Shows a refusal under its field; false when the daemon named another field. */
    refuse(field: string, message: string): boolean {
      const last = field.split(".").pop();
      if (last !== "baseUrl" && last !== "apiKey") return false;
      errors.set({ [last]: message });
      return true;
    },
  };
}

/** The address and key rows of an endpoint draft. */
function EndpointFields(props: {
  which: ModelSlot;
  draft: ReturnType<typeof createEndpointDraft>;
  keySet: boolean;
  /** The address followed, shown while the field is empty. */
  followed?: string;
  compact?: boolean;
}) {
  const group = purposeName(props.which);
  return (
    <>
      <Row title={s.modelEndpoint} description={s.modelEndpointHint} stacked={props.compact} error={props.draft.errors().baseUrl} testID={`settings-row-${props.which}-baseUrl`}>
        <Input
          value={props.draft.baseUrl()}
          onChange={({ value }) => props.draft.set("baseUrl", value)}
          placeholder={props.followed ?? "https://api.example.com/v1"}
          accessibilityLabel={s.fieldOf(group, s.modelEndpoint)}
          testID={`model-${props.which}-baseUrl`}
          invalid={!!props.draft.errors().baseUrl}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          style={fieldStyle(props.compact)}
        />
      </Row>
      <Row title={s.apiKey} description={s.apiKeyHint} stacked={props.compact} error={props.draft.errors().apiKey} testID={`settings-row-${props.which}-apiKey`}>
        <Input
          value={props.draft.apiKey()}
          onChange={({ value }) => props.draft.set("apiKey", value)}
          placeholder={props.keySet ? s.tokenKeep : props.followed !== undefined ? s.inheritPlaceholder : s.apiKeyPlaceholder}
          accessibilityLabel={s.fieldOf(group, s.apiKey)}
          testID={`model-${props.which}-apiKey`}
          invalid={!!props.draft.errors().apiKey}
          masked
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect={false}
          style={fieldStyle(props.compact)}
        />
      </Row>
    </>
  );
}

/** 测试连接 for a purpose, with what is typed: the time it took, or why not, as a toast; a refused value under its field. */
async function testConnection(which: ModelSlot, models: ModelsState, settings: DaemonSettings, typed: ModelCheckFields, refuse: (field: string, message: string) => boolean) {
  const id = models.testedId(which);
  const result = await settings.testModel({ which, ...(id ? { id } : {}), ...typed });
  if (result.ok) notify(`model-${which}`, { tone: "ok", text: s.testOk(result.ms) });
  else if ("field" in result) {
    const text = testRefusal(result.field, result.message, typed);
    if (!refuse(result.field, text)) notify(`model-${which}`, { tone: "bad", text });
  } else notify(`model-${which}`, { tone: "bad", text: s.testFailed(result.error) });
}

/** 用另一个接口: a purpose's own address and key (and its own search switch), or back to the one it follows. */
function OwnEndpoint(props: { which: ModelSlot; models: ModelsState; settings: DaemonSettings; compact?: boolean }) {
  const draft = createEndpointDraft();
  const saving = signal(false);
  const testing = signal(false);
  const view = () => props.models.slot(props.which);
  effect(() => {
    const own = view();
    untracked(() => {
      const address = own && !props.models.inherits(props.which, "baseUrl") ? (own.baseUrl ?? "") : "";
      if (draft.dirty()) draft.follow(address);
      else draft.load(address);
    });
  });
  const save = async () => {
    // Only what the person changed: an address left alone is not sent back with a new key. An
    // emptied address is not sent: 改回同一个接口 is the way back to the one followed.
    const { baseUrl, apiKey } = draft.changes();
    const typed: ModelPatch = { ...(baseUrl ? { baseUrl } : {}), ...(apiKey ? { apiKey } : {}) };
    if (Object.keys(typed).length === 0) return;
    saving.set(true);
    const result = await props.settings.save({ models: { [props.which]: props.models.withName(props.which, typed) } });
    saving.set(false);
    if (!result.ok) {
      const text = s.settingError(result.field, result.message);
      if (!draft.refuse(result.field, text)) props.models.errors.set({ ...props.models.errors(), [props.which]: text });
      return;
    }
    // Another address or another key is another endpoint: the list kept for the old one goes.
    props.models.forgetList(props.which);
    const now = result.view.models[props.which];
    draft.load(now && !(now.inherited?.includes("baseUrl") ?? false) ? (now.baseUrl ?? "") : "");
    notify(`model-${props.which}`, { tone: "quiet", text: s.saved });
  };
  return (
    <View testID={`model-${props.which}-endpoint`}>
      <EndpointFields
        which={props.which}
        draft={draft}
        keySet={!props.models.inherits(props.which, "apiKey") && (view()?.apiKeySet ?? false)}
        followed={props.models.inEffect(parentOf(props.which)).baseUrl ?? ""}
        compact={props.compact}
      />
      <If when={props.models.inEffect(props.which).webSearch !== undefined}>
        <SearchSwitch which={props.which} models={props.models} settings={props.settings} typed={() => draft.typed()} refuse={(f, m) => draft.refuse(f, m)} compact={props.compact} />
      </If>
      <Actions>
        <If when={props.models.ownEndpoint(props.which)}>
          <Button
            variant="quiet"
            size="sm"
            label={s.sameEndpoint}
            onPress={() =>
              void props.models.save(props.which, { baseUrl: null, apiKey: null }).then((saved) => {
                if (saved) props.models.forgetList(props.which);
              })
            }
            testID={`model-${props.which}-endpoint-reset`}
          />
        </If>
        <Button
          variant="secondary"
          size="sm"
          label={s.testConnection}
          leading={pendingMark(testing())}
          disabled={testing()}
          onPress={async () => {
            testing.set(true);
            await testConnection(props.which, props.models, props.settings, draft.typed(), (f, m) => draft.refuse(f, m));
            testing.set(false);
          }}
          testID={`model-${props.which}-test`}
        />
        <Button
          variant="primary"
          size="sm"
          label={s.save}
          leading={pendingMark(saving())}
          disabled={!draft.dirty() || saving()}
          onPress={() => void save()}
          testID={`model-${props.which}-endpoint-save`}
        />
      </Actions>
      {/* The tests take what is typed, the saved values where nothing is: they save nothing. */}
      <FieldDescription class="text-right" testID={`model-${props.which}-test-hint`}>
        {s.testUnsaved}
      </FieldDescription>
    </View>
  );
}

/** 高级: the context window and output limit, filled from the endpoint when a model is chosen; saved with 保存. */
function Limits(props: { which: ModelSlot; models: ModelsState; compact?: boolean }) {
  const values = { contextWindow: signal(""), maxTokens: signal("") };
  const dirty = signal(false);
  const errors = signal<{ contextWindow?: string; maxTokens?: string }>({});
  effect(() => {
    const model = props.models.inEffect(props.which);
    untracked(() => {
      if (dirty()) return;
      values.contextWindow.set(String(model.contextWindow));
      values.maxTokens.set(String(model.maxTokens));
    });
  });
  const following = () => props.models.inherits(props.which, "contextWindow") && props.models.inherits(props.which, "maxTokens");
  const save = async () => {
    const patch: ModelPatch = {};
    const local: { contextWindow?: string; maxTokens?: string } = {};
    const model = props.models.inEffect(props.which);
    for (const field of ["contextWindow", "maxTokens"] as const) {
      const typed = values[field]().trim();
      if (typed === String(model[field])) continue;
      if (!/^\d+$/.test(typed)) local[field] = field === "contextWindow" ? s.errContextWindow : s.errMaxTokens;
      else patch[field] = Number(typed);
    }
    if (Object.keys(local).length > 0) {
      errors.set(local);
      return;
    }
    if (Object.keys(patch).length === 0) return;
    const saved = await props.models.save(props.which, props.models.withName(props.which, patch), (field, message) => {
      const last = field.split(".").pop();
      if (last !== "contextWindow" && last !== "maxTokens") return false;
      errors.set({ [last]: message });
      return true;
    });
    if (saved) dirty.set(false);
  };
  const row = (field: "contextWindow" | "maxTokens"): JSX.Element => (
    <Row
      title={field === "contextWindow" ? s.contextWindow : s.maxTokens}
      description={
        props.models.inherits(props.which, field)
          ? `${field === "contextWindow" ? s.contextWindowHint : s.maxTokensHint} ${s.inheritedNote(sameAs(props.which))}`
          : field === "contextWindow"
            ? s.contextWindowHint
            : s.maxTokensHint
      }
      stacked={props.compact}
      error={errors()[field]}
      testID={`settings-row-${props.which}-${field}`}
    >
      <Input
        value={values[field]()}
        onChange={({ value }) => {
          values[field].set(value);
          dirty.set(true);
          if (errors()[field]) errors.set({});
        }}
        accessibilityLabel={s.fieldOf(purposeName(props.which), field === "contextWindow" ? s.contextWindow : s.maxTokens)}
        testID={`model-${props.which}-${field}`}
        invalid={!!errors()[field]}
        keyboardType="number-pad"
        style={fieldStyle(props.compact)}
      />
    </Row>
  );
  return (
    <View testID={`model-${props.which}-limits`}>
      {row("contextWindow")}
      {row("maxTokens")}
      <Actions>
        <If when={props.which !== "main" && props.models.slot(props.which) !== null && !following()}>
          <Button
            variant="quiet"
            size="sm"
            label={s.followAgain(sameAs(props.which))}
            onPress={() => void props.models.save(props.which, { contextWindow: null, maxTokens: null }).then(() => dirty.set(false))}
            testID={`model-${props.which}-limits-follow`}
          />
        </If>
        <Button variant="primary" size="sm" label={s.save} disabled={!dirty()} onPress={() => void save()} testID={`model-${props.which}-limits-save`} />
      </Actions>
    </View>
  );
}

/**
 * One purpose: its name and what runs on it, and two pickers, the model and the thinking effort,
 * which save at once. Under them, 手动填写 when chosen, and the one 高级 toggle.
 */
function Purpose(props: { which: ModelSlot; models: ModelsState; settings: DaemonSettings; knowsEfforts: boolean; storesEfforts: boolean; compact?: boolean }) {
  const m = props.models;
  const which = props.which;
  const name = purposeName(which);
  const manual = signal(false);
  const typedName = signal("");
  // 高级 holds another endpoint too (background tasks and checks), so it opens by itself while
  // the purpose has an endpoint or key of its own.
  const showAdvanced = signal(m.ownEndpoint(which));
  effect(() => {
    if (m.ownEndpoint(which)) untracked(() => showAdvanced.set(true));
  });
  const askFollow = signal(false);
  /** The conversation's model chosen from the list of an endpoint typed under 接口, waiting to be saved with it. */
  const pending = (): ModelPatch | null => (which === "main" ? m.draftChoice() : null);
  /** The list of the endpoint typed under 接口 and not saved: only the conversation's picker offers it. */
  const draftList = () => (which === "main" ? m.draftList() : null);
  const model = () => m.inEffect(which);
  const follows = () => which !== "main" && m.slot(which) === null;
  const list = () => draftList() ?? m.lists()[m.endpointOf(which)];
  /** The model shown: the one waiting to be saved, else the one saved. */
  const shownId = () => pending()?.id ?? model().id;
  /** The efforts of the model shown: the waiting one's (as the endpoint listed them), else the saved one's. */
  const shownEfforts = (): readonly string[] | null | undefined => {
    const waiting = pending();
    if (!waiting) return model().efforts;
    return (draftList() ?? []).find((entry) => entry.id === waiting.id)?.efforts ?? null;
  };
  const none = () => shownEfforts()?.length === 0;

  const modelItems = () => {
    const listed = list() ?? [];
    const id = shownId();
    // Following and typing a name come first: a long list would hide them at its end.
    return [
      ...(which !== "main" ? [{ value: FOLLOW, title: sameAs(which) }] : []),
      { value: MANUAL, title: s.manualModel },
      ...(id && !follows() && !listed.some((entry) => entry.id === id) ? [{ value: id, title: id }] : []),
      ...listed.map((entry) => ({ value: entry.id, title: entry.id })),
    ];
  };

  /** A model chosen from the list or typed: its name, what the endpoint said of its efforts and limits, and an effort it lacks dropped. */
  const choose = async (id: string) => {
    const listed = (list() ?? []).find((entry) => entry.id === id);
    const patch: ModelPatch = { id };
    if (props.storesEfforts) patch.efforts = listed?.efforts ? [...listed.efforts] : null;
    if (listed?.contextWindow !== undefined) patch.contextWindow = listed.contextWindow;
    if (listed?.maxTokens !== undefined) patch.maxTokens = listed.maxTokens;
    const effort = model().effort;
    const ownEffort = which === "main" || !m.inherits(which, "effort");
    if (props.knowsEfforts && ownEffort && effort && !(listed?.efforts ?? m.fallback() ?? []).includes(effort)) patch.effort = null;
    // From the list of an endpoint that is typed and not saved: saved with its address and key,
    // never against the saved endpoint.
    if (draftList() !== null) {
      m.draftChoice.set(patch);
      manual.set(false);
      return;
    }
    if (await m.save(which, patch)) manual.set(false);
  };

  /** Back to following: the whole slot, after asking when it holds settings of its own. */
  const follow = () => {
    const own = m.slot(which);
    if (!own) return;
    const known = own.inherited !== undefined;
    const ownFields = FOLLOWED_FIELDS.filter((field) => {
      if (field === "effort" && own.efforts?.length === 0) return false;
      if (field === "webSearch" && own.webSearch === undefined) return false;
      if (field === "effort" && own.effort === undefined) return false;
      return !own.inherited?.includes(field);
    });
    if (known && ownFields.length === 0) void m.save(which, null);
    else askFollow.set(true);
  };

  const effortItems = () => [
    which === "main" ? { value: DEFAULT_EFFORT, title: s.effortDefault } : { value: FOLLOW, title: sameAs(which) },
    ...(pending() ? (shownEfforts() ?? m.fallback() ?? []) : m.choices(which)).map((effort) => ({ value: effort, title: effort })),
  ];
  const effortValue = (): string | null => {
    if (none()) return null;
    const waiting = pending();
    if (waiting && waiting.effort !== undefined) return waiting.effort ?? DEFAULT_EFFORT;
    if (which === "main") return model().effort ?? DEFAULT_EFFORT;
    return m.inherits(which, "effort") ? null : (model().effort ?? null);
  };
  const effortPlaceholder = () => (none() ? s.noEffortLevels : s.inheritedValue(model().effort ?? s.effortDefault, sameAs(which)));
  const chooseEffort = (value: string | null) => {
    if (!value || value === effortValue()) return;
    const effort = value === DEFAULT_EFFORT || value === FOLLOW ? null : value;
    // The model waiting to be saved with the endpoint takes its effort with it.
    const waiting = pending();
    if (waiting) m.draftChoice.set({ ...waiting, effort });
    else void m.save(which, m.withName(which, { effort }));
  };

  return (
    <View testID={`purpose-${which}`}>
      <Row title={name} description={purposeHint(which)} stacked={props.compact} error={m.errors()[which]} testID={`settings-row-${which}-purpose`}>
        <View class="items-end gap-2" style={props.compact ? {} : { maxWidth: 480 }}>
          <View class={`flex-row flex-wrap items-center gap-2 ${props.compact ? "self-start" : "justify-end"}`}>
            {/* The rows are given as `items`, so a list arriving while it is open shows in it. */}
                <Select
                  value={follows() ? null : (shownId() ?? null)}
                  placeholder={follows() ? s.inheritedValue(model().id ?? s.noModelYet, sameAs(which)) : s.chooseModel}
                  onOpen={() => {
                    const root = m.endpointOf(which);
                    if (!list() && !m.listing()[root] && !m.listGone()) void m.fetchList(which);
                  }}
                  onValueChange={(value) => {
                    if (!value) return;
                    if (value === FOLLOW) follow();
                    else if (value === MANUAL) {
                      typedName.set(follows() ? "" : (shownId() ?? ""));
                      manual.set(true);
                    } else if (value !== shownId() || follows()) void choose(value);
                  }}
                >
                  <SelectTrigger
                    variant="outline"
                    icon={glyphs.model}
                    class="rounded-full"
                    accessibilityLabel={s.modelPick(name)}
                    testID={`model-${which}-pick`}
                    style={{ maxWidth: 260 }}
                  />
                  <SelectContent
                    items={modelItems()}
                    searchable
                    searchPlaceholder={s.searchModels}
                    searchAccessibilityLabel={s.searchModels}
                    searchTestID={`model-${which}-pick-search`}
                    empty={<Text class="px-3 py-2 text-[12.5px] text-ink-3">{m.listing()[m.endpointOf(which)] ? s.listingModels : s.noModelsListed}</Text>}
                    minWidth={260}
                  />
                </Select>
            <If when={props.knowsEfforts}>
              {/* A new Select for each list of choices, for the same reason. */}
              <Each of={[effortItems().map((item) => `${item.value}=${item.title}`).join(" ")]} key={(k: string) => k}>
                {() => (
                  <Select value={effortValue()} placeholder={effortPlaceholder()} disabled={none()} onValueChange={chooseEffort}>
                    <SelectTrigger
                      variant="outline"
                      icon={glyphs.effort}
                      class="rounded-full"
                      accessibilityLabel={s.effortPick(name)}
                      testID={`model-${which}-effort`}
                      style={{ maxWidth: 200 }}
                    />
                    <SelectContent>
                      <Each of={effortItems()} key={(item: { value: string; title: string }) => item.value}>
                        {(item) => <SelectItem value={item().value}>{item().title}</SelectItem>}
                      </Each>
                    </SelectContent>
                  </Select>
                )}
              </Each>
            </If>
          </View>
          <If when={m.listing()[m.endpointOf(which)]}>
            <FieldDescription testID={`model-${which}-listing`}>{s.listingModels}</FieldDescription>
          </If>
          <If when={m.listErrors()[m.endpointOf(which)]}>
            {(text) => <FieldError testID={`model-${which}-list-error`} errors={[{ message: text() }]} />}
          </If>
          <If when={pending()}>
            <FieldDescription testID={`model-${which}-pending`}>{s.modelWaitsForEndpoint}</FieldDescription>
          </If>
          <View class={`flex-row flex-wrap gap-1 ${props.compact ? "self-start" : "justify-end"}`}>
            <Button
              variant="quiet"
              size="xs"
              label={s.advanced}
              expanded={showAdvanced()}
              trailing={<Icon glyph="chevronDown" size={13} rotate={showAdvanced() ? 180 : 0} />}
              onPress={() => showAdvanced.set(!showAdvanced())}
              testID={`model-${which}-advanced-toggle`}
            />
          </View>
        </View>
      </Row>
      <If when={manual()}>
        <Row title={s.manualModelLabel} description={s.manualModelHint} stacked={props.compact} testID={`settings-row-${which}-manual`}>
          <View class="gap-2" style={fieldStyle(props.compact)}>
            <Input
              value={typedName()}
              onChange={({ value }) => typedName.set(value)}
              accessibilityLabel={s.fieldOf(name, s.manualModelLabel)}
              testID={`model-${which}-manual-input`}
              autoCapitalize="none"
              autoCorrect={false}
              autoFocus
            />
            <View class="flex-row justify-end gap-2">
              <Button variant="secondary" size="sm" label={s.cancel} onPress={() => manual.set(false)} testID={`model-${which}-manual-cancel`} />
              <Button
                variant="primary"
                size="sm"
                label={s.save}
                disabled={!typedName().trim()}
                onPress={() => void choose(typedName().trim())}
                testID={`model-${which}-manual-save`}
              />
            </View>
          </View>
        </Row>
      </If>
      <If when={showAdvanced()}>
        <View class="border-l border-line pl-4" testID={`model-${which}-advanced`}>
          <If when={which !== "main"}>
            <Group title={s.otherEndpoint} />
            <OwnEndpoint which={which} models={m} settings={props.settings} compact={props.compact} />
            <Group title={s.limitsGroup} />
          </If>
          <Limits which={which} models={m} compact={props.compact} />
        </View>
      </If>
      <AlertDialog
        open={askFollow()}
        onOpenChange={(open) => askFollow.set(open)}
        onAction={({ action }) => {
          if (action === "follow") void m.save(which, null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogTitle>{s.followTitle(name, sameAs(which))}</AlertDialogTitle>
          <AlertDialogDescription>{s.followBody}</AlertDialogDescription>
          <AlertDialogCancel>{s.cancel}</AlertDialogCancel>
          <AlertDialogAction id="follow" role="destructive">
            {s.followConfirm}
          </AlertDialogAction>
        </AlertDialogContent>
      </AlertDialog>
    </View>
  );
}

/** 接口: the main endpoint and key, 获取模型, 测试连接, 保存, and the endpoint's own web search. */
function Endpoint(props: { models: ModelsState; settings: DaemonSettings; compact?: boolean }) {
  const m = props.models;
  const draft = m.mainDraft;
  const saving = signal(false);
  const testing = signal(false);
  const note = signal<string | null>(null);
  /** Why a list for what is typed here could not be fetched (the saved endpoint's failure is the pickers' to show). */
  const noteError = signal<string | null>(null);
  // What a list came to is about what was typed then: typing again clears it.
  effect(() => {
    draft.baseUrl();
    draft.apiKey();
    untracked(() => {
      note.set(null);
      noteError.set(null);
    });
  });
  effect(() => {
    const main = m.slot("main");
    untracked(() => {
      if (draft.dirty()) draft.follow(main?.baseUrl ?? "");
      else draft.load(main?.baseUrl ?? "");
    });
  });
  const refuse = (field: string, message: string) => draft.refuse(field, message);
  const save = async () => {
    // Only what the person changed: a key typed alone does not send back the address shown,
    // which another client may have changed since.
    const { baseUrl, apiKey } = draft.changes();
    const patch: ModelPatch = {};
    if (baseUrl !== undefined) patch.baseUrl = baseUrl || null;
    if (apiKey) patch.apiKey = apiKey;
    if (Object.keys(patch).length === 0) return;
    // The conversation's model chosen from this endpoint's list goes with it, in the same change.
    const choice = m.draftChoice();
    if (choice) Object.assign(patch, choice);
    saving.set(true);
    const result = await props.settings.save({ models: { main: patch } });
    saving.set(false);
    if (!result.ok) {
      const text = s.settingError(result.field, result.message);
      if (!refuse(result.field, text)) notify("model-main", { tone: "bad", text });
      return;
    }
    // Another address or another key is another endpoint: the list kept for the old one goes, and
    // the draft's list and choice are saved or no longer apply.
    m.forgetList("main");
    m.clearDraft();
    // The key was sent once and is not kept; the field is empty again.
    draft.load(result.view.models.main.baseUrl ?? "");
    notify("model-main", { tone: "quiet", text: s.saved });
  };
  /** An address other than the saved one, or a key, is typed: a list for them is the draft's. */
  const unsaved = () => draft.baseUrl().trim() !== (m.slot("main")?.baseUrl ?? "") || draft.apiKey().trim() !== "";
  const fetch = async () => {
    note.set(null);
    noteError.set(null);
    const forDraft = unsaved();
    const typed = draft.typed();
    const result = await m.fetchList("main", typed, forDraft);
    if (result.ok) note.set(forDraft ? s.modelsListedDraft(result.models.length) : s.modelsListed(result.models.length));
    else if ("unsupported" in result) return;
    else if ("field" in result) {
      const text = testRefusal(result.field, result.message, typed);
      if (!refuse(result.field, text) && forDraft) noteError.set(text);
    } else if (forDraft) noteError.set(s.listFailed(result.error));
  };
  return (
    <View testID="settings-endpoint">
      <Group title={s.endpointGroup} />
      <Text class="pb-1 text-[12.5px] leading-[18px] text-ink-3">{s.endpointGroupHint}</Text>
      <EndpointFields which="main" draft={draft} keySet={m.slot("main")?.apiKeySet ?? false} compact={props.compact} />
      <If when={m.slot("main")?.webSearch !== undefined}>
        <SearchSwitch which="main" models={m} settings={props.settings} typed={() => draft.typed()} refuse={refuse} compact={props.compact} />
      </If>
      <Actions>
        <If when={m.fallback() !== undefined && !m.listGone()}>
          <Button
            variant="secondary"
            size="sm"
            label={s.fetchModels}
            leading={pendingMark(m.listing().main ?? false)}
            disabled={m.listing().main ?? false}
            onPress={() => void fetch()}
            testID="model-main-fetch"
          />
        </If>
        <Button
          variant="secondary"
          size="sm"
          label={s.testConnection}
          leading={pendingMark(testing())}
          disabled={testing()}
          onPress={async () => {
            testing.set(true);
            await testConnection("main", m, props.settings, draft.typed(), refuse);
            testing.set(false);
          }}
          testID="model-main-test"
        />
        <Button
          variant="primary"
          size="sm"
          label={s.save}
          leading={pendingMark(saving())}
          disabled={!draft.dirty() || saving()}
          onPress={() => void save()}
          testID="model-main-save"
        />
      </Actions>
      {/* 获取模型, 测试连接 and 测试搜索 take what is typed, the saved values where nothing is: they save nothing. */}
      <FieldDescription class="text-right" testID="model-main-test-hint">
        {s.testUnsaved}
      </FieldDescription>
      <If when={note()}>
        <FieldDescription testID="model-main-list-note">{note() ?? ""}</FieldDescription>
      </If>
      <If when={noteError() ?? m.listErrors().main}>
        {(text) => <FieldError testID="model-main-list-note" errors={[{ message: text() }]} />}
      </If>
    </View>
  );
}

/** The model of history search: zg's local models only. */
function SearchModel(props: { settings: DaemonSettings; view: () => SettingsView; compact?: boolean }) {
  const error = signal<string | undefined>(undefined);
  const choices = () => {
    const search = props.view().search;
    // When zg could not be asked, the current model is the only choice.
    return search.available.length > 0 ? search.available : [search.model];
  };
  const choose = async (model: string | null) => {
    if (!model || model === props.view().search.model) return;
    error.set(undefined);
    const result = await props.settings.save({ search: { model } });
    if (!result.ok) error.set(s.settingError(result.field, result.message));
  };
  return (
    <View testID="settings-search">
      <Group title={s.searchGroup} />
      <Row title={s.searchModel} description={s.searchModelHint} stacked={props.compact} error={error()} testID="settings-row-search-model">
        <Select value={props.view().search.model} onValueChange={(value) => void choose(value)}>
          <SelectTrigger accessibilityLabel={s.searchModel} testID="search-model" style={fieldStyle(props.compact)} />
          <SelectContent>
            <Each of={choices()} key={(model: string) => model}>
              {(model) => <SelectItem value={model()}>{model()}</SelectItem>}
            </Each>
          </SelectContent>
        </Select>
      </Row>
    </View>
  );
}

function ModelsBody(props: { settings: DaemonSettings; view: () => SettingsView; compact?: boolean }) {
  const models = createModels(props.settings, props.view);
  const purposes = (): ModelSlot[] => (props.view().models.checker !== undefined ? ["main", "background", "checker"] : ["main", "background"]);
  return (
    <View>
      <Each of={purposes()} key={(which: ModelSlot) => which}>
        {(which) => (
          <Purpose
            which={which()}
            models={models}
            settings={props.settings}
            knowsEfforts={models.fallback() !== undefined}
            storesEfforts={props.view().models.fallbackEfforts !== undefined}
            compact={props.compact}
          />
        )}
      </Each>
      <Endpoint models={models} settings={props.settings} compact={props.compact} />
      <SearchModel settings={props.settings} view={props.view} compact={props.compact} />
    </View>
  );
}

export function ModelsSection(props: { settings: DaemonSettings; compact?: boolean }) {
  return <DaemonGate settings={props.settings}>{(view) => <ModelsBody settings={props.settings} view={view} compact={props.compact} />}</DaemonGate>;
}
