// 模型: the main and the background model (endpoint, model name, API key, context window,
// output limit), each with 测试连接 and 保存, and the model of history search. The key is
// typed masked, never shown and never kept: an empty field keeps the saved one. A refused
// value is shown under its own field, in the app's language.

import type { JSX } from "nsh";
import { View, effect, signal, untracked } from "nsh";
import { SettingsGroup, SettingsRow } from "../../components/SettingsRow";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger } from "../../components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "../../components/ui/tabs";
import type { DaemonSettings } from "../../data/daemonSettings";
import type { ModelView, SettingsPatch, SettingsView } from "../../data/types";
import { s } from "../../strings";
import { ActionRow, DaemonGate, type Outcome, fieldStyle } from "./common";
import { PerLanguage } from "./GeneralSection";
import { type ModelDraft, type ModelField, createModelDraft } from "./modelDraft";

type Which = "main" | "background";

const fieldTitle = (field: ModelField) =>
  ({ baseUrl: s.modelEndpoint, id: s.modelName, apiKey: s.apiKey, contextWindow: s.contextWindow, maxTokens: s.maxTokens })[field];
const fieldHint = (field: ModelField) =>
  ({ baseUrl: s.modelEndpointHint, id: s.modelNameHint, apiKey: s.apiKeyHint, contextWindow: s.contextWindowHint, maxTokens: s.maxTokensHint })[field];

/** The five rows of one model. */
function ModelFields(props: {
  which: Which;
  group: string;
  draft: ModelDraft;
  saved: ModelView | null;
  /** The background model: an empty endpoint or key is the main model's. */
  inherits?: boolean;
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
    <SettingsRow
      title={fieldTitle(field)}
      description={fieldHint(field)}
      stacked={props.compact}
      error={props.draft.errors()[field]}
      testID={`settings-row-${props.which}-${field}`}
    >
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
    </SettingsRow>
  );
  return (
    <View>
      {row("baseUrl")}
      {row("id")}
      {row("apiKey")}
      {row("contextWindow")}
      {row("maxTokens")}
    </View>
  );
}

/** One model's group: its fields, 测试连接 and 保存. */
function ModelGroup(props: { which: Which; settings: DaemonSettings; view: () => SettingsView; compact?: boolean }) {
  const draft = createModelDraft();
  const background = () => props.which === "background";
  const saved = (): ModelView | null => (background() ? props.view().models.background : props.view().models.main);
  /** The background model runs on the main model unless it has its own. */
  const own = signal(!background() || props.view().models.background !== null);
  const saving = signal(false);
  const testing = signal(false);
  const outcome = signal<Outcome>(null);
  const group = () => (background() ? s.modelBackground : s.modelMain);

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
    if (!draft.refuse(field, s.settingError(field, message))) outcome.set({ tone: "bad", text: s.settingError(field, message) });
  };

  const save = async () => {
    outcome.set(null);
    draft.clearErrors();
    let change: SettingsPatch | null;
    if (background() && !own()) {
      change = props.view().models.background === null ? null : { models: { background: null } };
    } else {
      const built = draft.patch(saved());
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
    outcome.set({ tone: "quiet", text: s.saved });
  };

  const test = async () => {
    outcome.set(null);
    draft.clearErrors();
    testing.set(true);
    const result = await props.settings.testModel({ which: props.which, ...draft.testFields() });
    testing.set(false);
    if (result.ok) {
      outcome.set({ tone: "ok", text: s.testOk(result.ms) });
      return;
    }
    if ("field" in result) {
      refused(result.field, result.message);
      return;
    }
    outcome.set({ tone: "bad", text: s.testFailed(result.error) });
  };

  return (
    <View testID={`settings-model-${props.which}`}>
      <SettingsGroup title={group()} />
      <If when={background()}>
        <SettingsRow title={s.backgroundRunsOn} description={s.modelBackgroundHint} stacked={props.compact} testID="settings-row-background-mode">
          <PerLanguage
            render={() => (
              <Tabs
                value={own() ? "own" : "same"}
                onValueChange={(value) => {
                  own.set(value === "own");
                  draft.dirty.set(true);
                  outcome.set(null);
                }}
              >
                <TabsList accessibilityLabel={s.modelBackground}>
                  <TabsTrigger value="same">{s.backgroundSame}</TabsTrigger>
                  <TabsTrigger value="own">{s.backgroundOwn}</TabsTrigger>
                </TabsList>
              </Tabs>
            )}
          />
        </SettingsRow>
      </If>
      <If when={own()}>
        <ModelFields which={props.which} group={group()} draft={draft} saved={saved()} inherits={background()} compact={props.compact} />
      </If>
      <ActionRow outcome={outcome()} testID={`model-${props.which}-outcome`}>
        <If when={own()}>
          <Button variant="outline" pending={testing()} onPress={() => void test()} testID={`model-${props.which}-test`}>
            {s.testConnection}
          </Button>
        </If>
        <Button disabled={!draft.dirty()} pending={saving()} onPress={() => void save()} testID={`model-${props.which}-save`}>
          {s.save}
        </Button>
      </ActionRow>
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
      <SettingsGroup title={s.searchGroup} />
      <SettingsRow title={s.searchModel} description={s.searchModelHint} stacked={props.compact} error={error()} testID="settings-row-search-model">
        <Select value={props.view().search.model} onValueChange={(value) => void choose(value)}>
          <SelectTrigger accessibilityLabel={s.searchModel} testID="search-model" style={fieldStyle(props.compact)} />
          <SelectContent>
            <Each of={choices()} key={(model: string) => model}>
              {(model) => <SelectItem value={model()}>{model()}</SelectItem>}
            </Each>
          </SelectContent>
        </Select>
      </SettingsRow>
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
