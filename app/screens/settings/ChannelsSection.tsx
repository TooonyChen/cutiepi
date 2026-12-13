// 渠道: the Telegram bot. Its state as the daemon reports it; the token, typed masked,
// never shown, an empty field keeping the saved one, and a way to remove it; and the chat
// it serves. Until a chat is bound, the daemon lists the chats that wrote to the bot
// (newest first, at most five) and one of them is bound here; a bound chat can be unbound.
// Removing the token asks first, with shadcn-nsh's AlertDialog.

import { Text, View, cleanup, signal } from "nsh";
import { Button } from "../../components/Button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "../../components/ui/alert-dialog";
import { Input } from "../../components/ui/input";
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemTitle } from "../../components/ui/item";
import type { DaemonSettings } from "../../data/daemonSettings";
import { shortTime } from "../../data/format";
import type { SettingsPatch, SettingsView, WaitingChat } from "../../data/types";
import { s } from "../../strings";
import { Actions, DaemonGate, Group, notify, pendingMark, Row, fieldStyle } from "./common";

type Telegram = SettingsView["telegram"];

function stateText(telegram: Telegram): string {
  switch (telegram.state) {
    case "starting":
      return s.tgStarting;
    case "running":
      return telegram.bot ? s.tgRunningAs(telegram.bot) : s.tgRunning;
    case "error":
      return s.tgError(telegram.error ?? "");
    default:
      return s.tgOff;
  }
}

function stateTone(telegram: Telegram): string {
  if (telegram.state === "running") return "text-green";
  if (telegram.state === "error") return "text-red";
  return "text-ink-2";
}

