// The sidebar's account row: an avatar with the name's first character, the name, a
// muted second line and a chevron. It is a look only: put it in a menu's trigger.
// Collapsed, only the avatar shows.

import { Text, View } from "nsh";
import { Avatar } from "./ui/avatar";
import { Icon } from "./Icon";

export type AccountRowProps = {
  name: string;
  /** The muted line under the name (a host, or "not connected"). */
  detail: string;
  /** The sidebar is collapsed: the avatar alone. */
  collapsed?: boolean;
  /** Names the row for assistive technologies; the name and the detail when left out. */
  accessibilityLabel?: string;
  testID?: string;
};

export function AccountRow(props: AccountRowProps) {
  return (
    <View
      role="button"
      testID={props.testID}
      accessibilityLabel={props.accessibilityLabel ?? `${props.name}, ${props.detail}`}
      class="h-11 w-full flex-row items-center gap-2.5 rounded-control px-1.5 transition-colors duration-150 hover:bg-hover"
    >
      <Avatar name={props.name} style={{ width: 28, height: 28 }} accessibilityElementsHidden />
      <If when={!props.collapsed}>
        <View class="min-w-0 flex-1">
          <Text class="truncate text-[13px] font-medium leading-[17px] text-ink">{props.name}</Text>
          <Text class="truncate text-[11.5px] leading-[15px] text-ink-3">{props.detail}</Text>
        </View>
        <View class="text-ink-3">
          <Icon glyph="chevronUp" size={14} strokeWidth={2} />
        </View>
      </If>
    </View>
  );
}
