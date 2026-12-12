// Ported to NSH from Beautiful UI (MIT, (c) 2026 Shane Levine).
// The right-hand panel of the Beautiful UI demo app: a window with a header
// (a title, and optionally back and forward arrows, a menu and a close
// button) over scrolling content.

import type { JSX } from "nsh";
import { Scroll, Text, View, createMotion } from "nsh";
import { Button } from "nsh/base";
import { fadeIn } from "../theme/motion";
import { Icon } from "./Icon";
import type { GlyphName } from "./icons";

export type SidePanelProps = {
  title: string;
  children?: JSX.Element;
  /** Width in points (360 in the demo app, 400 for the chat beside a table). */
  width?: number;
  /** Show back, forward, menu and close in the header. */
  controls?: boolean;
  onBack?: () => void;
  onForward?: () => void;
  onMenu?: () => void;
  onClose?: () => void;
  /** Content scrolls with 16pt padding; turn off for content with its own
   * layout, such as a conversation. */
  padded?: boolean;
};

function HeaderButton(props: { glyph: GlyphName; label: string; onPress?: () => void }) {
  return (
    <Button
      onPress={() => props.onPress?.()}
      accessibilityLabel={props.label}
      class="size-6 items-center justify-center rounded-[6px] transition-colors duration-100 hover:bg-hover hover:text-ink"
    >
      <Icon glyph={props.glyph} size={14} strokeWidth={2} />
    </Button>
  );
}

export function SidePanel(props: SidePanelProps) {
  const m = createMotion({ enter: fadeIn({ duration: 300 }) });
  return (
    <View
      role="region"
      accessibilityLabel={props.title}
      class="shrink-0 flex-col overflow-hidden rounded-[14px] border border-line bg-page"
      style={{ width: props.width ?? 360, ...m.style }}
    >
      <View class="h-11 shrink-0 flex-row items-center justify-between border-b border-line px-3 sm:pl-4">
        <Text class="text-[13px] font-semibold text-ink">{props.title}</Text>
        {props.controls ? (
          <View class="flex-row items-center gap-0.5 text-ink-3">
            <HeaderButton glyph="chevronLeft" label="Previous" onPress={props.onBack} />
            <HeaderButton glyph="chevronRight" label="Next" onPress={props.onForward} />
            <HeaderButton glyph="ellipsis" label="Pane options" onPress={props.onMenu} />
            <HeaderButton glyph="x" label="Close pane" onPress={props.onClose} />
          </View>
        ) : null}
      </View>
      {props.padded === false ? (
        props.children
      ) : (
        <Scroll class="min-h-0 flex-1" contentClass="gap-6 p-4">
          {props.children}
        </Scroll>
      )}
    </View>
  );
}