function TelegramGroup(props: { settings: DaemonSettings; view: () => SettingsView; compact?: boolean }) {
  const telegram = () => props.view().telegram;
  const token = signal("");
  const tokenError = signal<string | undefined>(undefined);
  const chatError = signal<string | undefined>(undefined);
  /** The question before the token is removed is open. */
  const confirming = signal(false);
  const busy = signal<string | null>(null);
  const now = signal(Date.now());
  const tick = setInterval(() => now.set(Date.now()), 30_000);
  cleanup(() => clearInterval(tick));

  const change = async (what: string, patch: SettingsPatch): Promise<boolean> => {
    tokenError.set(undefined);
    chatError.set(undefined);
    busy.set(what);
    const result = await props.settings.save(patch);
    busy.set(null);
    if (result.ok) return true;
    const text = s.settingError(result.field, result.message);
    if (result.field === "telegram.token") tokenError.set(text);
    else if (result.field === "telegram.chatId") chatError.set(text);
    else notify("telegram", { tone: "bad", text });
    return false;
  };

  const saveToken = async () => {
    const typed = token().trim();
    if (!typed) return;
    if (await change("token", { telegram: { token: typed } })) {
      // Sent once and not kept.
      token.set("");
      notify("telegram", { tone: "quiet", text: s.saved });
    }
  };

  const removeToken = async () => {
    token.set("");
    await change("remove", { telegram: { token: null } });
  };

  const boundName = () => {
    const id = telegram().chatId;
    if (id === null) return "";
    const name = props.settings.chatName(id);
    return name ? `${name} (${id})` : s.tgChatNumber(id);
  };

  return (
    <View testID="settings-telegram">
      <Group title={s.telegramGroup} />
      <Row title={s.tgState} testID="settings-row-telegram-state">
        <Text testID="telegram-state" class={`max-w-[320px] text-right text-[13px] leading-5 ${stateTone(telegram())}`}>
          {stateText(telegram())}
        </Text>
      </Row>
      <Row title={s.tgToken} description={s.tgTokenHint} stacked={props.compact} error={tokenError()} testID="settings-row-telegram-token">
        <Input
          value={token()}
          onChange={({ value }) => {
            token.set(value);
            tokenError.set(undefined);
          }}
          placeholder={telegram().tokenSet ? s.tokenKeep : s.tgTokenPlaceholder}
          accessibilityLabel={s.tgToken}
          testID="telegram-token"
          invalid={!!tokenError()}
          masked
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="off"
          onSubmit={() => void saveToken()}
          style={fieldStyle(props.compact)}
        />
      </Row>
      <Actions>
        <If when={telegram().tokenSet}>
          <Button
            variant="quiet"
            size="sm"
            label={s.tgRemove}
            leading={pendingMark(busy() === "remove")}
            disabled={busy() === "remove"}
            onPress={() => confirming.set(true)}
            testID="telegram-remove"
          />
        </If>
        <Button
          variant="primary"
          size="sm"
          label={s.save}
          leading={pendingMark(busy() === "token")}
          disabled={!token().trim() || busy() === "token"}
          onPress={() => void saveToken()}
          testID="telegram-save"
        />
      </Actions>
      <AlertDialog
        open={confirming()}
        onOpenChange={(open) => confirming.set(open)}
        onAction={({ action }) => {
          if (action === "remove") void removeToken();
        }}
      >
        <AlertDialogContent>
          <AlertDialogTitle>{s.tgRemoveTitle}</AlertDialogTitle>
          <AlertDialogDescription>{s.tgRemoveBody}</AlertDialogDescription>
          <AlertDialogCancel>{s.cancel}</AlertDialogCancel>
          <AlertDialogAction id="remove" role="destructive">
            {s.tgRemove}
          </AlertDialogAction>
        </AlertDialogContent>
      </AlertDialog>
      <If
        when={telegram().chatId !== null}
        else={
          <Row
            title={s.tgChat}
            description={telegram().tokenSet ? (telegram().bot ? s.tgWaitingHintBot(telegram().bot ?? "") : s.tgWaitingHint) : s.tgNeedToken}
            stacked
            error={chatError()}
            testID="settings-row-telegram-chat"
          >
            <If when={telegram().tokenSet}>
              <If
                when={telegram().waiting.length > 0}
                else={<Text class="text-[13px] text-ink-3">{s.tgNoWaiting}</Text>}
              >
                <ItemGroup class="gap-1">
                  <Each of={telegram().waiting} key={(chat: WaitingChat) => String(chat.chatId)}>
                    {(chat) => (
                      <Item variant="muted" size="sm" testID={`waiting-${chat().chatId}`}>
                        <ItemContent>
                          <ItemTitle>{chat().name}</ItemTitle>
                          <ItemDescription>{s.tgWrote(shortTime(chat().at, now()))}</ItemDescription>
                        </ItemContent>
                        <ItemActions>
                          <Button
                            size="sm"
                            variant="secondary"
                            label={s.tgBind}
                            leading={pendingMark(busy() === `bind-${chat().chatId}`)}
                            onPress={() => void change(`bind-${chat().chatId}`, { telegram: { chatId: chat().chatId } })}
                            accessibilityLabel={`${s.tgBind} ${chat().name}`}
                            testID={`bind-${chat().chatId}`}
                          />
                        </ItemActions>
                      </Item>
                    )}
                  </Each>
                </ItemGroup>
              </If>
            </If>
          </Row>
        }
      >
        <Row title={s.tgChat} description={s.tgBoundHint} stacked={props.compact} error={chatError()} testID="settings-row-telegram-chat">
          <View class="flex-row items-center gap-3">
            <Text testID="telegram-bound" class="text-[13px] text-ink-2">
              {boundName()}
            </Text>
            <Button
              size="sm"
              variant="secondary"
              label={s.tgUnbind}
              leading={pendingMark(busy() === "unbind")}
              onPress={() => void change("unbind", { telegram: { chatId: null } })}
              testID="telegram-unbind"
            />
          </View>
        </Row>
      </If>
    </View>
  );
}

export function ChannelsSection(props: { settings: DaemonSettings; compact?: boolean }) {
  return (
    <DaemonGate settings={props.settings}>
      {(view) => <TelegramGroup settings={props.settings} view={view} compact={props.compact} />}
    </DaemonGate>
  );
}
