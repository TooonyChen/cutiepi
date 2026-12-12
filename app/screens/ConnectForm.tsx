// The daemon's address and token: the first-run screen. The settings window's
// connection section uses the same draft (createConnectDraft).
// The token is typed masked and never shown or logged.

import { Text, View, signal } from "nsh";
import { Input } from "nsh/base";
import { Button } from "../components/Button";
import { type Connection, normalizeAddress } from "../data/api";
import { s } from "../strings";
import { shadow } from "../theme/tokens";

export type ConnectResult = { ok: true } | { ok: false; message: string };

/**
 * The state of an address-and-token form, shared by the first-run screen and the
 * settings window. With `keepToken`, an empty token field means "keep the one saved".
 */
export function createConnectDraft(options: {
  initialAddress: string;
  onConnect: (connection: Connection) => Promise<ConnectResult>;
  keepToken?: () => string;
}) {
  const address = signal(options.initialAddress);
  const token = signal("");
  const busy = signal(false);
  const error = signal<string | null>(null);
  const done = signal(false);
  const tokenToUse = () => token().trim() || options.keepToken?.() || "";
  const ready = () => normalizeAddress(address()).length > 7 && tokenToUse().length > 0 && !busy();

  const submit = async () => {
    if (!ready()) return;
    busy.set(true);
    error.set(null);
    done.set(false);
    const result = await options.onConnect({ address: normalizeAddress(address()), token: tokenToUse() });
    busy.set(false);
    if (result.ok) {
      token.set("");
      done.set(true);
    } else error.set(result.message);
  };
  return { address, token, busy, error, done, ready, submit };
}

export function ConnectForm(props: {
  initialAddress: string;
  /** Checks and saves; says why it could not. */
  onConnect: (connection: Connection) => Promise<ConnectResult>;
}) {
  const { address, token, busy, error, ready, submit } = createConnectDraft(props);

  const field = `h-10 rounded-control border border-line bg-surface px-3 text-[14px] text-ink placeholder:text-ink-3 focus:border-line-strong ${shadow.insetField}`;

  return (
    <View class={`w-full max-w-[420px] flex-col gap-5 rounded-window bg-surface p-6 ${shadow.overlay}`}>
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
      <View class="flex-row items-center justify-end gap-2">
        <Button variant="primary" size="md" label={busy() ? s.connecting : s.connect} disabled={!ready()} onPress={() => void submit()} />
      </View>
    </View>
  );
}
