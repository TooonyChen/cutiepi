// Shared list looks: popup, rows, search, chevron, clear — used by select, combobox, calendar, date-picker.
// Derived from NSH examples/nsh-gallery-ui (Apache-2.0, © Longbridge); modified. See NOTICE.

import type { JSX, ViewStyle } from "nsh";
import { Text, View } from "nsh";
import type { SelectEntry, SelectGroup } from "nsh/base";

import { colors, control, cornerCurve, rounded, stroke, terminal, font, shape } from "./theme";
import { disabledClass, fillInkClass, pressedClass } from "./feedback";
import { fieldSize } from "./field-look";
import { Check, ChevronRight, Icon, X } from "./icons";
import { inkClass, joinClass, lookClasses, strokeWidthClass, weightClass } from "./look";
import { motionClass } from "./motion";
import {
  backdrop,
  itemRadius,
  itemSpacing,
  listPadding,
  popInStyles,
  popupSurface,
  rowVerticalPad,
} from "./popup";
import { controlSize } from "./sizes";
import type { Live } from "./utils";
import { pointer, read } from "./utils";

/** Options of `listboxPopup` and `listboxProps`. */
export interface ListboxPopupOptions {
  /** With a pointer, at least this wide (the titles whole); a sheet spans the window anyway. */
  minWidth?: number;
  /** The room around what the popup holds, in place of a list's (`listPadding`): a calendar's. */
  padding?: number;
  /** Whether a highlighted row paints the theme's tint (the default). A touch list opened by a
   * press has no pointer to move the highlight, so its initial one is left quiet until the user
   * moves through it; the selected row's check still shows what is chosen. */
  highlight?: Live<boolean>;
}

/**
 * The list's surface: with a pointer a popup at the trigger that extends
 * it (the floating finish every popup wears, the theme's container corners, the
 * list's padding: `listPadding`) and comes in as a menu does (`popInStyles`: a fade,
 * 96% to full size, 4 points of slide, 150 ms); on a touch screen a sheet
 * at the bottom, its top corners rounded, at most 70% of the window high,
 * which slides up on its own. Not the raised finish: that is a control's,
 * and a theme may make it a tint over what is behind it (Solid Glass),
 * which a list floating over the page cannot be.
 */
export function listboxPopup(o?: ListboxPopupOptions): ViewStyle {
  return pointer
    ? {
        ...popupSurface({ filter: true }),
        ...(o?.padding === undefined ? listPadding() : { padding: o.padding }),
        ...(o?.minWidth ? { minWidth: o.minWidth } : {}),
        ...popInStyles().style,
      }
    : {
        backgroundColor: colors.card,
        borderTopLeftRadius: shape.modal,
        borderTopRightRadius: shape.modal,
        ...cornerCurve,
        ...(o?.padding === undefined ? listPadding() : { padding: o.padding }),
        // The sheet's last row clears the home indicator: the window's safe area, 12 points over.
        paddingBottom: "calc(env(safe-area-inset-bottom) + 12px)",
        maxHeight: "70%",
      };
}

/** The list's popup in its first frame (its `popupStartingStyle`), from which `listboxPopup`'s transition brings it in; none on a touch screen. */
export function listboxPopupStarting(): ViewStyle | undefined {
  return pointer ? popInStyles().starting : undefined;
}

/**
 * A row of the list, its look on the row (`itemClass`; its corners are
 * `listboxProps`'s `itemStyle`, concentric with the popup's): the theme's
 * highlight tint while highlighted (`focus:`, the keys or the pointer on it),
 * the fill and edge fading between rows as the highlight moves, dimmed while
 * disabled. Every state is the row's class (`group`), so the list draws a
 * row's content once per item and the highlight moves without drawing.
 *
 * The row's ink is the ink of the face it lies on: the popup's with a pointer (`popover-foreground`),
 * the card's where a touch screen turns the list into a sheet.
 */
const optionBase = () =>
  `group ${strokeWidthClass("all", stroke.hairline)} border-transparent ${pointer ? "text-popover-foreground" : "text-card-foreground"} ${motionClass("colors")} ${pressedClass()} ${disabledClass()}`;

/**
 * What a select's or combobox's list takes besides its items (spread it):
 * 4 points from the trigger, 8 from the window's edges, the popup or sheet,
 * the scrim behind a sheet, the rows' look and corners (`itemRadius`).
 */
export function listboxProps(o?: ListboxPopupOptions) {
  return {
    offset: 4,
    margin: 8,
    get popupClass(): string {
      return lookClasses(listboxPopup(o)).class;
    },
    get popupStyle(): ViewStyle {
      return lookClasses(listboxPopup(o)).rest ?? {};
    },
    get popupStartingStyle() {
      return listboxPopupStarting();
    },
    get backdropClass(): string {
      return lookClasses(backdrop()).class;
    },
    get backdropStyle(): ViewStyle {
      return lookClasses(backdrop()).rest ?? {};
    },
    get itemClass(): string {
      const row =
        read(o?.highlight) === false
          ? optionBase()
          : `${optionBase()} ${control("list").highlightClass(true)} ${fillInkClass(control("list").highlightInk, "focus")}`;
      return `${row} ${lookClasses(rounded(itemRadius())).class}`;
    },
    get itemStyle(): ViewStyle {
      // The radius is the row's class; the curve a class cannot say stays here.
      return lookClasses(rounded(itemRadius())).rest ?? {};
    },
  };
}

/**
 * The chevron of a trigger: its icon box takes only the room of its stroke
 * (half the box) in the row, so it turns about its own center; it points
 * down, and up while the list is open.
 */
