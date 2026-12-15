// 连接器: the connectors (MCP servers) whose tools background tasks, and with read-only tools
// follow-up checks, may use (docs/api.md "Connectors"), and the GitHub CLI's state ("GitHub").
// The list: each connector's title, its state as an icon and words (off, connecting, connected,
// needs signing in, an error with its reason) and its tool count; one muted line says the
// assistant you talk to is never offered a connector. A connector opens to its switches (on,
// background tasks, follow-up checks, 每个动作都先问 for `outward: "all"`), its sign-in (started
// here; the authorization page opens only when pressed; then the box for the address the
// browser ended on, with the sign-in's expiry; each refusal code in the app's words) and
// sign-out, 重新连接, 删除连接器 (asking first), and its tools (name, description as literal
// text, and marks for read-only, needing the person's words, and available to follow-up
// checks). 添加连接器 opens a dialog: the presets first, then a form for a remote server (address,
// headers with write-only values, an OAuth client) or a local program (command, arguments,
// variables with write-only values, under the warning docs/api.md proposes); a refusal names its
// field and shows under it. Secret values are typed, sent once and never shown, filled in or
// kept. Kept current by the `connectors` event. A daemon from before connectors shows no section.
//
// Composed from the libraries (app/README.md): the settings Row (shadcn-nsh Field), Switch,
// Input, Tabs, Dialog, AlertDialog, Alert, Card, Empty, Items in Pressables, Toast; Beautiful UI
// Buttons; View and Text for layout.

import type { JSX } from "nsh";
import { Text, View, effect, openUrl, signal, untracked } from "nsh";
import { Button } from "../../components/Button";
import { Icon } from "../../components/Icon";
import type { GlyphName } from "../../components/icons";
import { Alert, ALERT_ICON, AlertDescription, AlertTitle } from "../../components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "../../components/ui/alert-dialog";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../../components/ui/card";
import { Dialog, DialogContent, DialogFooter, DialogTitle } from "../../components/ui/dialog";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle, EMPTY_ICON } from "../../components/ui/empty";
import { FieldDescription, FieldError } from "../../components/ui/field";
import { Input } from "../../components/ui/input";
import { InputGroup, InputGroupTextarea } from "../../components/ui/input-group";
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemSeparator, ItemTitle } from "../../components/ui/item";
import { Pressable } from "../../components/ui/pressable";
import { Switch } from "../../components/ui/switch";
import { Tabs, TabsList, TabsTrigger } from "../../components/ui/tabs";
import type { ConnectorRefusal, Connectors } from "../../data/connectors";
import { isWebLink } from "../../data/followups";
import { shortTime } from "../../data/format";
import type { ConnectorBody, ConnectorPreset, ConnectorTool, ConnectorView } from "../../data/types";
import { s } from "../../strings";
import { shadow } from "../../theme/tokens";
import { type Look, LookIcon } from "../followups";
import { Actions, Group, Row, fieldStyle, notify, pendingMark } from "./common";

/** A connector's state as an icon and words; an error carries its reason. */
export function connectorLook(connector: Pick<ConnectorView, "state" | "reason">): Look {
  switch (connector.state) {
    case "connected":
      return { glyph: "check", tone: "text-green", label: s.connectorStateConnected, spin: false };
    case "connecting":
      return { glyph: "loader", tone: "text-accent-ink", label: s.connectorStateConnecting, spin: true };
    case "needs_sign_in":
      return { glyph: "signInNeeded", tone: "text-orange", label: s.connectorStateNeedsSignIn, spin: false };
    case "error":
      return { glyph: "cannotCheck", tone: "text-red", label: connector.reason ? s.connectorStateError(connector.reason) : s.connectorStateErrorPlain, spin: false };
    default:
      return { glyph: "connectorOff", tone: "text-ink-3", label: s.connectorStateOff, spin: false };
  }
}

/** A mark on a tool: an icon and a word. */
function Mark(props: { glyph: GlyphName; text: string; tone: string; testID?: string }) {
  return (
    <View class={`flex-row items-center gap-1 ${props.tone}`} testID={props.testID}>
      <Icon glyph={props.glyph} size={12} />
      <Text class="text-[11.5px]">{props.text}</Text>
    </View>
  );
}

