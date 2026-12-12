// Ported to NSH from Beautiful UI (MIT, (c) 2026 Shane Levine).
// A records grid: a header row with property icons, a spreadsheet gutter
// (row numbers that turn into checkboxes on hover or once selected), company
// marks, coloured tag cells, a last-interaction column, a connection-strength
// dot, links, a calculation footer, and the bottom bar of the demo app with
// "Sort & filter" and saved views with counts. The header and footer stay put
// while rows scroll; the whole grid scrolls sideways when it is narrower than
// its columns. Not ported: column resizing and sorting, the sticky first
// column, the property configuration popover and the AI column.

import { Scroll, Text, View, colorScheme, signal, token } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "./Icon";
import type { Glyph } from "./icons";

export type Strength = "strong" | "weak" | "veryweak" | "none";

export type RecordRow = {
  id: string;
  name: string;
  tags: string[];
  /** "4 days ago"; "No contact" shows muted. */
  last: string;
  strength: Strength;
  website?: string;
};

export type RecordView = {
  key: string;
  label: string;
  count: number;
  /** Colour class of the view's icon ("text-accent"); the main view's is muted. */
  iconClass?: string;
};

export type RecordsLabels = {
  company: string;
  categories: string;
  last: string;
  strength: string;
  links: string;
  count: string;
  addCalculation: string;
  average: string;
  linksCount: string;
  sortFilter: string;
  newView: string;
  noContact: string;
};

export type RecordsTableProps = {
  rows: RecordRow[];
  /** Base colour of each tag (a CSS colour); fills, borders and text are mixed from it. */
  tagColors?: Record<string, string>;
  labels?: Partial<RecordsLabels>;
  /** Controlled selection; leave out to keep it inside. */
  selected?: string[];
  onSelectionChange?: (ids: string[]) => void;
  onRowPress?: (id: string) => void;
  onLinkPress?: (url: string) => void;
  onAddCalculation?: () => void;
  onAddProperty?: () => void;
  views?: RecordView[];
  activeView?: string;
  onViewChange?: (key: string) => void;
  onSortFilter?: () => void;
  onNewView?: () => void;
  /** Fill the parent (no border or radius of its own), as in the demo app. */
  fill?: boolean;
};

const DEFAULT_LABELS: RecordsLabels = {
  company: "Company",
  categories: "Categories",
  last: "Last interaction",
  strength: "Connection strength",
  links: "Links",
  count: "count",
  addCalculation: "Add calculation",
  average: "average",
  linksCount: "links",
  sortFilter: "Sort & filter",
  newView: "New view",
  noContact: "No contact",
};

const STRENGTH: Record<Strength, { label: string; dot: string; rank: number }> = {
  strong: { label: "Very strong", dot: "bg-green", rank: 3 },
  weak: { label: "Weak", dot: "bg-orange", rank: 2 },
  veryweak: { label: "Very weak", dot: "bg-red", rank: 1 },
  none: { label: "No communication", dot: "bg-ink-3", rank: 0 },
};

const WIDTHS = { company: 270, categories: 275, last: 190, strength: 210, links: 175, tail: 100 };
const TOTAL = Object.values(WIDTHS).reduce((a, b) => a + b, 0);

const G: Record<string, Glyph> = {
  multi: { d: ["M11 6h9M11 12h9M11 18h9", "M4 6l1.5 1.5L8 5M4 12l1.5 1.5L8 11M4 18l1.5 1.5L8 17"] },
  date: { d: ["M5.5 5h13A2.5 2.5 0 0 1 21 7.5v11a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 18.5v-11A2.5 2.5 0 0 1 5.5 5z", "M8 3v4M16 3v4M3 10h18"] },
  single: { d: ["M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0z", "m8.5 12 2.4 2.4 4.6-4.9"] },
  url: { d: ["M10 13a5 5 0 0 0 7.1.1l2-2a5 5 0 0 0-7.1-7.1l-1.1 1.1", "M14 11a5 5 0 0 0-7.1-.1l-2 2A5 5 0 0 0 12 20l1.1-1.1"] },
  external: { d: ["M14 5h5v5M19 5l-8 8"] },
  filter: { d: ["M3 6h18M7 12h10M10 18h4"] },
  table: { d: ["M5.5 4h13A1.5 1.5 0 0 1 20 5.5v13a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18.5v-13A1.5 1.5 0 0 1 5.5 4z", "M4 9.5h16M9.5 9.5V20"] },
};

