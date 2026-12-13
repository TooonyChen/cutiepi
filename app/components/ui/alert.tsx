// An alert: a notice in a bordered surface, its icon beside its title and its note.

import type { TextProps, TextStyle, ViewProps, ViewStyle } from "nsh";
import { context, split, Text, View } from "nsh";

import { alpha, colors, font, rounded, shape, stroke } from "../../lib/ui/theme";
import { joinClass, lookClasses, selectionClass } from "../../lib/ui/look";
import { density } from "../../lib/ui/sizes";
import { AsText } from "../../lib/ui/utils";

/** An alert's variants: `default`, the card's surface in the text color; `destructive`, the danger tone's ink. */
export type AlertVariant = "default" | "destructive";

/**
 * An alert's props: a notice for the whole of a page or a form, read out when it appears
 * (`role="alert"`). Besides `variant`, every `nsh` view prop passes through; `class`, `classList`
 * and `style` go over the look's.
 */
export type AlertProps = ViewProps & {
  /** Default `default`: the card's surface. `destructive` puts the notice in the danger tone.
   * @default "default"
   */
  variant?: AlertVariant;
  /** Its texts are selected and copied together (default `true`); `false` leaves them to the platform, as a notice that reads as a control's label does.
   * @default true
   */
  selectable?: boolean;
};

/** An alert's title: one line, in the notice's ink. */
export type AlertTitleProps = TextProps;

/** An alert's note: a sentence, or the app's own blocks in a column. */
export type AlertDescriptionProps = ViewProps;

/** How big an icon in an alert is drawn: the step a note's glyph takes. */
export const ALERT_ICON = 16;

/**
 * A notice of the whole page or form, after shadcn/ui's `Alert`: the card's surface, a hairline
 * edge, the inset corners, an icon at the leading edge and the title with its note beside it.
 * `variant="destructive"` says the notice is about a failure, and the parts under it wear the
 * danger tone. Write the icon first (an `Icon` of `ALERT_ICON` points in the notice's ink; the
 * terminal draws no icons), then `AlertTitle` and `AlertDescription`.
 *
 * The notice is one selection: a drag or Select All takes its title and its note together, in the
 * primary's tint (`selectionClass`), and `selectable={false}` leaves the texts to the platform. An
 * icon and anything else the app draws are not text, so they never join it.
 */
export function Alert(props: AlertProps) {
  const [, rest] = split(props, [
    "variant",
    "selectable",
    "children",
    "class",
    "classList",
    "style",
  ]);
  // The notice's ground, edge and corners are classes, so an app's `class` restyles them.
  const look = () => lookClasses(alertLook.root());
  return (
    <AlertVariantContext.Provider value={() => props.variant ?? "default"}>
      <View
        {...rest}
        role="alert"
        selectable={props.selectable ?? true}
        class={joinClass(joinClass(selectionClass, look().class), props.class)}
        classList={props.classList}
        style={[look().rest, props.style ?? null]}
      >
        {props.children}
      </View>
    </AlertVariantContext.Provider>
  );
}

/** An alert's title, one line above its note: `destructive` puts it in the danger tone. */
export function AlertTitle(props: AlertTitleProps) {
  const variant = AlertVariantContext();
  const [, rest] = split(props, ["children", "class", "classList", "style"]);
  const look = () => lookClasses(alertLook.title(variant()));
  return (
    <Text
      {...rest}
      class={joinClass(look().class, props.class)}
      classList={props.classList}
      style={[look().rest, props.style ?? null]}
    >
      {props.children}
    </Text>
  );
}

/**
 * An alert's note, under its title or, with none, beside the icon: a string is drawn in the note's
 * type and ink; anything else (a list of lines, a link) is laid out as given, a small gap apart, in
 * the ink the app gives it.
 */
export function AlertDescription(props: AlertDescriptionProps) {
  const variant = AlertVariantContext();
  const [, rest] = split(props, ["children", "class", "classList", "style"]);
  // The note's ink rides its frame, so an app's `text-*` restyles the note; its size stays the
  // text's.
  const ink = () => lookClasses(alertLook.descriptionInk(variant()));
  return (
    <View
      {...rest}
      class={joinClass(ink().class, props.class)}
      classList={props.classList}
      style={[alertLook.descriptionFrame(), props.style ?? null]}
    >
      <AsText style={alertLook.descriptionText()}>{props.children}</AsText>
    </View>
  );
}

// Private helpers

/**
 * The variant the parts under an `Alert` wear. shadcn hands it down with CSS (the root's text
 * color, which the title and the note inherit); a native text inherits nothing, so the root hands
 * it down itself.
 */
const AlertVariantContext = context<() => AlertVariant>(() => "default");

/** The room inside an alert, and the gap between its icon and its text. */
const pad = 16;
const iconGap = 12;

/** An alert's parts as the styles they wear. */
interface AlertLook {
  /** The surface: a grid of the icon's column and the text's, a hairline edge. */
  root(): ViewStyle;
  /** The title's line: the text column of the first row, and its type. */
  title(variant: AlertVariant): TextStyle;
  /** The note's place: the text column, the row after the title's (beside the icon when there is
   * no title), its lines a gap apart. */
  descriptionFrame(): ViewStyle;
  /** The note's ink, on its frame (a text inside inherits it). */
  descriptionInk(variant: AlertVariant): TextStyle;
  /** The note's type, for the text of a string note. */
  descriptionText(): TextStyle;
}

/**
 * An alert's look, after shadcn/ui's `Alert`: the card's surface with one hairline edge and the
 * theme's inset corners, padded 16 by 12, a grid of two columns — the caller's icon at the leading
 * edge, the text beside it a gap of 12 apart — its title in the body's size and medium, and the
 * note a step down in the muted color. `destructive` puts the notice in the danger tone: the title
 * on it, the note at nine tenths.
 *
 * shadcn gives the text the room of the icon's column only when there is one (`has-[>svg]`); a
 * view has no such selector, so the text keeps the gutter either way, and an alert without an icon
 * starts 12 points in from its padding.
 */
const alertLook: AlertLook = {
  root: (): ViewStyle => ({
    display: "grid",
    gridTemplateColumns: "auto 1fr",
    columnGap: iconGap,
    rowGap: 2,
    alignItems: "start",
    paddingHorizontal: pad,
    paddingVertical: 12,
    borderWidth: stroke.hairline,
    borderColor: colors.border,
    ...rounded(shape.control),
    backgroundColor: colors.card,
  }),
  title: (variant: AlertVariant): TextStyle => ({
    gridColumnStart: 2,
    gridRowStart: 1,
    fontSize: density.body,
    fontWeight: font.weight("label"),
    color: variant === "destructive" ? colors.destructive : colors.cardForeground,
    numberOfLines: 1,
  }),
  descriptionFrame: (): ViewStyle => ({
    // No row of its own, as shadcn's `col-start-2`: under a title it takes the next row, and
    // without one it sits beside the icon.
    gridColumnStart: 2,
    display: "grid",
    rowGap: 4,
    justifyItems: "start",
  }),
  descriptionInk: (variant: AlertVariant): TextStyle => ({
    color: variant === "destructive" ? alpha(colors.destructive, 0.9) : colors.mutedForeground,
  }),
  descriptionText: (): TextStyle => ({
    fontSize: density.body,
  }),
};
