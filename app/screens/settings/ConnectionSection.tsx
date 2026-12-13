// 连接: the daemon's address and token (the token is typed masked, never shown, and an
// empty field keeps the saved one), the connection's state, what the daemon says about
// itself, and 断开连接.

import { Text, View } from "nsh";
import { Button } from "../../components/Button";
import { Input } from "../../components/ui/input";
import type { Connection } from "../../data/api";
import type { ConnectionState } from "../../data/store";
import type { Status } from "../../data/types";
import { s } from "../../strings";
import { type ConnectResult, createConnectDraft } from "../ConnectForm";
import { Actions, notify, pendingMark, Row } from "./common";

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
  const save = async () => {
    await draft.submit();
    if (draft.done()) notify("settings-connection", { tone: "quiet", text: s.saved });
  };
  return (
    <View>
      <Row title={s.connectionState} testID="settings-row-state">
        <Text class={`text-[13px] ${props.state === "open" ? "text-green" : props.state === "unauthorized" ? "text-red" : "text-ink-2"}`}>
          {stateText(props.state)}
        </Text>
      </Row>
      <Row title={s.addressLabel} description={s.addressHint} stacked={props.compact}>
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
      </Row>
      <Row title={s.tokenLabel} description={s.tokenHint} stacked={props.compact} error={draft.error() ?? undefined}>
        <Input
          value={draft.token()}
          onChange={({ value }) => draft.token.set(value)}
          placeholder={s.tokenKeep}
          accessibilityLabel={s.tokenLabel}
          masked
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="off"
          onSubmit={() => void save()}
          style={field}
        />
      </Row>
      <Actions>
        <Button
          variant="primary"
          size="sm"
          label={s.save}
          leading={pendingMark(draft.busy())}
          disabled={!draft.ready() || draft.busy()}
          onPress={() => void save()}
          testID="settings-connection-save"
        />
      </Actions>
      <Row title={s.apiVersion}>
        <Text class="text-[13px] tabular-nums text-ink-2">{props.status ? String(props.status.api) : s.unknown}</Text>
      </Row>
      <Row title={s.daemonVersion}>
        <Text class="text-[13px] tabular-nums text-ink-2">{props.status?.version ?? s.unknown}</Text>
      </Row>
      <Row title={s.browserFeature}>
        <Text class="text-[13px] text-ink-2">{props.status ? (props.status.browser.enabled ? s.browserOn : s.browserOff) : s.unknown}</Text>
      </Row>
      <Row title={s.disconnect} description={s.disconnectHint}>
        <Button variant="secondary" size="sm" class="text-red" label={s.disconnect} onPress={() => props.onDisconnect()} testID="settings-disconnect" />
      </Row>
    </View>
  );
}
