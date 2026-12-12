// Ported to NSH from Beautiful UI (MIT, (c) 2026 Shane Levine).
// The app shell of the Beautiful UI demo app: the sidebar on the canvas, the
// main window and an optional side panel. The demo's tab strip is replaced by
// a plain header built like the side panel's (a name, a status text and icon
// buttons), because the app holds one continuous conversation. Below 1024pt
// (Tailwind's lg) the sidebar and the side panel are hidden and only the main
// window shows, as in the original.

import type { JSX } from "nsh";
import { Text, View, windowSize } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "./Icon";
import type { GlyphName } from "./icons";

export type ShellAction = {
  key: string;
  glyph: GlyphName;
  label: string;
  /** Shown as on (the pane it opens is open). */
  active?: boolean;
};

export type AppShellProps = {
  sidebar?: JSX.Element;
  /** The assistant's name, on the left of the main window's header. */
  title: string;
  /** A short status next to the name ("Working on 2 tasks"). */
  status?: string;
  /** Icon buttons on the right of the header. */
  actions?: ShellAction[];
  onAction?: (key: string) => void;
  /** The main window's content, under the header. */
  children?: JSX.Element;
  /** A SidePanel. */
  panel?: JSX.Element;
  /** Force the narrow layout (or the wide one); by default it follows the window. */
  compact?: boolean;
  class?: string;
};

export function AppShell(props: AppShellProps) {
  const compact = () => props.compact ?? windowSize().width < 1024;
  return (
    <View class={`min-h-0 flex-1 flex-row bg-canvas p-2.5 text-ink ${compact() || !props.sidebar ? "" : "pl-0"} ${props.class ?? ""}`}>
      {!compact() && props.sidebar ? <View class="h-full shrink-0">{props.sidebar}</View> : null}
      <View class="min-h-0 min-w-0 flex-1 flex-row gap-2.5">
        <View class="min-w-0 flex-1 flex-col overflow-hidden rounded-[14px] border border-line bg-page">
          <View class="h-11 shrink-0 flex-row items-center justify-between gap-3 border-b border-line px-3 sm:pl-4">
            <View class="min-w-0 flex-1 flex-row items-baseline gap-2">
              <Text class="shrink-0 text-[13px] font-semibold text-ink">{props.title}</Text>
              {props.status ? <Text class="min-w-0 truncate text-[12px] text-ink-3">{props.status}</Text> : null}
            </View>
            <View class="flex-row items-center gap-0.5 text-ink-3">
              {(props.actions ?? []).map((a) => (
                <Button
                  onPress={() => props.onAction?.(a.key)}
                  accessibilityLabel={a.label}
                  selected={a.active ?? false}
                  class={`size-7 items-center justify-center rounded-[7px] transition-colors duration-100 hover:bg-hover hover:text-ink ${
                    a.active ? "bg-hover-2 text-ink" : ""
                  }`}
                >
                  <Icon glyph={a.glyph} size={15} strokeWidth={1.8} />
                </Button>
              ))}
            </View>
          </View>
          <View class="min-h-0 flex-1 flex-col">{props.children}</View>
        </View>
        {!compact() && props.panel ? props.panel : null}
      </View>
    </View>
  );
}
