// 模型: the main and the background model (endpoint, API key, model name, thinking effort,
// context window, output limit), each with 测试连接 and 保存, and the model of history search.
// The key is typed masked, never shown and never kept: an empty field keeps the saved one. A
// refused value is shown under its own field, in the app's language. 获取模型 lists the
// endpoint's models with what is typed, and the name becomes a choice from that list; 手动填写
// goes back to typing it. Choosing a listed model takes its efforts and limits from the
// endpoint. A daemon too old to list models or know efforts shows neither.
// 使用接口自带的联网搜索 is a switch saved with the model's other fields, with what it means and
// the fallback under it; 测试搜索 asks the endpoint's own search one question with what is typed
// and says what came of it under the button (the answer's first line as literal text). On the
// background model the switch shows the choice in effect, which is the main model's unless it
// has its own, and 改为跟主模型 makes it follow the main model again. A daemon without endpoint
// search (no `webSearch`) shows neither.

import type { JSX } from "nsh";
import { Text, View, effect, signal, untracked } from "nsh";
import { Button } from "../../components/Button";
import { FieldDescription, FieldError } from "../../components/ui/field";
import { Input } from "../../components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger } from "../../components/ui/select";
import { Switch } from "../../components/ui/switch";
import { Tabs, TabsList, TabsTrigger } from "../../components/ui/tabs";
import type { DaemonSettings, SearchTestOutcome } from "../../data/daemonSettings";
import type { ListedModel, ModelView, SettingsPatch, SettingsView, WebSearchMode } from "../../data/types";
import { s } from "../../strings";
import { Actions, DaemonGate, Group, notify, pendingMark, Row, fieldStyle } from "./common";
import { PerLanguage } from "./GeneralSection";
import { type ModelDraft, type ModelField, createModelDraft } from "./modelDraft";

type Which = "main" | "background";

const fieldTitle = (field: ModelField) =>
  ({ baseUrl: s.modelEndpoint, id: s.modelName, apiKey: s.apiKey, contextWindow: s.contextWindow, maxTokens: s.maxTokens })[field];
const fieldHint = (field: ModelField) =>
  ({ baseUrl: s.modelEndpointHint, id: s.modelNameHint, apiKey: s.apiKeyHint, contextWindow: s.contextWindowHint, maxTokens: s.maxTokensHint })[field];

/** Stands for "no effort" in the effort choice. An effort is one word, so none is called this. */
const DEFAULT_EFFORT = "(default)";

/** The model name: typed, or chosen from the endpoint's models once 获取模型 listed them. */
function ModelNameRow(props: {
  which: Which;
  group: string;
  draft: ModelDraft;
  settings: DaemonSettings;
  /** The daemon can list models. */
  canList: boolean;
  compact?: boolean;
}) {
  const listed = signal<ListedModel[] | null>(null);
  const manual = signal(false);
  const listing = signal(false);
  const note = signal<{ bad: boolean; text: string } | null>(null);
  /** The daemon answered 404: it cannot list models after all. */
  const unsupported = signal(false);
  const choosing = () => listed() !== null && !manual();
  const id = () => props.draft.values.id().trim();

  const fetchModels = async () => {
    note.set(null);
    listing.set(true);
    const result = await props.settings.listModels({ which: props.which, ...props.draft.listFields() });
    listing.set(false);
    if (result.ok) {
      listed.set(result.models);
      manual.set(false);
      note.set({ bad: false, text: s.modelsListed(result.models.length) });
      return;
    }
    listed.set(null);
    if ("unsupported" in result) {
      unsupported.set(true);
      return;
    }
    if ("field" in result) {
      const text = s.settingError(result.field, result.message);
      if (!props.draft.refuse(result.field, text)) note.set({ bad: true, text });
      return;
    }
    note.set({ bad: true, text: s.listFailed(result.error) });
  };

  const title = s.modelName;
  return (
    <Row title={title} description={s.modelNameHint} stacked={props.compact} error={props.draft.errors().id} testID={`settings-row-${props.which}-id`}>
      <View class="gap-2" style={fieldStyle(props.compact)}>
        <If
          when={choosing()}
          else={
            <Input
              value={props.draft.values.id()}
              onChange={({ value }) => props.draft.set("id", value)}
              accessibilityLabel={s.fieldOf(props.group, title)}
              testID={`model-${props.which}-id`}
              invalid={!!props.draft.errors().id}
              autoCapitalize="none"
              autoCorrect={false}
            />
          }
        >
          <Select
            value={(listed() ?? []).some((model) => model.id === id()) ? id() : null}
            placeholder={s.chooseModel}
            onValueChange={(value) => {
              const model = (listed() ?? []).find((entry) => entry.id === value);
              if (model) props.draft.choose(model);
            }}
          >
            <SelectTrigger accessibilityLabel={s.fieldOf(props.group, title)} testID={`model-${props.which}-id-choice`} invalid={!!props.draft.errors().id} />
            <SelectContent
              items={(listed() ?? []).map((model) => ({ value: model.id, title: model.id }))}
              searchable
              searchPlaceholder={s.searchModels}
              searchAccessibilityLabel={s.searchModels}
              searchTestID={`model-${props.which}-id-search`}
            />
          </Select>
        </If>
        <If when={props.canList && !unsupported()}>
          <View class="flex-row flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="secondary"
              label={s.fetchModels}
              leading={pendingMark(listing())}
              disabled={listing()}
              onPress={() => void fetchModels()}
              testID={`model-${props.which}-fetch`}
            />
            <If when={listed() !== null}>
              <Button
                size="sm"
                variant="secondary"
                label={manual() ? s.pickModelFromList : s.typeModelByHand}
                onPress={() => manual.set(!manual())}
                testID={`model-${props.which}-manual`}
              />
            </If>
          </View>
          <If when={note()}>
            <If when={note()?.bad} else={<FieldDescription testID={`model-${props.which}-list-note`}>{note()?.text ?? ""}</FieldDescription>}>
              <FieldError testID={`model-${props.which}-list-note`} errors={[{ message: note()?.text ?? "" }]} />
            </If>
          </If>
        </If>
      </View>
    </Row>
  );
}

