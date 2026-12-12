// 渠道: the Telegram bot. Its state as the daemon reports it; the token, typed masked,
// never shown, an empty field keeping the saved one, and a way to remove it; and the chat
// it serves. Until a chat is bound, the daemon lists the chats that wrote to the bot
// (newest first, at most five) and one of them is bound here; a bound chat can be unbound.

import { Text, View, cleanup, signal } from "nsh";
import { AlertDialog } from "nsh/base";
import { SettingsGroup, SettingsRow } from "../../components/SettingsRow";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import type { DaemonSettings } from "../../data/daemonSettings";
import { shortTime } from "../../data/format";
import type { SettingsPatch, SettingsView, WaitingChat } from "../../data/types";
import { s } from "../../strings";
import { ActionRow, DaemonGate, type Outcome, fieldStyle } from "./common";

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
  const outcome = signal<Outcome>(null);
  const busy = signal<string | null>(null);
  const now = signal(Date.now());
  const tick = setInterval(() => now.set(Date.now()), 30_000);
  cleanup(() => clearInterval(tick));

  const change = async (what: string, patch: SettingsPatch): Promise<boolean> => {
    outcome.set(null);
    tokenError.set(undefined);
    chatError.set(undefined);
    busy.set(what);
    const result = await props.settings.save(patch);
    busy.set(null);
    if (result.ok) return true;
    const text = s.settingError(result.field, result.message);
    if (result.field === "telegram.token") tokenError.set(text);
    else if (result.field === "telegram.chatId") chatError.set(text);
    else outcome.set({ tone: "bad", text });
    return false;
  };

  const saveToken = async () => {
    const typed = token().trim();
    if (!typed) return;
    if (await change("token", { telegram: { token: typed } })) {
      // Sent once and not kept.
      token.set("");
      outcome.set({ tone: "quiet", text: s.saved });
    }
  };

  const removeToken = async () => {
    const answer = await AlertDialog.show({
      title: s.tgRemoveTitle,
      description: s.tgRemoveBody,
      actions: [
        { id: "cancel", label: s.cancel, role: "cancel" },
        { id: "remove", label: s.tgRemove, role: "destructive" },
      ],
    });
    if (answer.action !== "remove") return;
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
      <SettingsGroup title={s.telegramGroup} />
      <SettingsRow title={s.tgState} testID="settings-row-telegram-state">
        <Text testID="telegram-state" class={`max-w-[320px] text-right text-[13px] leading-5 ${stateTone(telegram())}`}>
          {stateText(telegram())}
        </Text>
      </SettingsRow>
      <SettingsRow title={s.tgToken} description={s.tgTokenHint} stacked={props.compact} error={tokenError()} testID="settings-row-telegram-token">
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
      </SettingsRow>
      <ActionRow outcome={outcome()} testID="telegram-outcome">
        <If when={telegram().tokenSet}>
          <Button variant="ghost" pending={busy() === "remove"} onPress={() => void removeToken()} testID="telegram-remove">
            {s.tgRemove}
          </Button>
        </If>
        <Button disabled={!token().trim()} pending={busy() === "token"} onPress={() => void saveToken()} testID="telegram-save">
          {s.save}
        </Button>
      </ActionRow>
      <If
        when={telegram().chatId !== null}
        else={
          <SettingsRow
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
                <View role="list" class="gap-1">
                  <Each of={telegram().waiting} key={(chat: WaitingChat) => String(chat.chatId)}>
                    {(chat) => (
                      <View testID={`waiting-${chat().chatId}`} class="flex-row items-center gap-3 rounded-control bg-hover px-3 py-2.5">
                        <View class="min-w-0 flex-1">
                          <Text class="truncate text-[13.5px] text-ink">{chat().name}</Text>
                          <Text class="text-[12px] text-ink-3">{s.tgWrote(shortTime(chat().at, now()))}</Text>
                        </View>
                        <Button
                          size="sm"
                          variant="outline"
                          pending={busy() === `bind-${chat().chatId}`}
                          onPress={() => void change(`bind-${chat().chatId}`, { telegram: { chatId: chat().chatId } })}
                          accessibilityLabel={`${s.tgBind} ${chat().name}`}
                          testID={`bind-${chat().chatId}`}
                        >
                          {s.tgBind}
                        </Button>
                      </View>
                    )}
                  </Each>
                </View>
              </If>
            </If>
          </SettingsRow>
        }
      >
        <SettingsRow title={s.tgChat} description={s.tgBoundHint} stacked={props.compact} error={chatError()} testID="settings-row-telegram-chat">
          <View class="flex-row items-center gap-3">
            <Text testID="telegram-bound" class="text-[13px] text-ink-2">
              {boundName()}
            </Text>
            <Button size="sm" variant="outline" pending={busy() === "unbind"} onPress={() => void change("unbind", { telegram: { chatId: null } })} testID="telegram-unbind">
              {s.tgUnbind}
            </Button>
          </View>
        </SettingsRow>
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
