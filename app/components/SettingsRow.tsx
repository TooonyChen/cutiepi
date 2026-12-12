// A row of a settings section: a title and a one-line description on the left, the
// control on the right, and an error under them when the value was refused. On a narrow
// window the control goes under the text. SettingsGroup is the sub-heading between
// groups of rows; rows are separated by hairlines.

import type { JSX } from "nsh";
import { Text, View } from "nsh";

export type SettingsRowProps = {
  title: string;
  description?: string;
  /** Shown in red under the row: why the value was refused. */
  error?: string;
  /** The control: a field, a switch, a segmented choice, a button. */
  children?: JSX.Element;
  /** Stack the control under the text (narrow windows, wide controls). */
  stacked?: boolean;
  testID?: string;
};

export function SettingsRow(props: SettingsRowProps) {
  return (
    <View testID={props.testID} class="gap-1.5 border-b border-line py-3.5">
      <View class={props.stacked ? "gap-2.5" : "flex-row items-center gap-6"}>
        <View class={props.stacked ? "" : "min-w-0 flex-1"}>
          <Text class="text-[13.5px] font-medium leading-5 text-ink">{props.title}</Text>
          <If when={props.description}>
            <Text class="text-[12.5px] leading-[18px] text-ink-3">{props.description}</Text>
          </If>
        </View>
        <View class={props.stacked ? "" : "shrink-0"}>{props.children}</View>
      </View>
      <If when={props.error}>
        <Text role="alert" class="text-[12.5px] leading-[18px] text-red">
          {props.error}
        </Text>
      </If>
    </View>
  );
}

export function SettingsGroup(props: { title: string }) {
  return (
    <Text role="header" class="pb-1 pt-5 text-[12px] font-medium uppercase tracking-wide text-ink-3">
      {props.title}
    </Text>
  );
}