/**
 * The thinking effort: 默认 (none asked for) and the model's own efforts in the endpoint's order,
 * or the fallback list when they are not known. The efforts are shown as the endpoint names
 * them, in every language. A model without thinking levels has the choice disabled.
 */
function EffortRow(props: { which: Which; group: string; draft: ModelDraft; compact?: boolean }) {
  const none = () => props.draft.efforts()?.length === 0;
  return (
    <Row
      title={s.effort}
      description={props.which === "background" ? s.effortHintBackground : s.effortHint}
      stacked={props.compact}
      error={props.draft.errors().effort}
      testID={`settings-row-${props.which}-effort`}
    >
      <View class="gap-2" style={fieldStyle(props.compact)}>
        {/* A new Select for each list of choices: the select keeps its items in the order they were
            first registered, so items carried over from the previous model's list would keep their place. */}
        <Each of={[props.draft.choices().join(" ")]} key={(list: string) => list}>
          {() => (
            <Select
              value={props.draft.effort() || DEFAULT_EFFORT}
              disabled={none()}
              onValueChange={(value) => props.draft.setEffort(!value || value === DEFAULT_EFFORT ? "" : value)}
            >
              <SelectTrigger accessibilityLabel={s.fieldOf(props.group, s.effort)} testID={`model-${props.which}-effort`} />
              {/* Items as children, so the trigger shows the chosen item's title, not its value. */}
              <SelectContent>
                <SelectItem value={DEFAULT_EFFORT}>{s.effortDefault}</SelectItem>
                <Each of={[...props.draft.choices()]} key={(effort: string) => effort}>
                  {(effort) => <SelectItem value={effort()}>{effort()}</SelectItem>}
                </Each>
              </SelectContent>
            </Select>
          )}
        </Each>
        <If when={none()}>
          <FieldDescription testID={`model-${props.which}-no-efforts`}>{s.noThinkingLevels}</FieldDescription>
        </If>
      </View>
    </Row>
  );
}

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
 * 使用接口自带的联网搜索: a switch, what it means and the fallback, and 测试搜索 with the form's
 * unsaved endpoint, key and name. The test can take half a minute; only its own button waits.
 */