function Checkbox(props: { checked: boolean; mixed?: boolean; label: string; onPress: () => void; class?: string }) {
  const active = () => props.checked || props.mixed === true;
  return (
    <Button
      onPress={props.onPress}
      role="checkbox"
      accessibilityLabel={props.label}
      accessibilityState={{ checked: props.mixed ? "mixed" : props.checked }}
      class={`group/cb size-6 shrink-0 items-center justify-center rounded-chip ${props.class ?? ""}`}
    >
      <View
        class={`size-[18px] items-center justify-center rounded-[6px] border transition-all duration-150 group-active/cb:scale-[0.96] ${
          active()
            ? "border-accent bg-accent text-white"
            : "border-[oklch(0.845_0.011_247.953)] bg-white text-transparent group-hover/cb:border-[oklch(0.773_0.016_251.194)] group-hover/cb:bg-[oklch(0.966_0.003_228.784)] dark:border-[oklch(0.45_0.017_254.711)] dark:bg-[oklch(0.346_0.015_252.294)]"
        }`}
      >
        {props.mixed ? <View class="h-[1.5px] w-2 rounded-full bg-white" /> : <Icon glyph={{ d: ["m5 12 4 4L19 6"] }} size={12} strokeWidth={2} />}
      </View>
    </Button>
  );
}

function Tag(props: { name: string; base: string }) {
  const style = () => {
    const surface = token("surface");
    const dark = colorScheme() === "dark";
    const fill = `color-mix(in srgb, ${props.base} ${dark ? 34 : 18}%, ${surface})`;
    return {
      backgroundColor: fill,
      borderColor: dark ? fill : `color-mix(in srgb, ${props.base} 32%, ${surface})`,
      color: dark ? `color-mix(in srgb, ${props.base} 86%, white)` : `color-mix(in srgb, ${props.base} 92%, ${token("ink")})`,
    };
  };
  return (
    <View class="h-[23px] max-w-[115px] shrink-0 justify-center rounded-[8px] border px-[7px]" style={style()}>
      <Text class="truncate text-[13px] font-medium" style={{ color: style().color }}>
        {props.name}
      </Text>
    </View>
  );
}

function Cell(props: { width: number; children?: import("nsh").JSX.Element; class?: string }) {
  return (
    <View
      class={`h-[35px] shrink-0 flex-row items-center overflow-hidden border-b border-r border-line px-2 ${props.class ?? ""}`}
      style={{ width: props.width }}
    >
      {props.children}
    </View>
  );
}

function HeaderCell(props: { width: number; label: string; glyph: Glyph }) {
  return (
    <Cell width={props.width} class="px-0">
      <View class="h-full flex-1 flex-row items-center gap-2 px-3 text-ink-2 transition-colors duration-100 hover:bg-hover hover:text-ink">
        <View class="text-ink-3">
          <Icon glyph={props.glyph} size={15} strokeWidth={1.8} />
        </View>
        <Text class="truncate text-[12.5px] font-medium">{props.label}</Text>
      </View>
    </Cell>
  );
}

