// The daemon's address and token: the first-run screen, and the settings page.
// The token is typed masked and never shown or logged.

import { Text, View, signal } from "nsh";
import { Input } from "nsh/base";
import { Button } from "../components/Button";
import { type Connection, normalizeAddress } from "../data/api";
import { s } from "../strings";
import { shadow } from "../theme/tokens";

export type ConnectResult = { ok: true } | { ok: false; message: string };

export function ConnectForm(props: {
  initialAddress: string;
  /** Checks and saves; says why it could not. */
  onConnect: (connection: Connection) => Promise<ConnectResult>;
  onCancel?: () => void;
  onForget?: () => void;
  /** Shown as a page of the main window rather than on its own. */
  embedded?: boolean;
}) {
  const address = signal(props.initialAddress);
  const token = signal("");
  const busy = signal(false);
  const error = signal<string | null>(null);
  const ready = () => normalizeAddress(address()).length > 7 && token().trim().length > 0 && !busy();

  const submit = async () => {
    if (!ready()) return;
    busy.set(true);
    error.set(null);
    const result = await props.onConnect({ address: normalizeAddress(address()), token: token().trim() });
    busy.set(false);
    if (!result.ok) error.set(result.message);
  };

  const field = `h-10 rounded-control border border-line bg-surface px-3 text-[14px] text-ink placeholder:text-ink-3 focus:border-line-strong ${shadow.insetField}`;

  return (
    <View class={`w-full max-w-[420px] flex-col gap-5 ${props.embedded ? "" : `rounded-window bg-surface p-6 ${shadow.overlay}`}`}>
      <View class="flex-col gap-1.5">
        <Text class="text-[18px] font-semibold tracking-[-0.02em] text-ink">{s.connectTitle}</Text>
        <Text class="text-[13px] leading-[20px] text-ink-2">{s.connectIntro}</Text>
      </View>
      <View class="flex-col gap-1.5">
        <Text class="text-[12.5px] font-medium text-ink-2">{s.addressLabel}</Text>
        <Input
          value={address()}
          onChange={({ value }) => address.set(value)}
          placeholder={s.addressPlaceholder}
          accessibilityLabel={s.addressLabel}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          class={field}
        />
      </View>
      <View class="flex-col gap-1.5">
        <Text class="text-[12.5px] font-medium text-ink-2">{s.tokenLabel}</Text>
        <Input
          value={token()}
          onChange={({ value }) => token.set(value)}
          placeholder={s.tokenPlaceholder}
          accessibilityLabel={s.tokenLabel}
          masked
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="off"
          returnKeyType="go"
          onSubmit={() => void submit()}
          class={field}
        />
      </View>
      {error() ? <Text class="text-[12.5px] leading-[19px] text-red">{error() ?? ""}</Text> : null}
      <View class="flex-row items-center justify-between gap-2">
        {props.onForget ? (
          <Button variant="quiet" size="sm" label={s.forget} class="text-red" onPress={() => props.onForget?.()} />
        ) : (
          <View />
        )}
        <View class="flex-row gap-2">
          {props.onCancel ? <Button variant="ghost" size="md" label={s.cancel} onPress={() => props.onCancel?.()} /> : null}
          <Button
            variant="primary"
            size="md"
            label={busy() ? s.connecting : props.embedded ? s.save : s.connect}
            disabled={!ready()}
            onPress={() => void submit()}
          />
        </View>
      </View>
    </View>
  );
}
