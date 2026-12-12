// A settings window over the dimmed app, built on shadcn-nsh's Dialog: a title bar with a
// close button; on the left the sections in groups (icon and label, the current one
// highlighted); on the right the section's title and its rows. On a narrow window it fills
// the screen and shows the sections as a list first, then one section with a back button.
// Escape closes it (the Dialog's own).

import type { JSX } from "nsh";
import { Scroll, Text, View, windowSize } from "nsh";
import { Button as BaseButton } from "nsh/base";
import { Dialog, DialogContent } from "./ui/dialog";
import { Icon } from "./Icon";
import type { GlyphName } from "./icons";

export type SettingsSection = {
  key: string;
  label: string;
  glyph: GlyphName;
  /** Sections with the same group are listed together under its heading. */
  group?: string;
};

export type SettingsWindowProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  sections: SettingsSection[];
  /** The section shown. On a narrow window, null shows the list of sections. */
  active: string | null;
  onSelect: (key: string | null) => void;
  /** The active section's rows. */
  children?: JSX.Element;
  /** Fill the screen with a list first (default: window narrower than 720). */
  compact?: boolean;
  labels: { close: string; back: string; sections: string };
  testID?: string;
};

const WIDE_WIDTH = 860;

export function SettingsWindow(props: SettingsWindowProps) {
  const compact = () => props.compact ?? windowSize().width < 720;
  const current = () => props.sections.find((section) => section.key === props.active) ?? null;
  const groups = () => {
    const out: Array<{ name: string; sections: SettingsSection[] }> = [];
    for (const section of props.sections) {
      const name = section.group ?? "";
      const last = out[out.length - 1];
      if (last && last.name === name) last.sections.push(section);
      else out.push({ name, sections: [section] });
    }
    return out;
  };

  const iconButton = (glyph: GlyphName, label: string, onPress: () => void, testID: string) => (
    <BaseButton
      onPress={onPress}
      accessibilityLabel={label}
      testID={testID}
      class="size-8 items-center justify-center rounded-control text-ink-2 transition-colors duration-150 hover:bg-hover hover:text-ink"
    >
      <Icon glyph={glyph} size={16} strokeWidth={2} />
    </BaseButton>
  );

  const list = () => (
    <View role="list" accessibilityLabel={props.labels.sections} class="gap-0.5">
      <Each of={groups()} key={(g: { name: string; sections: SettingsSection[] }) => g.name}>
        {(group) => (
          <View class="gap-0.5">
            <If when={group().name}>
              <Text class="px-2.5 pb-1 pt-3 text-[11.5px] font-medium text-ink-3">{group().name}</Text>
            </If>
            <Each of={group().sections} key={(s: SettingsSection) => s.key}>
              {(section) => (
                <BaseButton
                  onPress={() => props.onSelect(section().key)}
                  testID={`settings-section-${section().key}`}
                  selected={!compact() && section().key === props.active}
                  accessibilityLabel={section().label}
                  class={`flex-row items-center gap-2.5 rounded-control px-2.5 transition-colors duration-150 ${
                    compact() ? "h-12 border-b border-line" : "h-9"
                  } ${!compact() && section().key === props.active ? "bg-hover-2 text-ink" : "text-ink-2 hover:bg-hover hover:text-ink"}`}
                >
                  <Icon glyph={section().glyph} size={16} strokeWidth={1.8} />
                  <Text class={`min-w-0 flex-1 truncate ${compact() ? "text-[15px] text-ink" : "text-[13.5px]"}`}>{section().label}</Text>
                  <If when={compact()}>
                    <View class="text-ink-3">
                      <Icon glyph="chevronRight" size={14} strokeWidth={2} />
                    </View>
                  </If>
                </BaseButton>
              )}
            </Each>
          </View>
        )}
      </Each>
    </View>
  );

  const body = () => (
    <Scroll class="min-h-0 flex-1" contentClass={compact() ? "px-4 pb-8" : "px-8 pb-8"}>
      <If when={!compact()}>
        <Text role="header" class="pb-2 pt-6 text-[18px] font-semibold text-ink">
          {current()?.label ?? ""}
        </Text>
      </If>
      {props.children}
    </Scroll>
  );

  return (
    <Dialog open={props.open} onOpenChange={(open) => props.onOpenChange(open)}>
      <DialogContent
        scroll={false}
        width={compact() ? windowSize().width : WIDE_WIDTH}
        style={
          compact()
            ? { width: windowSize().width, maxWidth: windowSize().width, height: windowSize().height, maxHeight: windowSize().height, margin: 0, padding: 0, borderRadius: 0, borderWidth: 0, gap: 0 }
            : { height: Math.min(640, Math.round(windowSize().height * 0.86)), padding: 0, gap: 0 }
        }
        accessibilityLabel={props.title}
        testID={props.testID}
      >
        <View class="h-14 flex-row items-center gap-2 border-b border-line px-3">
          <If when={compact() && current()}>{iconButton("chevronLeft", props.labels.back, () => props.onSelect(null), "settings-back")}</If>
          <Text role="header" class={`min-w-0 flex-1 truncate text-[15px] font-semibold text-ink ${compact() && current() ? "" : "pl-2"}`}>
            {compact() && current() ? (current()?.label ?? "") : props.title}
          </Text>
          {iconButton("x", props.labels.close, () => props.onOpenChange(false), "settings-close")}
        </View>
        <If
          when={compact()}
          else={
            <View class="min-h-0 flex-1 flex-row">
              <View class="w-[220px] border-r border-line px-2 py-2">{list()}</View>
              <View class="min-w-0 flex-1">{body()}</View>
            </View>
          }
        >
          <If when={current()} else={<View class="flex-1 px-2">{list()}</View>}>
            {body()}
          </If>
        </If>
      </DialogContent>
    </Dialog>
  );
}