export function RecordsTable(props: RecordsTableProps) {
  const t = (k: keyof RecordsLabels) => props.labels?.[k] ?? DEFAULT_LABELS[k];
  const own = signal<string[]>([]);
  const selected = () => props.selected ?? own();
  const setSelected = (ids: string[]) => {
    own.set(ids);
    props.onSelectionChange?.(ids);
  };
  const toggle = (id: string) =>
    setSelected(selected().includes(id) ? selected().filter((s) => s !== id) : [...selected(), id]);
  const all = () => props.rows.length > 0 && selected().length === props.rows.length;
  const some = () => selected().length > 0 && !all();
  const height = signal(0);
  const average = () =>
    props.rows.length === 0
      ? 0
      : Math.round((props.rows.reduce((sum, r) => sum + STRENGTH[r.strength].rank, 0) / props.rows.length / 3) * 100);

  return (
    <View
      class={`min-h-0 w-full min-w-0 flex-col overflow-hidden bg-surface ${
        props.fill ? "flex-1" : "h-[480px] rounded-[10px] border border-line shadow-[0_1px_2px_oklch(0_0_0/0.06)]"
      }`}
    >
      <View class="min-h-0 flex-1" onLayout={(e) => height.set(e.bounds.size.height)}>
        <Scroll horizontal class="flex-1">
          <View class="flex-col" style={{ width: TOTAL, height: height() }}>
            <View class="flex-row bg-surface">
              <Cell width={WIDTHS.company} class="gap-2 pl-1.5">
                <Checkbox checked={all()} mixed={some()} label="Select all" onPress={() => setSelected(all() ? [] : props.rows.map((r) => r.id))} />
                <Text class="text-[12.5px] font-medium text-ink-2">{t("company")}</Text>
              </Cell>
              <HeaderCell width={WIDTHS.categories} label={t("categories")} glyph={G.multi!} />
              <HeaderCell width={WIDTHS.last} label={t("last")} glyph={G.date!} />
              <HeaderCell width={WIDTHS.strength} label={t("strength")} glyph={G.single!} />
              <HeaderCell width={WIDTHS.links} label={t("links")} glyph={G.url!} />
              <Cell width={WIDTHS.tail} class="gap-1 border-r-0">
                <Button
                  onPress={() => props.onAddProperty?.()}
                  accessibilityLabel="New property"
                  class="size-7 items-center justify-center rounded-[7px] text-ink-2 transition-colors duration-100 hover:bg-hover hover:text-ink"
                >
                  <Icon glyph="plus" size={15} />
                </Button>
                <Button accessibilityLabel="Table options" class="size-7 items-center justify-center rounded-[7px] text-ink-3 transition-colors duration-100 hover:bg-hover hover:text-ink">
                  <Icon glyph="ellipsis" size={15} />
                </Button>
              </Cell>
            </View>

            <Scroll class="min-h-0 flex-1">
              <Each of={props.rows} key={(r: RecordRow) => r.id}>
                {(row, index) => {
                  const isSelected = () => selected().includes(row().id);
                  const muted = () => row().last === t("noContact");
                  return (
                    <View
                      class={`group flex-row transition-colors duration-100 ${isSelected() ? "bg-accent/[0.07]" : "hover:bg-hover"}`}
                      testID={`record-${row().id}`}
                    >
                      <Cell width={WIDTHS.company} class="gap-1 pl-1.5">
                        <View class="relative size-6 shrink-0">
                          <View class={`absolute inset-0 items-center justify-center ${isSelected() ? "opacity-0" : "group-hover:opacity-0"}`}>
                            <Text class="text-[11.5px] tabular-nums text-ink-3">{String(index() + 1)}</Text>
                          </View>
                          <Checkbox
                            checked={isSelected()}
                            label={`Select ${row().name}`}
                            onPress={() => toggle(row().id)}
                            class={`absolute inset-0 ${isSelected() ? "" : "opacity-0 group-hover:opacity-100"}`}
                          />
                        </View>
                        <View class="size-5 shrink-0 items-center justify-center rounded-[6px] bg-field">
                          <Text class="text-[10px] font-medium text-ink-2">{row().name.slice(0, 1).toUpperCase()}</Text>
                        </View>
                        <Button onPress={() => props.onRowPress?.(row().id)} class="ml-0.5 min-w-0 flex-1">
                          <Text class="truncate text-[13px] font-medium text-ink hover:text-accent-ink">{row().name}</Text>
                        </Button>
                      </Cell>
                      <Cell width={WIDTHS.categories} class="gap-1">
                        {row().tags.map((tag) => (
                          <Tag name={tag} base={props.tagColors?.[tag] ?? "oklch(0.72 0.02 260)"} />
                        ))}
                      </Cell>
                      <Cell width={WIDTHS.last}>
                        <Text class={`truncate text-[13px] font-medium ${muted() ? "text-ink-3" : "text-ink"}`}>{row().last}</Text>
                      </Cell>
                      <Cell width={WIDTHS.strength} class="gap-2">
                        <View class={`size-2 shrink-0 rounded-full ${STRENGTH[row().strength].dot}`} />
                        <Text class="truncate text-[13px] font-medium text-ink-2">{STRENGTH[row().strength].label}</Text>
                      </Cell>
                      <Cell width={WIDTHS.links}>
                        {row().website ? (
                          <Button
                            onPress={() => props.onLinkPress?.(`https://${row().website}`)}
                            role="link"
                            class="min-w-0 flex-row items-center gap-[5px] text-accent-ink"
                          >
                            <Text class="min-w-0 truncate text-[13px] font-medium underline decoration-accent-ink/35 underline-offset-[3px]">
                              {row().website ?? ""}
                            </Text>
                            <Icon glyph={G.external!} size={12} strokeWidth={1.8} />
                          </Button>
                        ) : (
                          <Text class="text-[13px] font-medium text-ink-3">{"\u2013"}</Text>
                        )}
                      </Cell>
                      <Cell width={WIDTHS.tail} class="border-r-0" />
                    </View>
                  );
                }}
              </Each>
            </Scroll>

            <View class="flex-row bg-inset">
              <Cell width={WIDTHS.company} class="pl-2">
                <Text class="text-[13px] font-medium text-ink-2">
                  <Text class="tabular-nums text-ink">{`${props.rows.length} `}</Text>
                  {t("count")}
                </Text>
              </Cell>
              <Cell width={WIDTHS.categories}>
                <Button onPress={() => props.onAddCalculation?.()} class="flex-row items-center gap-1.5 text-ink-3 hover:text-ink active:scale-[0.96]">
                  <Icon glyph="plus" size={15} strokeWidth={1.8} />
                  <Text class="text-[14px] font-medium leading-none">{t("addCalculation")}</Text>
                </Button>
              </Cell>
              <Cell width={WIDTHS.last}>
                <Text class="text-[13px] font-medium text-ink-3">{"\u2013"}</Text>
              </Cell>
              <Cell width={WIDTHS.strength} class="gap-2">
                <View class="size-2 rounded-full bg-orange" />
                <Text class="text-[13px] font-medium text-ink-2">{`${average()}% ${t("average")}`}</Text>
              </Cell>
              <Cell width={WIDTHS.links}>
                <Text class="text-[13px] font-medium text-ink-3">{`${props.rows.filter((r) => r.website).length} ${t("linksCount")}`}</Text>
              </Cell>
              <Cell width={WIDTHS.tail} class="border-r-0" />
            </View>
          </View>
        </Scroll>
      </View>

      {props.views ? (
        <View class="h-10 shrink-0 flex-row items-center gap-1 border-t border-line bg-page px-2">
          <Button
            onPress={() => props.onSortFilter?.()}
            class="h-7 flex-row items-center gap-1.5 rounded-[7px] px-2.5 text-ink-2 transition-colors duration-100 hover:bg-hover hover:text-ink"
          >
            <Icon glyph={G.filter!} size={14} strokeWidth={1.8} />
            <Text class="text-[12.5px] font-medium">{t("sortFilter")}</Text>
          </Button>
          <View class="mx-1 h-4 w-px bg-line" />
          {props.views.map((v) => (
            <Button
              onPress={() => props.onViewChange?.(v.key)}
              selected={props.activeView === v.key}
              class={`h-7 flex-row items-center gap-1.5 rounded-[7px] px-2.5 transition-colors duration-100 ${
                props.activeView === v.key ? "bg-hover-2 text-ink" : "text-ink-2 hover:bg-hover hover:text-ink"
              }`}
            >
              <View class={v.iconClass ?? "text-ink-3"}>
                <Icon glyph={G.table!} size={14} strokeWidth={1.8} />
              </View>
              <Text class="text-[12.5px] font-medium">{v.label}</Text>
              <Text class="text-[11px] tabular-nums text-ink-3">{String(v.count)}</Text>
            </Button>
          ))}
          <Button
            onPress={() => props.onNewView?.()}
            class="ml-0.5 h-7 flex-row items-center gap-1.5 rounded-[7px] px-2 text-ink-3 transition-colors duration-100 hover:bg-hover hover:text-ink"
          >
            <Icon glyph="plus" size={14} strokeWidth={1.8} />
            <Text class="text-[12.5px] font-medium">{t("newView")}</Text>
          </Button>
        </View>
      ) : null}
    </View>
  );
}
