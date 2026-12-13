// Ported to NSH from Beautiful UI (MIT, (c) 2026 Shane Levine).
// Compact workspace switcher, primary navigation, a labelled and searchable
// group of rows (the original lists chats there; this port keeps it generic) and
// a collapse that keeps every rail glyph centred at x = 26 in both states: one
// 224pt tree clipped by a 52pt shell. Hover states glide between rows.

import type { JSX } from "nsh";
import { LayoutAnimation, Scroll, Text, View, signal } from "nsh";
import { Button, Input, Popover } from "nsh/base";
import { shadow } from "../theme/tokens";
import { createGlide } from "./GlideMenu";
import { Icon } from "./Icon";
import type { GlyphName } from "./icons";

export type SidebarNavItem = { key: string; label: string; glyph: GlyphName; count?: string };
/**
 * A row of the labelled group. `glyph` draws an icon before the label (in `glyphClass`, else
 * the quiet ink), and `accessibilityLabel` names the row for screen readers when the icon says
 * something the label does not; rows without them are drawn as before.
 */
export type SidebarRow = { id: string; label: string; glyph?: GlyphName; glyphClass?: string; accessibilityLabel?: string };
export type SidebarWorkspace = { name: string; monogram: string; glyph?: GlyphName };
/** An entry of the workspace menu; `separator` draws a rule above it. */
export type SidebarMenuItem = { key: string; label: string; glyph: GlyphName; separator?: boolean };

export type SidebarNavLabels = {
  /** The group's heading. */
  group: string;
  searchPlaceholder: string;
  /** Shown when a search matches no row. */
  groupEmpty: string;
  footer: string;
};

export type SidebarNavProps = {
  workspace: SidebarWorkspace;
  workspaceMenu?: SidebarMenuItem[];
  onWorkspaceAction?: (key: string) => void;
  navItems: SidebarNavItem[];
  activeNav?: string;
  onNavigate?: (key: string) => void;
  /** The rows of the labelled group (scheduled work, saved items, ...). */
  groupRows: SidebarRow[];
  /** The id of the selected row. */
  activeRow?: string | null;
  onPick?: (id: string) => void;
  onFooterPress?: () => void;
  footerIcon?: JSX.Element;
  /** Draws the footer in place of the button (an account row); it gets whether the sidebar is collapsed. */
  renderFooter?: (collapsed: boolean) => JSX.Element;
  labels?: Partial<SidebarNavLabels>;
  /** Controlled collapse; leave out to keep it inside. */
  collapsed?: boolean;
  onCollapsedChange?: (collapsed: boolean) => void;
  /** Fill the parent's height instead of the original's 600pt. */
  fill?: boolean;
};

const DEFAULT_LABELS: SidebarNavLabels = {
  group: "Scheduled",
  searchPlaceholder: "Search",
  groupEmpty: "Nothing found",
  footer: "Upgrade",
};

const EXPANDED = 224;
const COLLAPSED = 52;

// Copy fades and slides 8pt left as the rail collapses.
function copyStyle(collapsed: boolean) {
  return {
    opacity: collapsed ? 0 : 1,
    translate: [collapsed ? -8 : 0, 0] as [number, number],
    transitionProperty: "opacity, transform",
    transitionDuration: 180,
    transitionTimingFunction: "cubic-bezier(0.16, 1, 0.3, 1)" as const,
  };
}

