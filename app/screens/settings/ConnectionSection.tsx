// 连接: the daemon's address and token (the token is typed masked, never shown, and an
// empty field keeps the saved one), the connection's state, what the daemon says about
// itself, and 断开连接.

import { Text, View } from "nsh";
import { Button } from "../../components/ui/button";
import { SettingsRow } from "../../components/SettingsRow";
import { Input } from "../../components/ui/input";
import type { Connection } from "../../data/api";
import type { ConnectionState } from "../../data/store";
import type { Status } from "../../data/types";
import { s } from "../../strings";
import { type ConnectResult, createConnectDraft } from "../ConnectForm";

function stateText(state: ConnectionState): string {
  if (state === "open") return s.stateOpen;
  if (state === "connecting") return s.stateConnecting;
  if (state === "unauthorized") return s.stateUnauthorized;
  return s.stateReconnecting;
}

export function ConnectionSection(props: {
  connection: Connection;
  state: ConnectionState;
  status: Status | null;
  compact?: boolean;
  onSave: (connection: Connection) => Promise<ConnectResult>;
  onDisconnect: () => void;
}) {
  const draft = createConnectDraft({
    initialAddress: props.connection.address,
    onConnect: props.onSave,
    keepToken: () => props.connection.token,
  });
  const field = { width: props.compact ? undefined : 260 };
  return (
    <View>
      <SettingsRow title={s.connectionState} testID="settings-row-state">
        <Text class={`text-[13px] ${props.state === "open" ? "text-green" : props.state === "unauthorized" ? "text-red" : "text-ink-2"}`}>
          {stateText(props.state)}
        </Text>
      </SettingsRow>
      <SettingsRow title={s.addressLabel} description={s.addressHint} stacked={props.compact}>
        <Input
          value={draft.address()}
          onChange={({ value }) => draft.address.set(value)}
          placeholder={s.addressPlaceholder}
          accessibilityLabel={s.addressLabel}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          style={field}
        />
      </SettingsRow>
      <SettingsRow title={s.tokenLabel} description={s.tokenHint} stacked={props.compact} error={draft.error() ?? undefined}>
        <Input
          value={draft.token()}
          onChange={({ value }) => draft.token.set(value)}
          placeholder={s.tokenKeep}
          accessibilityLabel={s.tokenLabel}
          masked
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="off"
          onSubmit={() => void draft.submit()}
          style={field}
        />
      </SettingsRow>
      <View class="flex-row items-center justify-end gap-3 py-3.5">
        <If when={draft.done()}>
          <Text class="text-[12.5px] text-ink-3">{s.saved}</Text>
        </If>
        <Button disabled={!draft.ready()} pending={draft.busy()} onPress={() => void draft.submit()} testID="settings-connection-save">
          {s.save}
        </Button>
      </View>
      <SettingsRow title={s.apiVersion}>
        <Text class="text-[13px] tabular-nums text-ink-2">{props.status ? String(props.status.api) : s.unknown}</Text>
      </SettingsRow>
      <SettingsRow title={s.daemonVersion}>
        <Text class="text-[13px] tabular-nums text-ink-2">{props.status?.version ?? s.unknown}</Text>
      </SettingsRow>
      <SettingsRow title={s.browserFeature}>
        <Text class="text-[13px] text-ink-2">{props.status ? (props.status.browser.enabled ? s.browserOn : s.browserOff) : s.unknown}</Text>
      </SettingsRow>
      <SettingsRow title={s.disconnect} description={s.disconnectHint}>
        <Button variant="destructive" onPress={() => props.onDisconnect()} testID="settings-disconnect">
          {s.disconnect}
        </Button>
      </SettingsRow>
    </View>
  );
}