function WebSearchRow(props: {
  which: Which;
  group: string;
  draft: ModelDraft;
  saved: ModelView | null;
  /** The main model's saved choice, which the background model follows unless it has its own. */
  mainChoice: WebSearchMode;
  settings: DaemonSettings;
  compact?: boolean;
}) {
  const testing = signal(false);
  const outcome = signal<ReturnType<typeof searchOutcome>>(null);
  const background = () => props.which === "background";
  const on = () => (props.draft.webSearch() ?? props.mainChoice) === "endpoint";
  const description = () =>
    [s.webSearchHint, s.webSearchFallback, ...(background() ? [s.webSearchFollows(props.mainChoice === "endpoint" ? s.webSearchOn : s.webSearchOff)] : [])].join("\n");
  const test = async () => {
    outcome.set(null);
    props.draft.clearErrors();
    testing.set(true);
    const result = await props.settings.searchTest({ which: props.which, ...props.draft.testFields(props.saved) });
    testing.set(false);
    // A value the daemon refused is shown under its own field, as for a save or a connection test.
    if (!result.ok && "field" in result && props.draft.refuse(result.field, s.settingError(result.field, result.message))) return;
    outcome.set(searchOutcome(result));
  };
  return (
    <Row
      title={s.webSearch}
      description={description()}
      stacked={props.compact}
      error={props.draft.errors().webSearch}
      testID={`settings-row-${props.which}-webSearch`}
    >
      <View class="gap-2" style={fieldStyle(props.compact)}>
        <View class="flex-row flex-wrap items-center gap-2">
          <Switch
            checked={on()}
            onCheckedChange={(next) => props.draft.setWebSearch(next ? "endpoint" : "off")}
            accessibilityLabel={s.fieldOf(props.group, s.webSearch)}
            testID={`model-${props.which}-webSearch`}
          />
          <If when={background() && props.draft.webSearch() !== null}>
            <Button size="sm" variant="quiet" label={s.webSearchFollowMain} onPress={() => props.draft.setWebSearch(null)} testID="model-background-webSearch-follow" />
          </If>
        </View>
        <If when={background() && props.draft.webSearch() === null && props.draft.dirty()}>
          <FieldDescription testID="model-background-webSearch-will-follow">{s.webSearchWillFollow}</FieldDescription>
        </If>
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

/** The rows of one model. */
function ModelFields(props: {
  which: Which;
  group: string;
  draft: ModelDraft;
  saved: ModelView | null;
  settings: DaemonSettings;
  /** The daemon knows efforts and lists models. */
  knowsEfforts: boolean;
  /** The background model: an empty endpoint or key is the main model's. */
  inherits?: boolean;
  /** The daemon has the endpoint's own web search: the main model's saved choice; undefined when it has not. */
  mainWebSearch?: WebSearchMode;
  compact?: boolean;
}) {
  const placeholder = (field: ModelField): string => {
    if (field === "apiKey") {
      if (props.saved?.apiKeySet) return s.tokenKeep;
      return props.inherits ? s.inheritPlaceholder : s.apiKeyPlaceholder;
    }
    if (field === "baseUrl") return props.inherits ? s.inheritPlaceholder : "https://api.example.com/v1";
    return "";
  };
  const row = (field: ModelField): JSX.Element => (
    <Row
      title={fieldTitle(field)}
      description={fieldHint(field)}
      stacked={props.compact}
      error={props.draft.errors()[field]}
      testID={`settings-row-${props.which}-${field}`}
    >
      <View class="gap-1.5">
        <Input
          value={props.draft.values[field]()}
          onChange={({ value }) => props.draft.set(field, value)}
          placeholder={placeholder(field)}
          accessibilityLabel={s.fieldOf(props.group, fieldTitle(field))}
          testID={`model-${props.which}-${field}`}
          invalid={!!props.draft.errors()[field]}
          autoCapitalize="none"
          autoCorrect={false}
          {...(field === "apiKey" ? { masked: true, autoComplete: "off" as const } : {})}
          {...(field === "baseUrl" ? { keyboardType: "url" as const } : {})}
          {...(field === "contextWindow" || field === "maxTokens" ? { keyboardType: "number-pad" as const } : {})}
          style={fieldStyle(props.compact)}
        />
        <If when={(field === "contextWindow" || field === "maxTokens") && props.draft.fromEndpoint()[field]}>
          <FieldDescription testID={`model-${props.which}-${field}-filled`}>{s.filledFromEndpoint}</FieldDescription>
        </If>
      </View>
    </Row>
  );
  return (
    <View>
      {row("baseUrl")}
      {row("apiKey")}
      <ModelNameRow which={props.which} group={props.group} draft={props.draft} settings={props.settings} canList={props.knowsEfforts} compact={props.compact} />
      <If when={props.knowsEfforts}>
        <EffortRow which={props.which} group={props.group} draft={props.draft} compact={props.compact} />
      </If>
      {row("contextWindow")}
      {row("maxTokens")}
      <If when={props.mainWebSearch}>
        {(main) => (
          <WebSearchRow which={props.which} group={props.group} draft={props.draft} saved={props.saved} mainChoice={main()} settings={props.settings} compact={props.compact} />
        )}
      </If>
    </View>
  );
}

/** One model's group: its fields, 测试连接 and 保存. */
function ModelGroup(props: { which: Which; settings: DaemonSettings; view: () => SettingsView; compact?: boolean }) {
  /** The efforts offered for a model the endpoint said nothing about (a daemon in between named them `efforts`). */
  const fallback = () => props.view().models.fallbackEfforts ?? props.view().models.efforts;
  const draft = createModelDraft(() => fallback() ?? []);
  const background = () => props.which === "background";
  const saved = (): ModelView | null => (background() ? props.view().models.background : props.view().models.main);
  /** The background model runs on the main model unless it has its own. */
  const own = signal(!background() || props.view().models.background !== null);
  const saving = signal(false);
  const testing = signal(false);
  const group = () => (background() ? s.modelBackground : s.modelMain);
  const knowsEfforts = () => fallback() !== undefined;
  /** The daemon stores what the endpoint said about each model. */
  const storesEfforts = () => props.view().models.fallbackEfforts !== undefined;
  /** The daemon has the endpoint's own web search (the main model's view carries the field). */
  const knowsWebSearch = () => props.view().models.main.webSearch !== undefined;

  // Filled from the daemon, and again whenever it changes (here or elsewhere), unless typed in.
  effect(() => {
    const view = props.view();
    untracked(() => {
      if (draft.dirty()) return;
      draft.load(background() ? view.models.background : view.models.main, view.models.main);
      if (background()) own.set(view.models.background !== null);
    });
  });

  const refused = (field: string, message: string) => {
    if (background() && field === "models.background.id" && !draft.values.id().trim()) {
      draft.errors.set({ id: s.errModelIdMissing });
      return;
    }
    if (!draft.refuse(field, s.settingError(field, message))) notify(`model-${props.which}`, { tone: "bad", text: s.settingError(field, message) });
  };

  const save = async () => {
    draft.clearErrors();
    let change: SettingsPatch | null;
    if (background() && !own()) {
      change = props.view().models.background === null ? null : { models: { background: null } };
    } else {
      const built = draft.patch(saved(), knowsEfforts(), storesEfforts(), knowsWebSearch());
      if (!built.ok) return;
      change = Object.keys(built.patch).length > 0 || (background() && saved() === null)
        ? { models: background() ? { background: built.patch } : { main: built.patch } }
        : null;
    }
    if (change) {
      saving.set(true);
      const result = await props.settings.save(change);
      saving.set(false);
      if (!result.ok) {
        refused(result.field, result.message);
        return;
      }
    }
    // The key was sent once and is not kept; the fields show what the daemon now has.
    draft.load(background() ? props.view().models.background : props.view().models.main, props.view().models.main);
    notify(`model-${props.which}`, { tone: "quiet", text: s.saved });
  };

  const test = async () => {
    draft.clearErrors();
    testing.set(true);
    const result = await props.settings.testModel({ which: props.which, ...draft.testFields(saved(), knowsEfforts()) });
    testing.set(false);
    if (result.ok) {
      notify(`model-${props.which}`, { tone: "ok", text: s.testOk(result.ms) });
      return;
    }
    if ("field" in result) {
      refused(result.field, result.message);
      return;
    }
    notify(`model-${props.which}`, { tone: "bad", text: s.testFailed(result.error) });
  };

  return (
    <View testID={`settings-model-${props.which}`}>
      <Group title={group()} />
      <If when={background()}>
        <Row title={s.backgroundRunsOn} description={s.modelBackgroundHint} stacked={props.compact} testID="settings-row-background-mode">
          <PerLanguage
            render={() => (
              <Tabs
                value={own() ? "own" : "same"}
                onValueChange={(value) => {
                  own.set(value === "own");
                  draft.dirty.set(true);
                }}
              >
                <TabsList accessibilityLabel={s.modelBackground}>
                  <TabsTrigger value="same">{s.backgroundSame}</TabsTrigger>
                  <TabsTrigger value="own">{s.backgroundOwn}</TabsTrigger>
                </TabsList>
              </Tabs>
            )}
          />
        </Row>
      </If>
      <If when={own()}>
        <ModelFields
          which={props.which}
          group={group()}
          draft={draft}
          saved={saved()}
          settings={props.settings}
          knowsEfforts={knowsEfforts()}
          inherits={background()}
          {...(props.view().models.main.webSearch ? { mainWebSearch: props.view().models.main.webSearch } : {})}
          compact={props.compact}
        />
      </If>
      <Actions>
        <If when={own()}>
          <Button
            variant="secondary"
            size="sm"
            label={s.testConnection}
            leading={pendingMark(testing())}
            disabled={testing()}
            onPress={() => void test()}
            testID={`model-${props.which}-test`}
          />
        </If>
        <Button
          variant="primary"
          size="sm"
          label={s.save}
          leading={pendingMark(saving())}
          disabled={!draft.dirty() || saving()}
          onPress={() => void save()}
          testID={`model-${props.which}-save`}
        />
      </Actions>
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

export function ModelsSection(props: { settings: DaemonSettings; compact?: boolean }) {
  return (
    <DaemonGate settings={props.settings}>
      {(view) => (
        <View>
          <ModelGroup which="main" settings={props.settings} view={view} compact={props.compact} />
          <ModelGroup which="background" settings={props.settings} view={view} compact={props.compact} />
          <SearchModel settings={props.settings} view={view} compact={props.compact} />
        </View>
      )}
    </DaemonGate>
  );
}