function RailButton(props: {
  glyph: GlyphName;
  label: string;
  active: boolean;
  count?: string;
  collapsed: boolean;
  glide: ReturnType<typeof createGlide>;
  onPress: () => void;
}) {
  return (
    <Button
      {...props.glide.row(props.label)}
      onPress={props.onPress}
      selected={props.active}
      accessibilityLabel={props.label}
      class={`z-10 mx-2 h-8 flex-row items-center rounded-[8px] px-2 transition-all duration-150 active:scale-[0.98] ${
        props.active ? "bg-hover-2 group-hover/glide:bg-transparent" : ""
      }`}
      style={{ width: props.collapsed ? 36 : 208 }}
    >
      <View class={`size-5 shrink-0 items-center justify-center ${props.active ? "text-ink" : "text-ink-2"}`}>
        <Icon glyph={props.glyph} size={18} />
      </View>
      <Text
        class={`ml-1.5 min-w-0 flex-1 truncate text-[14px] font-medium ${props.active ? "text-ink" : "text-ink-2"}`}
        style={copyStyle(props.collapsed)}
      >
        {props.label}
      </Text>
      {props.count ? (
        <Text class="mr-2 shrink-0 text-[12px] font-medium tabular-nums text-ink-3" style={copyStyle(props.collapsed)}>
          {props.count}
        </Text>
      ) : null}
    </Button>
  );
}

function WorkspaceMenu(props: {
  workspace: SidebarWorkspace;
  items: SidebarMenuItem[];
  onAction: (key: string) => void;
}) {
  const glide = createGlide();
  return (
    <View class="relative flex-col gap-px" onMouseLeave={glide.leave}>
      <glide.Highlight class="inset-x-0 rounded-[8px] bg-hover-2" />
      <Button {...glide.row("current")} onPress={() => props.onAction("current")} class="z-10 h-10 w-full flex-row items-center gap-1.5 rounded-[8px] px-2">
        <View class="size-6 shrink-0 items-center justify-center rounded-[7px] bg-ink">
          <Text class="text-[11px] font-semibold text-surface">{props.workspace.monogram}</Text>
        </View>
        <Text class="min-w-0 flex-1 truncate text-[13.5px] font-medium text-ink">{props.workspace.name}</Text>
        <View class="text-ink">
          <Icon glyph="check" size={16} />
        </View>
      </Button>
      {props.items.map((item) => (
        <>
          {item.separator ? <View class="my-1 h-px bg-line" /> : null}
          <Button {...glide.row(item.key)} onPress={() => props.onAction(item.key)} class="z-10 h-9 w-full flex-row items-center gap-1.5 rounded-[8px] px-2">
            <View class="size-5 shrink-0 items-center justify-center text-ink-2">
              <Icon glyph={item.glyph} size={16} />
            </View>
            <Text class="min-w-0 flex-1 truncate text-[13.5px] text-ink">{item.label}</Text>
          </Button>
        </>
      ))}
    </View>
  );
}

