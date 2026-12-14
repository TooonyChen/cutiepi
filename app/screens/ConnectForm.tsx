// The daemon's address and token: the first-run screen. The settings window's
// connection section uses the same draft (createConnectDraft).
// The token is typed masked and never shown or logged.

import { signal } from "nsh";
import { Button } from "../components/Button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "../components/ui/card";
import { Field, FieldError, FieldGroup, FieldLabel } from "../components/ui/field";
import { Input } from "../components/ui/input";
import { Spinner } from "../components/ui/spinner";
import { colors } from "../lib/ui/theme";
import { type Connection, normalizeAddress } from "../data/api";
import type { ConnectResult } from "../data/settings";
import { s } from "../strings";

export type { ConnectResult } from "../data/settings";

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
    } else if ("message" in result) error.set(result.message);
  };
  return { address, token, busy, error, done, ready, submit };
}

/** The first-run form: shadcn-nsh's Card with two Fields (Input in each), and a Beautiful UI Button. */
export function ConnectForm(props: {
  initialAddress: string;
  /** Checks and saves; says why it could not. */
  onConnect: (connection: Connection) => Promise<ConnectResult>;
}) {
  const { address, token, busy, error, ready, submit } = createConnectDraft(props);

  return (
    <Card class="w-full max-w-[420px]" testID="connect-card">
      <CardHeader>
        <CardTitle>{s.connectTitle}</CardTitle>
        <CardDescription>{s.connectIntro}</CardDescription>
      </CardHeader>
      <CardContent>
        <FieldGroup>
          <Field>
            <FieldLabel>{s.addressLabel}</FieldLabel>
            <Input
              value={address()}
              onChange={({ value }) => address.set(value)}
              placeholder={s.addressPlaceholder}
              accessibilityLabel={s.addressLabel}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
            />
          </Field>
          <Field invalid={!!error()}>
            <FieldLabel>{s.tokenLabel}</FieldLabel>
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
            />
            <If when={error()}>
              <FieldError errors={[{ message: error() ?? "" }]} />
            </If>
          </Field>
        </FieldGroup>
      </CardContent>
      <CardFooter class="justify-end">
        <Button
          variant="primary"
          size="md"
          label={busy() ? s.connecting : s.connect}
          leading={busy() ? <Spinner size="sm" tint={colors.background} /> : undefined}
          disabled={!ready() || busy()}
          onPress={() => void submit()}
        />
      </CardFooter>
    </Card>
  );
}