/** A connector's tools: the name, what the server says it does (literal text) and the marks. */
function ToolList(props: { tools: ConnectorTool[] }) {
  return (
    <If when={props.tools.length > 0} else={<FieldDescription testID="connector-no-tools">{s.connectorNoTools}</FieldDescription>}>
      <View class={`w-full overflow-hidden rounded-card bg-surface px-1 py-1 ${shadow.card}`} testID="connector-tools">
        <ItemGroup>
          <Each of={props.tools} key={(tool: ConnectorTool) => tool.callName || tool.name}>
            {(tool, index) => (
              <View>
                <If when={index() > 0}>
                  <ItemSeparator />
                </If>
                <Item size="sm" testID={`tool-${tool().name}`}>
                  <ItemMedia>
                    <View class="text-ink-3">
                      <Icon glyph="tools" size={15} />
                    </View>
                  </ItemMedia>
                  <ItemContent>
                    <ItemTitle class="font-mono">{tool().name}</ItemTitle>
                    <If when={tool().description}>
                      <ItemDescription class="select-text">{tool().description ?? ""}</ItemDescription>
                    </If>
                    <View class="flex-row flex-wrap gap-x-3 gap-y-1 pt-1">
                      <If when={tool().readOnly}>
                        <Mark glyph="readOnly" text={s.connectorMarkReadOnly} tone="text-green" testID={`tool-${tool().name}-readonly`} />
                      </If>
                      <If when={tool().outward}>
                        <Mark glyph="outward" text={s.connectorMarkOutward} tone="text-orange" testID={`tool-${tool().name}-outward`} />
                      </If>
                      <If when={tool().checker}>
                        <Mark glyph="watch" text={s.connectorMarkChecker} tone="text-accent-ink" testID={`tool-${tool().name}-checker`} />
                      </If>
                    </View>
                  </ItemContent>
                </Item>
              </View>
            )}
          </Each>
        </ItemGroup>
      </View>
    </If>
  );
}

/**
 * Signing in: 登录 starts it; the authorization page opens only when the person presses; then the
 * box for the address the browser ended on (checked by the daemon, never followed), with the
 * sign-in's expiry. Each refusal is said under the box in the app's words.
 */
function SignIn(props: { connectors: Connectors; connector: ConnectorView; compact?: boolean }) {
  const flow = signal<{ authorizationUrl: string; expiresAt: string } | null>(null);
  const pasted = signal("");
  const error = signal<string | null>(null);
  const busy = signal(false);
  const name = () => props.connector.name;
  const start = async () => {
    error.set(null);
    busy.set(true);
    const result = await props.connectors.startSignIn(name());
    busy.set(false);
    if (!result.ok) {
      notify(`connector-${name()}`, { tone: "bad", text: s.connectorRefusedFor(result.code, result.reason, result.detail) });
      return;
    }
    if ("signedIn" in result.start) {
      notify(`connector-${name()}`, { tone: "ok", text: s.connectorSignInRefreshed });
      void props.connectors.refresh();
      return;
    }
    flow.set({ authorizationUrl: result.start.authorizationUrl, expiresAt: result.start.expiresAt });
  };
  const complete = async () => {
    const url = pasted().trim();
    if (!url) {
      error.set(s.connectorRequired);
      return;
    }
    error.set(null);
    busy.set(true);
    const result = await props.connectors.completeSignIn(name(), url);
    busy.set(false);
    if (!result.ok) {
      error.set(s.connectorRefusedFor(result.code, result.reason, result.detail));
      // These end the sign-in: it has to be started again.
      if (result.code === "provider_refused" || result.code === "failed" || result.code === "no_flow") flow.set(null);
      return;
    }
    flow.set(null);
    pasted.set("");
    notify(`connector-${name()}`, { tone: "ok", text: s.connectorSignInDone });
  };
  const cancel = async () => {
    flow.set(null);
    pasted.set("");
    error.set(null);
    await props.connectors.cancelSignIn(name());
  };
  const signOut = async () => {
    const result = await props.connectors.signOut(name());
    notify(`connector-${name()}`, result.ok ? { tone: "quiet", text: s.connectorSignedOut } : { tone: "bad", text: s.connectorRefusedFor(result.code, result.reason, result.detail) });
  };
  return (
    <View testID="connector-signin">
      <Row title={s.connectorSignIn} description={props.connector.signedIn ? s.connectorSignedIn : s.connectorStateNeedsSignIn} stacked={props.compact}>
        <View class="flex-row gap-2">
          <If
            when={props.connector.signedIn}
            else={<Button variant="primary" size="sm" label={s.connectorSignIn} leading={pendingMark(busy() && !flow())} disabled={busy()} onPress={() => void start()} testID="connector-signin-start" />}
          >
            <Button variant="secondary" size="sm" label={s.connectorSignOut} onPress={() => void signOut()} testID="connector-signout" />
          </If>
        </View>
      </Row>
      <If when={flow()}>
        {(current) => (
          <Card class="my-3" testID="connector-signin-box">
            <CardHeader>
              <CardTitle>{s.connectorSignInTitle(props.connector.title)}</CardTitle>
              <CardDescription>{s.connectorSignInBody}</CardDescription>
            </CardHeader>
            <CardContent>
              <View class="gap-2.5">
                <Text class="text-[12px] text-ink-3" testID="connector-signin-expires">
                  {s.connectorSignInExpires(shortTime(current().expiresAt, Date.now()))}
                </Text>
                {/* The address comes from the service through the daemon: only a web address is ever opened. */}
                <If
                  when={isWebLink(current().authorizationUrl)}
                  else={<FieldError testID="connector-signin-not-web" errors={[{ message: s.connectorAuthNotWeb }]} />}
                >
                  <View class="flex-row">
                    <Button
                      variant="secondary"
                      size="sm"
                      label={s.connectorOpenAuth}
                      leading={<Icon glyph="external" size={14} />}
                      onPress={() => {
                        const address = current().authorizationUrl;
                        if (isWebLink(address)) void openUrl(address).catch(() => undefined);
                      }}
                      testID="connector-signin-open"
                    />
                  </View>
                </If>
                <Input
                  value={pasted()}
                  onChange={({ value }) => {
                    pasted.set(value);
                    if (error()) error.set(null);
                  }}
                  placeholder={s.connectorPastePlaceholder}
                  accessibilityLabel={s.connectorPasteLabel}
                  invalid={!!error()}
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="url"
                  testID="connector-signin-paste"
                />
                <If when={error()}>{(text) => <FieldError testID="connector-signin-error" errors={[{ message: text() }]} />}</If>
                <View class="flex-row justify-end gap-2">
                  <Button variant="quiet" size="sm" label={s.connectorCancelSignIn} onPress={() => void cancel()} testID="connector-signin-cancel" />
                  <Button variant="primary" size="sm" label={s.connectorComplete} leading={pendingMark(busy())} disabled={busy()} onPress={() => void complete()} testID="connector-signin-complete" />
                </View>
              </View>
            </CardContent>
          </Card>
        )}
      </If>
      {/* A refusal that ended the sign-in stays said after its box has gone. */}
      <If when={flow() ? null : error()}>{(text) => <FieldError testID="connector-signin-error" errors={[{ message: text() }]} />}</If>
    </View>
  );
}