export function Chevron(props: { open: boolean; hidden?: boolean }) {
  return (
    <View
      class={motionClass("transform")}
      style={{
        display: props.hidden ? "none" : "flex",
        marginHorizontal: -controlSize.check / 4,
        transform: [{ rotate: props.open ? "-90deg" : "90deg" }],
      }}
    >
      <Icon icon={ChevronRight} size={controlSize.check} tint={colors.mutedForeground} />
    </View>
  );
}

/** A trigger's 1-point border. */
const TRIGGER_BORDER = 1;

/** A trigger's text inset, and its padding at the end (the side the chevron or the clear button
 * sits on): a row's text inset in the list (`inset + pad`), so a chosen row lies title on title
 * over the trigger. */
export const triggerPadding = (): number => itemSpacing.inset + itemSpacing.pad;

/** The clear button's inset from a trigger's end: centered where the chevron's lane is. The button is in the
 * select's view, outside the trigger, so its inset counts the trigger's 1-point border too. */
export const clearInset = (): number =>
  TRIGGER_BORDER + triggerPadding() + controlSize.check / 4 - controlSize.clear / 2;

/** Options of `clearButtonLook`. */
export interface ClearButtonOptions {
  /** Over a `Picker`'s end, where its chevron was (a select's, a date picker's); in the row otherwise (a combobox's). */
  over?: boolean;
}

/**
 * A clear button's look (spread it with `cleanable` and the app's
 * `clearButtonAccessibilityLabel`): a round target lit under the pointer, an
 * × in the muted color (a terminal's text ×, set after the value).
 */
export function clearButtonLook(o?: ClearButtonOptions) {
  return {
    clearButtonClass:
      "items-center justify-center rounded-full enabled:hover:bg-foreground/8 active:bg-secondary",
    get clearButtonStyle(): ViewStyle | undefined {
      return terminal
        ? undefined
        : o?.over
          ? {
              position: "absolute",
              top: (fieldSize.height - controlSize.clear) / 2,
              end: clearInset(),
              width: controlSize.clear,
              height: controlSize.clear,
            }
          : { width: controlSize.clear, height: controlSize.clear };
    },
    get clearButton() {
      return terminal ? (
        <Text class={inkClass(colors.mutedForeground)}>×</Text>
      ) : (
        <Icon icon={X} size={controlSize.clear - 6} tint={colors.mutedForeground} />
      );
    },
  };
}

/** A row's least height: the title alone, and with a line under it; compact with a pointer (shadcn's
 * `SelectItem`, `py-1.5` around a 20-point line), a finger's target on a touch screen. A row grows
 * past it when its content (`detail`) needs the room, with `rowVerticalPad` around it.
 *
 * density: 32 with a pointer is shadcn's `SelectItem` (`py-1.5` around a 20-point line), 44 on
 * touch is a finger's target; the `detail` heights add the second line. No `metrics.height` step is
 * 32/44 or 40/52. */
const rowHeights = {
  pointer: { title: 32, detail: 40 },
  touch: { title: 44, detail: 52 },
} as const;

/**
 * A row's content (`renderItem`): the title, bolder with a check while
 * chosen (`group-selected:`); `lead` before it (a flag, a dot, a face, an
 * icon), `detail` under it, `note` after it.
 */
export function OptionRow(props: {
  item: SelectEntry;
  note?: string;
  lead?: JSX.Element;
  detail?: string;
}) {
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        minHeight: (pointer ? rowHeights.pointer : rowHeights.touch)[
          props.detail ? "detail" : "title"
        ],
        paddingVertical: rowVerticalPad(),
        // With the popup's inset, the trigger's text inset (`triggerPadding`): a select's chosen row lies over the trigger, title on title.
        paddingHorizontal: itemSpacing.pad,
      }}
    >
      {props.lead}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text
          class="group-selected:font-semibold font-normal"
          style={{ numberOfLines: 1, fontSize: font.size("body") }}
        >
          {props.item.title}
        </Text>
        <If when={props.detail}>
          <Text
            class="text-muted-foreground"
            style={{
              numberOfLines: 1,
              fontSize: font.size("detail"),
            }}
          >
            {props.detail}
          </Text>
        </If>
      </View>
      <If when={props.note}>
        <Text
          class="text-muted-foreground"
          style={{
            fontSize: font.size("detail"),
            fontVariant: ["tabular-nums"],
          }}
        >
          {props.note}
        </Text>
      </If>
      <View
        class="group-selected:opacity-100 opacity-0"
        style={{ width: 16, alignItems: "center" }}
      >
        <Icon icon={Check} size={14} tint={colors.primary} />
      </View>
    </View>
  );
}

/** A group's heading in a list (`renderGroup`): quiet, in sentence case; its ink and weight are
 * the heading's classes, so the app's own follow. */
export function ListboxHeader(props: { group: SelectGroup }) {
  return (
    <Text
      class={joinClass("text-muted-foreground", weightClass(font.weight("title")))}
      style={{
        // No type role has this size: a group's heading is 12 in both tiers.
        fontSize: 12,
        paddingHorizontal: itemSpacing.pad,
        paddingTop: 8,
        paddingBottom: 4,
      }}
    >
      {props.group.title}
    </Text>
  );
}

/** What a list shows while its search matches nothing (`empty`): a muted line, in the note's class. */
export function ListboxEmpty(props: { label: string }) {
  return (
    <Text
      class="text-muted-foreground"
      style={{
        paddingVertical: 20,
        textAlign: "center",
        // No type role has this size: a list's empty note is 14 in both tiers.
        fontSize: 14,
      }}
    >
      {props.label}
    </Text>
  );
}
