// 语音: speech to text, as the 模型 section has its models. The service (Qwen's hosted model or
// an OpenAI-compatible transcription server), its address, API key, model and language, with
// 测试 (the daemon sends a short tone made in code with what is typed; nothing is saved) and
// 保存. The key is typed masked, never shown and never kept: an empty field keeps the saved
// one. An emptied address or model clears it; an empty language lets the model tell. A refused
// value is shown under its own field. One muted line says where recordings go. A daemon from
// before speech to text gets one plain line instead.
//
// Composed from the libraries (app/README.md): the rows are the settings Row (shadcn-nsh's
// Field), the service a shadcn-nsh Tabs, the fields shadcn-nsh Inputs, the buttons Beautiful UI's.

import { View, effect, signal, untracked } from "nsh";
import { Button } from "../../components/Button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../../components/ui/empty";
import { FieldDescription } from "../../components/ui/field";
import { Input } from "../../components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "../../components/ui/tabs";
import type { DaemonSettings } from "../../data/daemonSettings";
import type { SettingsView, VoicePatch, VoiceStyle, VoiceView } from "../../data/types";
import { s } from "../../strings";
import { voiceFailureText } from "../voice";
import { Actions, DaemonGate, Group, notify, pendingMark, Row, fieldStyle, testRefusal } from "./common";
import { PerLanguage } from "./GeneralSection";

type Field = "baseUrl" | "apiKey" | "id" | "language";

