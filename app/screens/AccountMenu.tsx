// The sidebar's account row and its menu: the daemon's address, 设置 (with its shortcut
// where there is a keyboard) and 断开连接, which asks once and then forgets the connection.
// The row is shadcn-nsh's Item with its Avatar, inside the Menu's trigger; the question is
// shadcn-nsh's AlertDialog (DisconnectConfirm, shared with 设置 > 连接).

import type { JSX } from "nsh";
import { Text, View, keymap, platform } from "nsh";
import { Icon } from "../components/Icon";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "../components/ui/alert-dialog";
import { Avatar } from "../components/ui/avatar";
import { Item, ItemActions, ItemContent, ItemDescription, ItemMedia, ItemTitle } from "../components/ui/item";
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuShortcut, MenuTrigger, menuItemGlyph, menuItemLabel } from "../components/ui/menu";
import { glyphs } from "../components/icons";
import { Icon as MenuIcon } from "../lib/ui/icons";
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

/** The question before the connection is forgotten. `onConfirm` runs only on a yes. */
export function DisconnectConfirm(props: { open: boolean; onOpenChange: (open: boolean) => void; onConfirm: () => void }) {
  return (
    <AlertDialog
      open={props.open}
      onOpenChange={(open) => props.onOpenChange(open)}
      onAction={({ action }) => {
        if (action === "disconnect") props.onConfirm();
      }}
    >
      <AlertDialogContent>
        <AlertDialogTitle>{s.disconnectTitle}</AlertDialogTitle>
        <AlertDialogDescription>{s.disconnectBody}</AlertDialogDescription>
        <AlertDialogCancel>{s.cancel}</AlertDialogCancel>
        <AlertDialogAction id="disconnect" role="destructive">
          {s.disconnect}
        </AlertDialogAction>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/**
 * 设置 with its shortcut. MenuItem draws its `icon` only beside a plain string label, and a
 * shortcut is custom children, so this row lays out the same parts MenuItem draws itself:
 * shadcn-nsh's Icon in the menu's glyph look, the label, and MenuShortcut.
 */
function settingsWithShortcut(shortcut: string): JSX.Element {
  return (
    <View class="min-w-0 flex-1 flex-row items-center gap-2.5">
      <MenuIcon icon={glyphs.gear} {...menuItemGlyph()} />
      <Text class="min-w-0 flex-1" style={menuItemLabel()}>
        {s.settings}
      </Text>
      <MenuShortcut>{shortcut}</MenuShortcut>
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
  /** 断开连接 was chosen: ask (DisconnectConfirm). */
  onDisconnect: () => void;
}) {
  // A keyboard to press it on: desktops and browsers. Elsewhere there is no hint.
  const hasKeyboard = platform.desktop;
  const detail = () => (props.connected && props.address ? hostOf(props.address) : s.notConnected);
  return (
    <Menu>
      <MenuTrigger>
        <View role="button" accessibilityLabel={s.accountMenu} testID="account-row" class="w-full rounded-control">
          <Item size="sm" selectable={false} class="h-11" style={{ paddingLeft: 6, paddingRight: 6, gap: 10 }}>
            <ItemMedia>
              <Avatar name={props.name} style={{ width: 28, height: 28 }} accessibilityElementsHidden />
            </ItemMedia>
            <If when={!props.collapsed}>
              <ItemContent>
                <ItemTitle>{props.name}</ItemTitle>
                <ItemDescription>{detail()}</ItemDescription>
              </ItemContent>
              <ItemActions>
                <View class="text-ink-3">
                  <Icon glyph="chevronUp" size={14} />
                </View>
              </ItemActions>
            </If>
          </Item>
        </View>
      </MenuTrigger>
      <MenuContent side="top" align="start" minWidth={220}>
        <MenuLabel>{props.address || s.notConnected}</MenuLabel>
        <MenuItem
          onSelect={() => props.onSettings()}
          testID="menu-account-settings"
          accessibilityLabel={s.settings}
          {...(hasKeyboard ? {} : { icon: glyphs.gear })}
        >
          {hasKeyboard ? settingsWithShortcut(keymap.label(SETTINGS_KEYS)) : s.settings}
        </MenuItem>
        <MenuSeparator />
        <MenuItem destructive icon={glyphs.signOut} onSelect={() => props.onDisconnect()} testID="menu-account-disconnect">
          {s.disconnect}
        </MenuItem>
      </MenuContent>
    </Menu>
  );
}
