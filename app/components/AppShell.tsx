// Ported to NSH from Beautiful UI (MIT, (c) 2026 Shane Levine).
// The app shell of the Beautiful UI demo app: the sidebar on the canvas and
// the main window with a plain header (a name, a status text and icon
// buttons). The demo's tab strip and side panel are gone: cutiepi has one
// conversation, and everything else is a page of the main window. Below
// 1024pt (Tailwind's lg) there is no window inside the window: the main
// content is the whole screen, and a menu button in the header opens the
// sidebar as a drawer.

import type { JSX } from "nsh";
import { Text, View, createMotion, effect, signal, windowSize } from "nsh";
import { Button } from "nsh/base";
import { ease } from "../theme/tokens";
import { Icon } from "./Icon";
import type { GlyphName } from "./icons";

export type ShellAction = {
  key: string;
  glyph: GlyphName;
  label: string;
  /** Shown as on. */
  active?: boolean;
  /** Wraps the button's look in something that takes the press itself (a menu's trigger). */
  render?: (look: JSX.Element) => JSX.Element;
};

export type AppShellProps = {
  /** The sidebar; on a narrow window it becomes a drawer. */
  sidebar?: JSX.Element;
  /** The assistant's name, on the left of the header. */
  title: string;
  /** A short status next to the name. */
  status?: string;
  /** Icon buttons on the right of the header. */
  actions?: ShellAction[];
  onAction?: (key: string) => void;
  /** The main window's content, under the header. */
  children?: JSX.Element;
  /** Force the narrow layout (or the wide one); by default it follows the window. */
  compact?: boolean;
  /** Controlled drawer (narrow layout); leave out to keep it inside. */
  drawerOpen?: boolean;
  onDrawerOpenChange?: (open: boolean) => void;
  menuLabel?: string;
  class?: string;
};

function HeaderButton(props: { glyph: GlyphName; label: string; active?: boolean; onPress?: () => void }) {
  return (
    <Button
      onPress={() => props.onPress?.()}
      accessibilityLabel={props.label}
      selected={props.active ?? false}
      class={`size-7 items-center justify-center rounded-[7px] text-ink-3 transition-colors duration-100 hover:bg-hover hover:text-ink ${
        props.active ? "bg-hover-2 text-ink" : ""
      }`}
    >
      <Icon glyph={props.glyph} size={15} strokeWidth={1.8} />
    </Button>
  );
}

function Drawer(props: { children?: JSX.Element; onClose: () => void }) {
  const panel = createMotion({ enter: { keyframes: { translateX: [-240, 0] }, duration: 260, easing: ease.link } });
  const shade = createMotion({ enter: { keyframes: { opacity: [0, 1] }, duration: 200, easing: "easeOut" } });
  return (
    <View class="absolute inset-0 z-50 flex-row">
      <Button
        onPress={props.onClose}
        accessibilityLabel="close"
        class="absolute inset-0 bg-black/40"
        style={shade.style}
      />
      <View class="h-full w-[240px] bg-canvas pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]" style={panel.style}>
        {props.children}
      </View>
    </View>
  );
}

export function AppShell(props: AppShellProps) {
  const compact = () => props.compact ?? windowSize().width < 1024;
  const ownDrawer = signal(false);
  const drawer = () => props.drawerOpen ?? ownDrawer();
  const setDrawer = (open: boolean) => {
    ownDrawer.set(open);
    props.onDrawerOpenChange?.(open);
  };
  effect(() => {
    if (!compact() && drawer()) setDrawer(false);
  });

  const header = () => (
    <View
      class={`h-11 shrink-0 flex-row items-center justify-between gap-3 border-b border-line ${compact() ? "pl-1.5 pr-2" : "px-3 sm:pl-4"}`}
    >
      <View class="min-w-0 flex-1 flex-row items-center gap-2">
        {compact() && props.sidebar ? (
          <HeaderButton glyph="menu" label={props.menuLabel ?? "menu"} onPress={() => setDrawer(true)} />
        ) : null}
        <Text class="shrink-0 text-[13px] font-semibold text-ink">{props.title}</Text>
        {props.status ? <Text class="min-w-0 truncate text-[12px] text-ink-3">{props.status}</Text> : null}
      </View>
      <View class="flex-row items-center gap-0.5">
        {(props.actions ?? []).map((a) => {
          if (a.render) {
            // A menu's trigger takes the press itself: hand it a look, not a button.
            return a.render(
              <View
                role="button"
                accessibilityLabel={a.label}
                class="size-7 items-center justify-center rounded-[7px] text-ink-3 transition-colors duration-100 hover:bg-hover hover:text-ink aria-expanded:bg-hover-2 aria-expanded:text-ink"
              >
                <Icon glyph={a.glyph} size={15} strokeWidth={1.8} />
              </View>,
            );
          }
          return <HeaderButton glyph={a.glyph} label={a.label} active={a.active} onPress={() => props.onAction?.(a.key)} />;
        })}
      </View>
    </View>
  );

  return (
    <View class={`relative min-h-0 flex-1 flex-row bg-canvas text-ink ${props.class ?? ""}`}>
      <If
        when={!compact()}
        else={
          <View class="min-h-0 min-w-0 flex-1 flex-col bg-page pt-[env(safe-area-inset-top)]">
            {header()}
            <View class="min-h-0 flex-1 flex-col">{props.children}</View>
          </View>
        }
      >
        <View class={`min-h-0 flex-1 flex-row p-2.5 ${props.sidebar ? "pl-0" : ""}`}>
          {props.sidebar ? <View class="h-full shrink-0">{props.sidebar}</View> : null}
          <View class="min-w-0 flex-1 flex-col overflow-hidden rounded-[14px] border border-line bg-page">
            {header()}
            <View class="min-h-0 flex-1 flex-col">{props.children}</View>
          </View>
        </View>
      </If>
      <If when={compact() && drawer() && props.sidebar}>
        <Drawer onClose={() => setDrawer(false)}>{props.sidebar}</Drawer>
      </If>
    </View>
  );
}