/** One connector: its state, where it is, its switches, its sign-in, reconnecting and deleting, its tools. */
function ConnectorDetail(props: { connectors: Connectors; name: string; compact?: boolean; onBack: () => void }) {
  const connector = () => (props.connectors.list() ?? []).find((c) => c.name === props.name);
  const askDelete = signal(false);
  const reconnecting = signal(false);
  const change = async (body: ConnectorBody) => {
    const result = await props.connectors.change(props.name, body);
    notify(`connector-${props.name}`, result.ok ? { tone: "quiet", text: s.connectorSaved } : { tone: "bad", text: s.connectorRefusedFor(result.code, result.reason, result.detail) });
  };
  const reconnect = async () => {
    reconnecting.set(true);
    const result = await props.connectors.reconnect(props.name);
    reconnecting.set(false);
    notify(`connector-${props.name}`, result.ok ? { tone: "quiet", text: s.connectorReconnected } : { tone: "bad", text: s.connectorRefusedFor(result.code, result.reason, result.detail) });
  };
  const remove = async () => {
    const title = connector()?.title ?? props.name;
    const result = await props.connectors.remove(props.name);
    if (result.ok) {
      notify("connector-delete", { tone: "ok", text: s.connectorDeleted(title) });
      props.onBack();
    } else notify("connector-delete", { tone: "bad", text: s.connectorRefusedFor(result.code, result.reason, result.detail) });
  };
  return (
    <View testID="connector-detail">
      <View class="flex-row pb-2 pt-1">
        <Button variant="quiet" size="xs" label={s.connectorAll} leading={<Icon glyph="chevronLeft" size={14} />} onPress={props.onBack} testID="connector-back" />
      </View>
      <If when={connector()} else={<FieldDescription>{s.connectorCodeUnknown}</FieldDescription>}>
        {(c) => (
          <View>
            <View class="flex-row items-center gap-2">
              <View class="text-ink-3">
                <Icon glyph="connector" size={16} />
              </View>
              <Text class="text-[15px] font-semibold text-ink" testID="connector-title">
                {c().title}
              </Text>
            </View>
            <View class="flex-row items-center gap-1.5 pt-1.5" testID="connector-state">
              <LookIcon look={connectorLook(c())} size={14} />
              <Text class="select-text text-[12.5px] text-ink-2">{connectorLook(c()).label}</Text>
            </View>
            <Text class="select-text pt-1 font-mono text-[12px] text-ink-3" testID="connector-where">
              {c().kind === "remote" ? (c().url ?? "") : [c().command ?? "", ...(c().args ?? [])].join(" ")}
            </Text>
            <If when={(c().headers?.length ?? 0) > 0 || (c().env?.length ?? 0) > 0}>
              <Text class="pt-0.5 font-mono text-[11.5px] text-ink-3">
                {[...(c().headers ?? []), ...(c().env ?? [])].map((entry) => `${entry.name}: ••••`).join("  ")}
              </Text>
            </If>
            <Row title={s.connectorEnabled} description={s.connectorEnabledHint} stacked={props.compact} testID="connector-row-enabled">
              <Switch checked={c().enabled} onCheckedChange={(next) => void change({ enabled: next })} accessibilityLabel={s.connectorEnabled} testID="connector-enabled" />
            </Row>
            <Row title={s.connectorBackground} description={s.connectorBackgroundHint} stacked={props.compact} testID="connector-row-background">
              <Switch
                checked={c().sessions.background}
                onCheckedChange={(next) => void change({ sessions: { background: next } })}
                accessibilityLabel={s.connectorBackground}
                testID="connector-background"
              />
            </Row>
            <Row title={s.connectorChecker} description={s.connectorCheckerHint} stacked={props.compact} testID="connector-row-checker">
              <Switch checked={c().sessions.checker} onCheckedChange={(next) => void change({ sessions: { checker: next } })} accessibilityLabel={s.connectorChecker} testID="connector-checker" />
            </Row>
            <Text class="py-2 text-[12px] leading-[18px] text-ink-3" testID="connector-front-note">
              {s.connectorsFrontNote}
            </Text>
            <Row title={s.connectorAskAll} description={s.connectorAskAllHint} stacked={props.compact} testID="connector-row-outward">
              <Switch
                checked={c().outward === "all"}
                onCheckedChange={(next) => void change({ outward: next ? "all" : "annotations" })}
                accessibilityLabel={s.connectorAskAll}
                testID="connector-outward"
              />
            </Row>
            {/* A server that lets the check in without a sign-in needs none: the row shows once one is asked for, or held. */}
            <If when={c().usesOAuth && (c().signedIn || c().state === "needs_sign_in" || c().signIn !== undefined)}>
              <SignIn connectors={props.connectors} connector={c()} compact={props.compact} />
            </If>
            <Actions>
              <Button variant="secondary" size="sm" label={s.connectorDelete} leading={<Icon glyph="trash" size={14} />} onPress={() => askDelete.set(true)} testID="connector-delete" />
              <Button variant="secondary" size="sm" label={s.connectorReconnect} leading={pendingMark(reconnecting())} disabled={reconnecting()} onPress={() => void reconnect()} testID="connector-reconnect" />
            </Actions>
            <Group title={`${s.connectorTools} · ${s.connectorToolsFor(c().tools.length)}`} />
            <ToolList tools={c().tools} />
          </View>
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
          <AlertDialogTitle>{s.connectorDeleteTitle(connector()?.title ?? props.name)}</AlertDialogTitle>
          <AlertDialogDescription>{s.connectorDeleteBody}</AlertDialogDescription>
          <AlertDialogCancel>{s.cancel}</AlertDialogCancel>
          <AlertDialogAction id="delete" role="destructive">
            {s.delete}
          </AlertDialogAction>
        </AlertDialogContent>
      </AlertDialog>
    </View>
  );
}

/** A key and a write-only value, one row of headers or variables. */
type Pair = { key: number; name: string; value: string };

/** Rows of a name and a masked value; values are sent once and never shown. */
function Pairs(props: {
  pairs: Pair[];
  onChange: (pairs: Pair[]) => void;
  nameLabel: string;
  addLabel: string;
  errors: Record<string, string>;
  prefix: string;
  testID: string;
}) {
  let next = 1000;
  const update = (key: number, patch: Partial<Pair>) => props.onChange(props.pairs.map((p) => (p.key === key ? { ...p, ...patch } : p)));
  return (
    <View class="gap-2" testID={props.testID}>
      <Each of={props.pairs} key={(p: Pair) => p.key}>
        {(pair, index) => (
          <View class="gap-1">
            <View class="flex-row items-center gap-2">
              <Input
                class="min-w-0 flex-1"
                value={pair().name}
                onChange={({ value }) => update(pair().key, { name: value })}
                placeholder={props.nameLabel}
                accessibilityLabel={props.nameLabel}
                autoCapitalize="none"
                autoCorrect={false}
                testID={`${props.testID}-name-${index()}`}
              />
              <Input
                class="min-w-0 flex-1"
                value={pair().value}
                onChange={({ value }) => update(pair().key, { value })}
                placeholder={s.connectorHeaderValue}
                accessibilityLabel={`${pair().name || props.nameLabel} ${s.connectorHeaderValue}`}
                masked
                autoComplete="off"
                autoCapitalize="none"
                autoCorrect={false}
                invalid={!!props.errors[`${props.prefix}.${pair().name}`]}
                testID={`${props.testID}-value-${index()}`}
              />
              <Button
                variant="quiet"
                size="xs"
                class="size-7 px-0"
                leading={<Icon glyph="x" size={13} />}
                accessibilityLabel={s.connectorRemoveRow}
                onPress={() => props.onChange(props.pairs.filter((p) => p.key !== pair().key))}
              />
            </View>
            <If when={props.errors[`${props.prefix}.${pair().name}`]}>{(text) => <FieldError errors={[{ message: text() }]} />}</If>
          </View>
        )}
      </Each>
      <View class="flex-row">
        <Button
          variant="quiet"
          size="xs"
          label={props.addLabel}
          leading={<Icon glyph="plus" size={13} />}
          onPress={() => props.onChange([...props.pairs, { key: next++ + props.pairs.length, name: "", value: "" }])}
          testID={`${props.testID}-add`}
        />
      </View>
    </View>
  );
}

/** A field of the add form: a label, the control, an optional hint and the refusal under it. */
function FormField(props: { label: string; hint?: string; error?: string; children: JSX.Element; testID?: string }) {
  return (
    <View class="gap-1 py-1.5" testID={props.testID}>
      <Text class="text-[12.5px] font-medium text-ink">{props.label}</Text>
      {props.children}
      <If when={props.hint && !props.error}>
        <FieldDescription>{props.hint ?? ""}</FieldDescription>
      </If>
      <If when={props.error}>{(text) => <FieldError errors={[{ message: text() }]} />}</If>
    </View>
  );
}

/** The fields a refusal names, in the form's terms: `headers.X-Key` stays as it is, the rest by their path. */
const fieldOf = (refusal: ConnectorRefusal): string => refusal.field ?? "";

/**
 * 添加连接器: the presets first, then the form, a remote server or a local program. Values come
 * from the preset; secrets are typed and sent once. A refusal is shown under the field it names.
 */
function AddConnector(props: { connectors: Connectors; open: boolean; compact?: boolean; onOpenChange: (open: boolean) => void; onAdded: (name: string) => void }) {
  const step = signal<"pick" | "form">("pick");
  const preset = signal<ConnectorPreset | null>(null);
  const kind = signal<"remote" | "local">("remote");
  const v = {
    name: signal(""),
    title: signal(""),
    url: signal(""),
    clientId: signal(""),
    clientSecret: signal(""),
    scope: signal(""),
    command: signal(""),
    args: signal(""),
  };
  const headers = signal<Pair[]>([]);
  const env = signal<Pair[]>([]);
  const errors = signal<Record<string, string>>({});
  const saving = signal(false);
  const reset = () => {
    step.set(props.connectors.presets().length > 0 ? "pick" : "form");
    preset.set(null);
    kind.set("remote");
    for (const field of Object.values(v)) field.set("");
    headers.set([]);
    env.set([]);
    errors.set({});
  };
  effect(() => {
    if (props.open) untracked(reset);
  });
  const choose = (chosen: ConnectorPreset | null) => {
    preset.set(chosen);
    const body = chosen?.connector ?? {};
    kind.set(body.kind === "local" ? "local" : "remote");
    v.name.set(body.name ?? "");
    v.title.set(body.title ?? "");
    v.url.set(body.url ?? "");
    v.scope.set(body.oauth?.scope ?? "");
    v.clientId.set(body.oauth?.clientId ?? "");
    v.command.set(body.command ?? "");
    v.args.set((body.args ?? []).join("\n"));
    step.set("form");
  };
  const set = (field: keyof typeof v, value: string) => {
    v[field].set(value);
    const path = field === "clientId" || field === "clientSecret" || field === "scope" ? `oauth.${field}` : field;
    if (errors()[path]) errors.set({ ...errors(), [path]: "" });
  };
  const err = (path: string) => errors()[path] || undefined;
  /** The body to send: what is filled in; secret values only when typed. */
  const body = (): ConnectorBody => {
    const out: ConnectorBody = { name: v.name().trim(), kind: kind() };
    if (v.title().trim()) out.title = v.title().trim();
    const base = preset()?.connector;
    if (base?.sessions) out.sessions = { ...base.sessions };
    if (kind() === "remote") {
      out.url = v.url().trim();
      const named = headers().filter((p) => p.name.trim());
      if (named.length > 0) out.headers = Object.fromEntries(named.map((p) => [p.name.trim(), p.value]));
      const oauth: NonNullable<ConnectorBody["oauth"]> = {};
      if (v.clientId().trim()) oauth.clientId = v.clientId().trim();
      if (v.clientSecret()) oauth.clientSecret = v.clientSecret();
      if (v.scope().trim()) oauth.scope = v.scope().trim();
      if (Object.keys(oauth).length > 0) out.oauth = oauth;
    } else {
      out.command = v.command().trim();
      const args = v.args().split("\n").map((a) => a.trim()).filter(Boolean);
      if (args.length > 0) out.args = args;
      const named = env().filter((p) => p.name.trim());
      if (named.length > 0) out.env = Object.fromEntries(named.map((p) => [p.name.trim(), p.value]));
    }
    return out;
  };
  const submit = async () => {
    const local: Record<string, string> = {};
    if (!v.name().trim()) local.name = s.connectorRequired;
    if (kind() === "remote" && !v.url().trim()) local.url = s.connectorRequired;
    if (kind() === "local" && !v.command().trim()) local.command = s.connectorRequired;
    if (Object.keys(local).length > 0) {
      errors.set(local);
      return;
    }
    saving.set(true);
    const result = await props.connectors.add(body());
    saving.set(false);
    if (!result.ok) {
      const field = fieldOf(result);
      const text = s.connectorFieldError(field, result.reason);
      errors.set({ [field || "form"]: text });
      return;
    }
    // The secrets typed are not kept: the form is emptied with the dialog.
    reset();
    notify("connector-add", { tone: "ok", text: s.connectorAdded(result.connector.title) });
    props.onAdded(result.connector.name);
  };
  return (
    <Dialog open={props.open} onOpenChange={(open) => props.onOpenChange(open)}>
      <DialogContent width={props.compact ? 360 : 560} accessibilityLabel={s.connectorAddTitle} testID="connector-add-dialog">
        <DialogTitle>{s.connectorAddTitle}</DialogTitle>
        <If when={step() === "pick"}>
          <View class="gap-2" testID="connector-presets">
            <Text class="text-[12px] font-medium text-ink-3">{s.connectorPresets}</Text>
            <ItemGroup>
              <Each of={props.connectors.presets()} key={(p: ConnectorPreset) => p.id}>
                {(p) => (
                  <Pressable onPress={() => choose(p())} accessibilityLabel={p().title} testID={`preset-${p().id}`}>
                    <Item variant="outline" size="sm" selectable={false}>
                      <ItemMedia>
                        <View class="text-ink-3">
                          <Icon glyph="connector" size={16} />
                        </View>
                      </ItemMedia>
                      <ItemContent>
                        <ItemTitle>{p().title}</ItemTitle>
                        <ItemDescription>{p().description}</ItemDescription>
                        <View class="flex-row flex-wrap gap-x-3 pt-1">
                          <If when={p().recommended}>
                            <Mark glyph="check" text={s.connectorRecommended} tone="text-green" />
                          </If>
                          <If when={p().canSend}>
                            <Mark glyph="outward" text={s.connectorCanSend} tone="text-orange" />
                          </If>
                        </View>
                      </ItemContent>
                      <ItemActions>
                        <View class="text-ink-3">
                          <Icon glyph="chevronRight" size={15} />
                        </View>
                      </ItemActions>
                    </Item>
                  </Pressable>
                )}
              </Each>
              <Pressable onPress={() => choose(null)} accessibilityLabel={s.connectorOwn} testID="preset-own">
                <Item variant="outline" size="sm" selectable={false}>
                  <ItemMedia>
                    <View class="text-ink-3">
                      <Icon glyph="plus" size={16} />
                    </View>
                  </ItemMedia>
                  <ItemContent>
                    <ItemTitle>{s.connectorOwn}</ItemTitle>
                    <ItemDescription>{s.connectorOwnHint}</ItemDescription>
                  </ItemContent>
                  <ItemActions>
                    <View class="text-ink-3">
                      <Icon glyph="chevronRight" size={15} />
                    </View>
                  </ItemActions>
                </Item>
              </Pressable>
            </ItemGroup>
          </View>
        </If>
        <If when={step() === "form"}>
          <View testID="connector-form">
            <If when={preset()}>
              {(p) => (
                <View class="gap-1 pb-1">
                  <Text class="text-[13px] font-medium text-ink">{p().title}</Text>
                  <If when={p().needs.length > 0}>
                    <FieldDescription>{s.connectorNeeds(p().needs.join(", "))}</FieldDescription>
                  </If>
                  <If when={isWebLink(p().docs)}>
                    <View class="flex-row">
                      <Button
                        variant="quiet"
                        size="xs"
                        label={s.connectorDocs}
                        leading={<Icon glyph="external" size={13} />}
                        onPress={() => {
                          const address = p().docs;
                          if (isWebLink(address)) void openUrl(address).catch(() => undefined);
                        }}
                        testID="preset-docs"
                      />
                    </View>
                  </If>
                </View>
              )}
            </If>
            <If when={!preset()}>
              <Tabs value={kind()} onValueChange={(value) => kind.set(value === "local" ? "local" : "remote")}>
                <TabsList accessibilityLabel={s.connectorOwn}>
                  <TabsTrigger value="remote" testID="connector-kind-remote">
                    {s.connectorKindRemote}
                  </TabsTrigger>
                  <TabsTrigger value="local" testID="connector-kind-local">
                    {s.connectorKindLocal}
                  </TabsTrigger>
                </TabsList>
              </Tabs>
            </If>
            <FormField label={s.connectorName} hint={s.connectorNameHint} error={err("name")}>
              <Input value={v.name()} onChange={({ value }) => set("name", value)} accessibilityLabel={s.connectorName} invalid={!!err("name")} autoCapitalize="none" autoCorrect={false} testID="connector-name" />
            </FormField>
            <FormField label={s.connectorTitle} error={err("title")}>
              <Input value={v.title()} onChange={({ value }) => set("title", value)} accessibilityLabel={s.connectorTitle} invalid={!!err("title")} testID="connector-title-input" />
            </FormField>
            <If when={kind() === "remote"}>
              <FormField label={s.connectorUrl} hint={s.connectorUrlHint} error={err("url")}>
                <Input value={v.url()} onChange={({ value }) => set("url", value)} accessibilityLabel={s.connectorUrl} invalid={!!err("url")} autoCapitalize="none" autoCorrect={false} keyboardType="url" testID="connector-url" />
              </FormField>
              <FormField label={s.connectorHeaders} hint={s.connectorHeadersHint} error={Object.entries(errors()).find(([k, text]) => k.startsWith("headers") && !headers().some((p) => `headers.${p.name}` === k) && text)?.[1]}>
                <Pairs pairs={headers()} onChange={(next) => headers.set(next)} nameLabel={s.connectorHeaderName} addLabel={s.connectorAddHeader} errors={errors()} prefix="headers" testID="connector-headers" />
              </FormField>
              <FormField label={s.connectorClientId} hint={s.connectorOauthHint} error={err("oauth.clientId")}>
                <Input value={v.clientId()} onChange={({ value }) => set("clientId", value)} accessibilityLabel={s.connectorClientId} invalid={!!err("oauth.clientId")} autoCapitalize="none" autoCorrect={false} testID="connector-client-id" />
              </FormField>
              <FormField label={s.connectorClientSecret} error={err("oauth.clientSecret")}>
                <Input
                  value={v.clientSecret()}
                  onChange={({ value }) => set("clientSecret", value)}
                  accessibilityLabel={s.connectorClientSecret}
                  invalid={!!err("oauth.clientSecret")}
                  masked
                  autoComplete="off"
                  autoCapitalize="none"
                  autoCorrect={false}
                  testID="connector-client-secret"
                />
              </FormField>
              <FormField label={s.connectorScope} error={err("oauth.scope")}>
                <Input value={v.scope()} onChange={({ value }) => set("scope", value)} accessibilityLabel={s.connectorScope} invalid={!!err("oauth.scope")} autoCapitalize="none" autoCorrect={false} testID="connector-scope" />
              </FormField>
            </If>
            <If when={kind() === "local"}>
              <Alert testID="connector-local-warning">
                <View class="text-orange">
                  <Icon glyph="warning" size={ALERT_ICON} />
                </View>
                <AlertTitle>{s.connectorLocalWarningTitle}</AlertTitle>
                <AlertDescription>
                  <Text>{s.connectorLocalWarning}</Text>
                </AlertDescription>
              </Alert>
              <FormField label={s.connectorCommand} hint={s.connectorCommandHint} error={err("command")}>
                <Input value={v.command()} onChange={({ value }) => set("command", value)} accessibilityLabel={s.connectorCommand} invalid={!!err("command")} autoCapitalize="none" autoCorrect={false} testID="connector-command" />
              </FormField>
              <FormField label={s.connectorArgs} hint={s.connectorArgsHint} error={err("args")}>
                <InputGroup>
                  <InputGroupTextarea value={v.args()} onChange={({ value }) => set("args", value)} accessibilityLabel={s.connectorArgs} autoCapitalize="none" autoCorrect={false} testID="connector-args" />
                </InputGroup>
              </FormField>
              <FormField label={s.connectorEnv} hint={s.connectorHeadersHint} error={Object.entries(errors()).find(([k, text]) => k.startsWith("env") && !env().some((p) => `env.${p.name}` === k) && text)?.[1]}>
                <Pairs pairs={env()} onChange={(next) => env.set(next)} nameLabel={s.connectorEnvName} addLabel={s.connectorAddEnv} errors={errors()} prefix="env" testID="connector-env" />
              </FormField>
            </If>
            <If when={errors().form || errors().kind || errors()["sessions.front"]}>
              {(text) => <FieldError testID="connector-form-error" errors={[{ message: text() }]} />}
            </If>
          </View>
        </If>
        <If when={step() === "form"}>
          <DialogFooter>
            <If when={props.connectors.presets().length > 0}>
              <Button variant="quiet" size="sm" label={s.connectorBack} onPress={() => step.set("pick")} testID="connector-form-back" />
            </If>
            <Button variant="primary" size="sm" label={s.connectorCreate} leading={pendingMark(saving())} disabled={saving()} onPress={() => void submit()} testID="connector-create" />
          </DialogFooter>
        </If>
      </DialogContent>
    </Dialog>
  );
}

/** The GitHub CLI on the assistant's machine: installed or not, its version, the accounts, how to log in. */
function GithubCard(props: { connectors: Connectors }) {
  return (
    <If when={props.connectors.github()}>
      {(gh) => (
        <Card testID="github-card">
          <CardHeader>
            <View class="flex-row items-center gap-2">
              <View class="text-ink-3">
                <Icon glyph="terminal" size={16} />
              </View>
              <CardTitle>{s.githubTitle}</CardTitle>
            </View>
            <CardDescription>{s.githubNote}</CardDescription>
          </CardHeader>
          <CardContent>
            <View class="gap-1.5">
              <If when={gh().installed} else={<Text class="text-[13px] text-ink-2">{s.githubNotInstalled}</Text>}>
                <View class="flex-row items-center gap-1.5">
                  <LookIcon look={{ glyph: "check", tone: "text-green", label: "", spin: false }} size={14} />
                  <Text class="text-[13px] text-ink-2" testID="github-version">
                    {s.githubVersion(gh().version ?? "")}
                  </Text>
                </View>
              </If>
              <Each of={gh().accounts} key={(a: { host: string; login: string; active: boolean }) => `${a.host}/${a.login}`}>
                {(a) => (
                  <Text class="select-text font-mono text-[12.5px] text-ink-2" testID={`github-account-${a().login}`}>
                    {a().active ? s.githubActive(a().host, a().login) : s.githubAccount(a().host, a().login)}
                  </Text>
                )}
              </Each>
              <If when={gh().problem}>
                <Text class="select-text text-[12.5px] text-red">{s.githubProblem(gh().problem ?? "")}</Text>
              </If>
              <If when={gh().installed && !gh().loggedIn}>
                <Text class="text-[13px] text-ink-2">{s.githubNotLoggedIn}</Text>
              </If>
              <If when={!gh().loggedIn}>
                <Text class="select-text text-[12.5px] leading-[19px] text-ink-2" testID="github-how">
                  {gh().howToLogIn}
                </Text>
              </If>
            </View>
          </CardContent>
        </Card>
      )}
    </If>
  );
}

export function ConnectorsSection(props: { connectors: Connectors; compact?: boolean }) {
  const opened = signal<string | null>(null);
  const adding = signal(false);
  void props.connectors.refresh();
  void props.connectors.refreshGithub();
  const list = () => props.connectors.list() ?? [];
  return (
    <View testID="connectors-section">
      <Each of={opened() ? [opened() as string] : []} key={(name: string) => name}>
        {(name) => <ConnectorDetail connectors={props.connectors} name={name()} compact={props.compact} onBack={() => opened.set(null)} />}
      </Each>
      <If when={opened() === null}>
        <View class="gap-3 pt-1">
          <View class="gap-1">
            <Text class="text-[12.5px] leading-[19px] text-ink-2">{s.connectorsIntro}</Text>
            <Text class="text-[12px] leading-[18px] text-ink-3" testID="connectors-front-note">
              {s.connectorsFrontNote}
            </Text>
          </View>
          <View class="flex-row">
            <Button variant="primary" size="sm" label={s.connectorsAdd} leading={<Icon glyph="plus" size={14} />} onPress={() => adding.set(true)} testID="connectors-add" />
          </View>
          <If
            when={list().length > 0}
            else={
              <Empty testID="connectors-empty">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <Icon glyph="connector" size={EMPTY_ICON} />
                  </EmptyMedia>
                  <EmptyTitle>{s.connectorsEmpty}</EmptyTitle>
                  <EmptyDescription>{s.connectorsIntro}</EmptyDescription>
                </EmptyHeader>
              </Empty>
            }
          >
            <View class={`w-full overflow-hidden rounded-card bg-surface px-1 py-1 ${shadow.card}`}>
              <ItemGroup>
                <Each of={list()} key={(c: ConnectorView) => c.name}>
                  {(c, index) => {
                    const look = () => connectorLook(c());
                    return (
                      <View>
                        <If when={index() > 0}>
                          <ItemSeparator />
                        </If>
                        <Pressable onPress={() => opened.set(c().name)} accessibilityLabel={s.connectorOpenFor(c().title)} testID={`connector-${c().name}`}>
                          <Item size="sm" selectable={false}>
                            <ItemMedia>
                              <LookIcon look={look()} testID={`connector-state-${c().name}`} />
                            </ItemMedia>
                            <ItemContent>
                              <ItemTitle>{c().title}</ItemTitle>
                              <ItemDescription style={{ numberOfLines: 2 }} testID={`connector-line-${c().name}`}>
                                {`${look().label} · ${s.connectorToolsFor(c().toolCount ?? c().tools.length)}`}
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
                    );
                  }}
                </Each>
              </ItemGroup>
            </View>
          </If>
          <GithubCard connectors={props.connectors} />
        </View>
      </If>
      <AddConnector
        connectors={props.connectors}
        open={adding()}
        compact={props.compact}
        onOpenChange={(open) => adding.set(open)}
        onAdded={(name) => {
          adding.set(false);
          opened.set(name);
        }}
      />
    </View>
  );
}