export function SidebarNav(props: SidebarNavProps) {
  const t = (k: keyof SidebarNavLabels) => props.labels?.[k] ?? DEFAULT_LABELS[k];
  const ownCollapsed = signal(false);
  const collapsed = () => props.collapsed ?? ownCollapsed();
  const menuOpen = signal(false);
  const searchOpen = signal(false);
  const query = signal("");

  const navGlide = createGlide();
  const rowGlide = createGlide();
  const visibleRows = () => {
    const q = query().trim().toLowerCase();
    return props.groupRows.filter((r) => r.label.toLowerCase().includes(q));
  };

  const setCollapsed = (next: boolean) => {
    LayoutAnimation.configureNext(LayoutAnimation.create(280, "easeInEaseOut", "opacity"));
    ownCollapsed.set(next);
    if (next) {
      menuOpen.set(false);
      searchOpen.set(false);
      query.set("");
    }
    props.onCollapsedChange?.(next);
  };

  const openSearch = () => {
    LayoutAnimation.configureNext(LayoutAnimation.create(180, "easeOut", "opacity"));
    searchOpen.set(true);
  };
  const closeSearch = () => {
    LayoutAnimation.configureNext(LayoutAnimation.create(180, "easeOut", "opacity"));
    searchOpen.set(false);
    query.set("");
  };

  return (
    <View
      role="navigation"
      accessibilityLabel="Workspace navigation"
      class={`relative shrink-0 flex-row overflow-hidden ${props.fill ? "h-full" : "h-[600px]"}`}
      style={{ width: collapsed() ? COLLAPSED : EXPANDED }}
    >
      <View class="min-h-0 w-[224px] shrink-0 flex-col">
        <View class="relative mb-2.5 h-10 shrink-0">
          <View class="absolute left-2 top-1" style={{ pointerEvents: collapsed() ? "none" : "auto" }}>
            <Popover
              open={menuOpen()}
              onOpenChange={(e) => menuOpen.set(e.open)}
              placement="bottom"
              align="start"
              offset={6}
              margin={8}
              popupClass={`w-64 rounded-[14px] bg-surface p-1.5 ${shadow.overlay} transition-all duration-150 ease-out-strong`}
              popupStartingClass="opacity-0 scale-95"
              popupEndingClass="opacity-0 scale-95"
              trigger={
                <View
                  role="button"
                  accessibilityLabel={props.workspace.name}
                  accessibilityState={{ expanded: menuOpen() }}
                  class="h-8 w-[164px] flex-row items-center rounded-[8px] px-2 transition-all duration-100 hover:bg-hover-2 active:scale-[0.99]"
                >
                  <View class="size-5 shrink-0 items-center justify-center text-ink" style={copyStyle(collapsed())}>
                    <Icon glyph={props.workspace.glyph ?? "popsicle"} size={18} />
                  </View>
                  <Text class="ml-1.5 min-w-0 flex-1 truncate text-[14px] font-medium text-ink-2" style={copyStyle(collapsed())}>
                    {props.workspace.name}
                  </Text>
                  <View class="ml-1 text-ink-3" style={copyStyle(collapsed())}>
                    <Icon glyph="chevronDown" size={16} />
                  </View>
                </View>
              }
            >
              <WorkspaceMenu
                workspace={props.workspace}
                items={props.workspaceMenu ?? []}
                onAction={(key) => {
                  menuOpen.set(false);
                  props.onWorkspaceAction?.(key);
                }}
              />
            </Popover>
          </View>

          <Button
            onPress={() => setCollapsed(true)}
            accessibilityLabel="Collapse sidebar"
            disabled={collapsed()}
            class="absolute right-2 top-1 size-8 items-center justify-center rounded-[8px] text-ink-3 transition-all duration-150 hover:bg-hover-2 hover:text-ink"
            style={{ opacity: collapsed() ? 0 : 1 }}
          >
            <Icon glyph="sidebarLeft" size={18} />
          </Button>
          <Button
            onPress={() => setCollapsed(false)}
            accessibilityLabel="Expand sidebar"
            disabled={!collapsed()}
            class="absolute left-2 top-0.5 size-9 items-center justify-center rounded-[8px] text-ink-3 transition-all duration-150 hover:bg-hover-2 hover:text-ink"
            style={{ opacity: collapsed() ? 1 : 0, pointerEvents: collapsed() ? "auto" : "none" }}
          >
            <Icon glyph="sidebarRight" size={18} />
          </Button>
        </View>

        <View class="group/glide relative flex-col gap-px" onMouseLeave={navGlide.leave}>
          <navGlide.Highlight class="rounded-[7px] bg-hover-2" />
          {props.navItems.map((item) => (
            <RailButton
              glyph={item.glyph}
              label={item.label}
              count={item.count}
              active={props.activeNav === item.key}
              collapsed={collapsed()}
              glide={navGlide}
              onPress={() => props.onNavigate?.(item.key)}
            />
          ))}
        </View>

        <Scroll class="mt-3 min-h-0 flex-1" style={{ opacity: collapsed() ? 0 : 1, transitionProperty: "opacity", transitionDuration: 180 }}>
          <View class="relative mx-2 mb-1 h-8">
            <View
              class="absolute inset-0 flex-row items-center gap-1.5 px-2 text-ink-3"
              style={{
                opacity: searchOpen() ? 0 : 1,
                translate: [searchOpen() ? -4 : 0, 0],
                transitionProperty: "opacity, transform",
                transitionDuration: 180,
              }}
            >
              <Icon glyph="chevronDown" size={16} />
              <Text class="text-[12.5px] font-medium">{t("group")}</Text>
            </View>
            <Button
              onPress={openSearch}
              accessibilityLabel={`Search ${t("group")}`}
              expanded={searchOpen()}
              class="absolute right-0 top-0 z-10 size-8 items-center justify-center rounded-[8px] text-ink-3 transition-all duration-150 hover:bg-hover-2 hover:text-ink active:scale-[0.96]"
              style={{ opacity: searchOpen() ? 0 : 1, pointerEvents: searchOpen() ? "none" : "auto" }}
            >
              <Icon glyph="search" size={16} />
            </Button>
            <If when={searchOpen()}>
            <View
              class={`absolute right-0 top-0 z-20 h-8 w-full flex-row items-center overflow-hidden rounded-[8px] bg-field text-ink-3 ${shadow.hairline} focus-within:text-ink-2`}
            >
              <View class="ml-2 shrink-0">
                <Icon glyph="search" size={15} />
              </View>
              <Input
                autoFocus
                value={query()}
                onChange={({ value }) => query.set(value)}
                placeholder={t("searchPlaceholder")}
                accessibilityLabel={t("searchPlaceholder")}
                class="ml-1.5 min-w-0 flex-1 bg-transparent text-[13px] font-medium text-ink placeholder:text-ink-3"
              />
              <Button
                onPress={closeSearch}
                accessibilityLabel="Close search"
                class="size-8 shrink-0 items-center justify-center rounded-[8px] text-ink-3 transition-all duration-150 hover:bg-hover-2 hover:text-ink active:scale-[0.96]"
              >
                <Icon glyph="x" size={13} />
              </Button>
            </View>
            </If>
          </View>

          <View class="group/glide relative flex-col gap-px" onMouseLeave={rowGlide.leave}>
            <rowGlide.Highlight class="inset-x-2 rounded-[7px] bg-hover-2" />
            <Each of={visibleRows()} key={(r: SidebarRow) => r.id}>
              {(item) => (
                <Button
                  {...rowGlide.row(item().id)}
                  onPress={() => props.onPick?.(item().id)}
                  selected={props.activeRow === item().id}
                  accessibilityLabel={item().accessibilityLabel ?? item().label}
                  class={`z-10 mx-2 h-8 w-[208px] flex-row items-center rounded-[8px] px-2 transition-all duration-150 active:scale-[0.98] ${
                    props.activeRow === item().id ? "bg-hover-2 group-hover/glide:bg-transparent" : ""
                  }`}
                >
                  <If when={item().glyph}>
                    {(glyph) => (
                      <View class={`mr-1.5 size-4 shrink-0 items-center justify-center ${item().glyphClass ?? "text-ink-3"}`}>
                        <Icon glyph={glyph()} size={15} />
                      </View>
                    )}
                  </If>
                  <Text
                    class={`min-w-0 flex-1 truncate text-[14px] font-medium ${
                      props.activeRow === item().id ? "text-ink" : "text-ink-2"
                    }`}
                  >
                    {item().label}
                  </Text>
                </Button>
              )}
            </Each>
            <If when={query().length > 0 && visibleRows().length === 0}>
              <View class="mx-2 px-2 py-2">
                <Text class="text-[12.5px] text-ink-3">{t("groupEmpty")}</Text>
              </View>
            </If>
          </View>
        </Scroll>

        <If
          when={props.renderFooter}
          else={
            <View class="mx-2 mt-3 w-[208px] border-t border-line pt-3" style={copyStyle(collapsed())}>
              <Button
                onPress={() => props.onFooterPress?.()}
                disabled={collapsed()}
                class="h-8 w-full flex-row items-center justify-center gap-1.5 rounded-control bg-hover-2 transition-all duration-150 hover:bg-line-strong active:scale-[0.98]"
              >
                {props.footerIcon}
                <Text class="text-[12.5px] font-medium text-ink">{t("footer")}</Text>
              </Button>
            </View>
          }
        >
          {(render) => (
            <View class="mx-2 mt-3 border-t border-line pt-2" style={{ width: collapsed() ? 36 : 208 }}>
              {render()(collapsed())}
            </View>
          )}
        </If>
      </View>
    </View>
  );
}
