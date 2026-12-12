// The sidebar's account row and its menu: the daemon's address, 设置 (with its shortcut
// where there is a keyboard) and 断开连接, which asks once and then forgets the connection.

import type { JSX } from "nsh";
import { Text, View, keymap, platform } from "nsh";
import { AlertDialog } from "nsh/base";
import { AccountRow } from "../components/AccountRow";
import { Icon } from "../components/Icon";
import type { GlyphName } from "../components/icons";
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuShortcut, MenuTrigger, menuItemLabel } from "../components/ui/menu";
import { s } from "../strings";

/** The shortcut that opens settings. */
export const SETTINGS_KEYS = "mod+,";

/** host:port of an address, for the account row's second line. */
export function hostOf(address: string): string {
  try {
    return new URL(address).host;
  } catch {
    return address;
  }
}

/** Asks once, then forgets the connection. Resolves whether it did. */
export async function confirmDisconnect(onForget: () => void): Promise<boolean> {
  const answer = await AlertDialog.show({
    title: s.disconnectTitle,
    description: s.disconnectBody,
    actions: [
      { id: "cancel", label: s.cancel, role: "cancel" },
      { id: "disconnect", label: s.disconnect, role: "destructive" },
    ],
  });
  if (answer.action !== "disconnect") return false;
  onForget();
  return true;
}

/** A menu row's content: an icon, the label and, at the end, a shortcut. */
function row(glyph: GlyphName, label: string, shortcut?: string): JSX.Element {
  return (
    <View class="min-w-0 flex-1 flex-row items-center gap-2.5">
      <View class="opacity-80">
        <Icon glyph={glyph} size={15} strokeWidth={1.8} />
      </View>
      <Text class="min-w-0 flex-1" style={menuItemLabel()}>
        {label}
      </Text>
      {shortcut ? <MenuShortcut>{shortcut}</MenuShortcut> : null}
    </View>
  );
}

export function AccountMenu(props: {
  name: string;
  /** The daemon's address; empty when there is none. */
  address: string;
  connected: boolean;
  collapsed?: boolean;
  onSettings: () => void;
  onForget: () => void;
}) {
  // A keyboard to press it on: desktops and browsers. Elsewhere there is no hint.
  const hasKeyboard = platform.desktop;
  const detail = () => (props.connected && props.address ? hostOf(props.address) : s.notConnected);
  return (
    <Menu>
      <MenuTrigger>
        <AccountRow name={props.name} detail={detail()} collapsed={props.collapsed} accessibilityLabel={s.accountMenu} testID="account-row" />
      </MenuTrigger>
      <MenuContent side="top" align="start" minWidth={220}>
        <MenuLabel>{props.address || s.notConnected}</MenuLabel>
        <MenuItem onSelect={() => props.onSettings()} testID="menu-account-settings" accessibilityLabel={s.settings}>
          {row("gear", s.settings, hasKeyboard ? keymap.label(SETTINGS_KEYS) : undefined)}
        </MenuItem>
        <MenuSeparator />
        <MenuItem destructive onSelect={() => void confirmDisconnect(props.onForget)} testID="menu-account-disconnect" accessibilityLabel={s.disconnect}>
          {row("signOut", s.disconnect)}
        </MenuItem>
      </MenuContent>
    </Menu>
  );
}