function VoiceForm(props: { settings: DaemonSettings; voice: () => VoiceView; compact?: boolean }) {
  const style = signal<VoiceStyle>("qwen");
  const values = { baseUrl: signal(""), apiKey: signal(""), id: signal(""), language: signal("") };
  const dirty = signal(false);
  const errors = signal<Partial<Record<Field | "style", string>>>({});
  const saving = signal(false);
  const testing = signal(false);

  const load = (view: VoiceView) => {
    style.set(view.style);
    values.baseUrl.set(view.baseUrl ?? "");
    values.apiKey.set("");
    values.id.set(view.id ?? "");
    values.language.set(view.language ?? "");
    dirty.set(false);
  };
  // Filled from the daemon, and again whenever it changes (here or elsewhere), unless typed in.
  effect(() => {
    const view = props.voice();
    untracked(() => {
      if (!dirty()) load(view);
    });
  });
  const set = (field: Field, value: string) => {
    values[field].set(value);
    dirty.set(true);
    if (errors()[field]) errors.set({ ...errors(), [field]: undefined });
  };

  /** What changed against what the daemon has. An emptied address, model or language clears it. */
  const patch = (): VoicePatch => {
    const saved = props.voice();
    const out: VoicePatch = {};
    if (style() !== saved.style) out.style = style();
    for (const field of ["baseUrl", "id", "language"] as const) {
      const typed = values[field]().trim();
      const before = saved[field] ?? "";
      if (typed !== before) out[field] = typed === "" ? null : field === "baseUrl" ? typed.replace(/\/+$/, "") : typed;
    }
    const key = values.apiKey().trim();
    if (key) out.apiKey = key;
    return out;
  };

  /** A refusal by field goes under its field; any other is a toast. `sent`: what a test sent. */
  const refused = (field: string, message: string, sent?: VoicePatch) => {
    const name = field.split(".").pop() as Field | "style";
    const text = sent ? testRefusal(field, message, sent) : s.settingError(field, message);
    if (["baseUrl", "apiKey", "id", "language", "style"].includes(name)) errors.set({ ...errors(), [name]: text });
    else notify("voice-settings", { tone: "bad", text });
  };

  const save = async () => {
    errors.set({});
    const change = patch();
    if (Object.keys(change).length > 0) {
      saving.set(true);
      const result = await props.settings.save({ voice: change });
      saving.set(false);
      if (!result.ok) {
        refused(result.field, result.message);
        return;
      }
      if (result.view.voice) load(result.view.voice);
    } else load(props.voice());
    notify("voice-settings", { tone: "quiet", text: s.saved });
  };

  const test = async () => {
    errors.set({});
    testing.set(true);
    const sent = patch();
    const result = await props.settings.testVoice(sent);
    testing.set(false);
    if (result.ok) {
      notify("voice-settings", { tone: "ok", text: s.testOk(result.ms) });
      return;
    }
    if ("field" in result) {
      refused(result.field, result.message, sent);
      return;
    }
    notify("voice-settings", { tone: "bad", text: voiceFailureText({ kind: "refused", reason: result.error, ...(result.code ? { code: result.code } : {}) }) });
  };

  const qwen = () => style() === "qwen";
  const input = (field: Field, title: string, extra: { placeholder?: string; masked?: boolean; url?: boolean } = {}) => (
    <Input
      value={values[field]()}
      onChange={({ value }) => set(field, value)}
      placeholder={extra.placeholder ?? ""}
      accessibilityLabel={s.fieldOf(s.sectionVoice, title)}
      testID={`voice-${field}`}
      invalid={!!errors()[field]}
      autoCapitalize="none"
      autoCorrect={false}
      {...(extra.masked ? { masked: true, autoComplete: "off" as const } : {})}
      {...(extra.url ? { keyboardType: "url" as const } : {})}
      style={fieldStyle(props.compact)}
    />
  );

  return (
    <View testID="settings-voice">
      <Group title={s.sectionVoice} />
      <Row title={s.voiceStyle} description={s.voiceStyleHint} stacked={props.compact} error={errors().style} testID="settings-row-voice-style">
        <PerLanguage
          render={() => (
            <Tabs
              value={style()}
              onValueChange={(value) => {
                style.set(value === "openai" ? "openai" : "qwen");
                dirty.set(true);
              }}
            >
              <TabsList accessibilityLabel={s.voiceStyle}>
                <TabsTrigger value="qwen" testID="voice-style-qwen">
                  {s.voiceStyleQwen}
                </TabsTrigger>
                <TabsTrigger value="openai" testID="voice-style-openai">
                  {s.voiceStyleOpenai}
                </TabsTrigger>
              </TabsList>
            </Tabs>
          )}
        />
      </Row>
      <Row
        title={s.modelEndpoint}
        description={qwen() ? s.voiceEndpointHintQwen : s.voiceEndpointHintOpenai}
        stacked={props.compact}
        error={errors().baseUrl}
        testID="settings-row-voice-baseUrl"
      >
        {input("baseUrl", s.modelEndpoint, { placeholder: qwen() ? "https://{WorkspaceId}.cn-beijing.maas.aliyuncs.com/compatible-mode/v1" : "https://api.example.com/v1", url: true })}
      </Row>
      <Row title={s.apiKey} description={qwen() ? s.apiKeyHint : s.voiceKeyHintOpenai} stacked={props.compact} error={errors().apiKey} testID="settings-row-voice-apiKey">
        {input("apiKey", s.apiKey, { placeholder: props.voice().apiKeySet ? s.tokenKeep : s.apiKeyPlaceholder, masked: true })}
      </Row>
      <Row title={s.modelName} description={s.voiceModelHint} stacked={props.compact} error={errors().id} testID="settings-row-voice-id">
        {input("id", s.modelName, { placeholder: qwen() ? "qwen3-asr-flash" : "" })}
      </Row>
      <Row title={s.voiceLanguage} description={s.voiceLanguageHint} stacked={props.compact} error={errors().language} testID="settings-row-voice-language">
        {input("language", s.voiceLanguage, { placeholder: s.voiceLanguageAuto })}
      </Row>
      <View class="pt-3">
        <FieldDescription testID="voice-sent-to">{s.voiceSentTo}</FieldDescription>
      </View>
      <Actions>
        <Button
          variant="secondary"
          size="sm"
          label={s.voiceTest}
          leading={pendingMark(testing())}
          disabled={testing()}
          onPress={() => void test()}
          testID="voice-test"
        />
        <Button
          variant="primary"
          size="sm"
          label={s.save}
          leading={pendingMark(saving())}
          disabled={!dirty() || saving()}
          onPress={() => void save()}
          testID="voice-save"
        />
      </Actions>
      {/* 测试 takes what is typed, the saved values where nothing is: it saves nothing. */}
      <FieldDescription class="text-right" testID="voice-test-hint">
        {s.testUnsaved}
      </FieldDescription>
    </View>
  );
}

export function VoiceSection(props: { settings: DaemonSettings; compact?: boolean }) {
  return (
    <DaemonGate settings={props.settings}>
      {(view: () => SettingsView) => (
        <If
          when={view().voice}
          else={
            <Empty testID="voice-unavailable">
              <EmptyHeader>
                <EmptyTitle>{s.voiceUnsupportedTitle}</EmptyTitle>
                <EmptyDescription>{s.voiceUnsupportedBody}</EmptyDescription>
              </EmptyHeader>
            </Empty>
          }
        >
          {(voice) => <VoiceForm settings={props.settings} voice={voice} compact={props.compact} />}
        </If>
      )}
    </DaemonGate>
  );
}
