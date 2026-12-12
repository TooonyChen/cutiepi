// A card dialog: the look (`dialogCard`, `dialogTitle`, `dialogText`) at the top, and the parts that
// wear it below. `nsh/base`'s `Dialog` is the box; what this file adds is its card.
// Derived from NSH examples/nsh-gallery-ui (Apache-2.0, © Longbridge); modified. See NOTICE.

import type { JSX, StyleProp, TextProps, ViewProps, ViewStyle } from "nsh";
import {
  cleanup,
  context,
  createMotion,
  effect,
  keyboardFrame,
  platform,
  reduceMotion,
  safeArea,
  Scroll,
  signal,
  split,
  untracked,
  View,
  windowSize,
} from "nsh";
import type { Signal } from "nsh";
import { Dialog as BaseDialog, type DialogProps as BaseDialogProps } from "nsh/base";

import {
  colors,
  motion,
  rounded,
  surface,
  surfaceBorderWidth,
  terminal,
  shape,
  stroke,
  type ResolvedSurface,
} from "../../lib/ui/theme";
import { Action, type ButtonProps } from "./button";
import { joinClass, lookClasses } from "../../lib/ui/look";
import { createBlurEnter } from "../../lib/ui/motion";
import { backdrop, dialogText, dialogTitle } from "../../lib/ui/popup";
import { createOpenState, type OpenState, type ChangeDetails } from "../../lib/ui/state";
import { SurfaceFrame } from "../../lib/ui/surface";
import { AsText, pointer } from "../../lib/ui/utils";

/** Why a dialog's open state changed (`onOpenChange`'s `details.reason`): `nsh/base`'s reasons, under this part's name. */
export type DialogOpenChangeReason =
  | Parameters<NonNullable<BaseDialogProps["onOpenChange"]>>[0]["reason"]
  | "closePress";

/** The root: it owns whether the dialog is open, and nothing of how it looks. */
export type DialogProps = {
  /** Controlled; leave it out and the root keeps the state (`defaultOpen`). */
  open?: boolean | null;
  defaultOpen?: boolean;
  children?: JSX.Element;
  onOpenChange?: (open: boolean, details: ChangeDetails<DialogOpenChangeReason>) => void;
  onOpen?: () => void;
  onClose?: () => void;
  onCancel?: () => void;
};

/**
 * The card, over the theme's scrim: its body scrolls inside the card's height cap (`dialogCard`)
 * and its footer (`DialogFooter`) stays at its end. `presentation` (iOS and Android) hands the
 * dialog to the system — `fullScreen`, `pageSheet` or `formSheet` — and the card is not worn at all
 * (`dialogPage`), the system's own surface taking its place. Every prop of `nsh/base`'s Dialog
 * passes through but the ones the root owns; `style` and `backdropStyle` go over the look's.
 * `animation` defaults to `fade`, a card's.
 *
 * The card is the theme's modal surface (its material included) inside the dialog's box: the
 * size, margin and flex of `style` place the box, the rest of `style` and `class` go on the card,
 * and a `backgroundColor` there replaces the material. It comes in with the theme's
 * `dialogEnter` preset.
 */
export type DialogContentProps = Omit<
  BaseDialogProps,
  "open" | "onOpenChange" | "onOpen" | "onClose" | "onCancel"
> & {
  /** The card's width, never wider than 90% of the window (default 360 with a pointer, 320 on a touch screen).
   * @default 360
   */
  width?: number;
  /**
   * The body scrolls inside the card's height cap (default), a `DialogFooter` staying at its end.
   * `false` draws the children as given, with no scroll of the shell's — for a body that takes
   * gestures of its own (a lightbox's pinch and pan, an editor's canvas).
   */
  scroll?: boolean;
};

/**
 * What opens the dialog: a string is a `Button`'s label, anything else a pressable of its own.
 * An element child keeps its own look and takes its own press, so the button props (`variant`,
 * `size`, `icon`, `pending`, `disabled`, `expanded`) do not reach it; `class`, `classList`, `style`,
 * `testID` and the accessibility props land on whichever node the child is.
 */
export type DialogTriggerProps = Omit<ButtonProps, "children"> & {
  children?: string | JSX.Element;
};

/** What closes the dialog: as `DialogTrigger`; `onPress` runs before it closes. */
export type DialogCloseProps = DialogTriggerProps & {
  /** Runs before the dialog closes. */
  onPress?: () => void;
};

/**
 * A text part of the card (`DialogTitle`, `DialogDescription`). An element child is drawn as given,
 * so the text props do not reach it.
 *
 * `DialogTitle` reads as a heading to assistive technologies (`role="header"` at
 * `accessibilityLevel` 2, the card being one region of the window); a `role` or an
 * `accessibilityLevel` the app gives wins.
 */
export type DialogTextProps = Omit<TextProps, "children"> & {
  children?: string | JSX.Element;
};

/** The row of actions at the card's end. */
export type DialogFooterProps = Omit<ViewProps, "children"> & {
  children?: JSX.Element;
};

/** The root of a dialog's parts. */
export function Dialog(props: DialogProps) {
  const state = createOpenState<DialogOpenChangeReason>({
    get open() {
      return props.open;
    },
    defaultOpen: props.defaultOpen,
    onOpenChange: props.onOpenChange,
  });
  const footer = signal<JSX.Element | null>(null);
  return (
    <DialogContext.Provider
      value={{
        ...state,
        footer,
        setFooter: (node) => footer.set(node),
        get onOpen() {
          return props.onOpen;
        },
        get onClose() {
          return props.onClose;
        },
        get onCancel() {
          return props.onCancel;
        },
      }}
    >
      {props.children}
    </DialogContext.Provider>
  );
}

/** Opens the dialog, after its own `onPress`. */
export function DialogTrigger(props: DialogTriggerProps) {
  const ctx = useDialog();
  return (
    <Action
      {...props}
      onPress={() => {
        props.onPress?.();
        ctx.setOpen(true);
      }}
    />
  );
}

/** Closes the dialog, after its own `onPress`. */
export function DialogClose(props: DialogCloseProps) {
  const ctx = useDialog();
  return (
    <Action
      {...props}
      onPress={() => {
        props.onPress?.();
        ctx.setOpen(false, { reason: "closePress" });
      }}
    />
  );
}

/** The card, over the theme's scrim: its body scrolls under the card's height cap, its footer
 * (`DialogFooter`) stays at its end. A dialog the system presents itself is a page instead
 * (`dialogPage`), and one the app fills the window with passes `dialogPage()` as `style`. */
export function DialogContent(props: DialogContentProps) {
  const ctx = useDialog();
  const [, rest] = split(props, [
    "width",
    "children",
    "style",
    "backdropStyle",
    "animation",
    "presentation",
    "scroll",
    "class",
  ]);
  const presentation = () => props.presentation;
  // The system presents it itself on a phone or a tablet; anywhere else the presentation is
  // ignored and the card stands.
  const presented = () => presentation() !== undefined && !platform.desktop;
  // The card's own entrance, played on each opening.
  const entrance = createMotion();
  const blur = createBlurEnter("dialogEnter");
  effect(() => {
    if (!ctx.open()) return;
    untracked(() => {
      if (terminal || reduceMotion()) return;
      const preset = motion.preset("dialogEnter");
      entrance.opacity.set(0);
      entrance.scale.set(preset.fromScale);
      entrance.translateY.set(preset.fromY);
      void entrance.play(motion.enterSpec("dialogEnter"));
      blur.play();
    });
  });
  // Read once, here where the body is drawn; the branches below place the same nodes.
  const body = props.children;
  const content = (
    <>
      {props.scroll === false ? (
        <View style={{ flexGrow: 1, flexShrink: 1 }}>{body}</View>
      ) : (
        // A drag on the body puts the keyboard away (a form's fields come and go in a dialog; the
        // body is where a finger lands when the reader wants to see what is under it).
        <Scroll
          style={{ flexGrow: 1, flexShrink: 1 }}
          contentStyle={{ gap: 12 }}
          keyboardDismissMode="on-drag"
        >
          {body}
        </Scroll>
      )}
      {ctx.footer()}
    </>
  );
  // The card's look as classes, read where the card is drawn (a theme switch re-reads it); the
  // theme's modal material stays in the frame (`cardSurface`).
  const card = () => lookClasses(dialogCard());
  const page = () => dialogPage();
  return (
    <BaseDialog
      {...rest}
      presentation={presentation()}
      open={ctx.open()}
      animation={props.animation ?? "fade"}
      onOpenChange={({ open, reason }) => ctx.setOpen(open, { reason })}
      onOpen={ctx.onOpen}
      onClose={ctx.onClose}
      onCancel={ctx.onCancel}
      backdropClass={joinClass(lookClasses(backdrop()).class, props.backdropClass)}
      backdropStyle={props.backdropStyle}
      class={presented() ? joinClass(page().class, props.class) : undefined}
      style={
        presented()
          ? [page().style, props.style ?? null]
          : [dialogBox(props.width ?? cardWidth), splitStyle(props.style).box]
      }
    >
      <If
        when={presented()}
        else={
          <SurfaceFrame
            look={cardSurface(surface("modal"), splitStyle(props.style).card)}
            class={joinClass(card().class, props.class)}
            style={[
              card().rest,
              splitStyle(props.style).card,
              terminal ? null : entrance.style,
              blur.style,
            ]}
          >
            {content}
          </SurfaceFrame>
        }
      >
        {content}
      </If>
    </BaseDialog>
  );
}

/**
 * A dialog's title, a heading at level 2 unless the app says otherwise; a string child takes `dialogTitle`'s type, anything else is drawn as given.
 */
export function DialogTitle(props: DialogTextProps) {
  const [own, rest] = split(props, [
    "role",
    "accessibilityLevel",
    "children",
    "class",
    "classList",
    "style",
  ]);
  return (
    <AsText
      {...rest}
      role={own.role ?? "header"}
      accessibilityLevel={own.accessibilityLevel ?? 2}
      class={joinClass(dialogTitle().class, props.class)}
      classList={props.classList}
      style={[dialogTitle().rest, props.style ?? null]}
    >
      {props.children}
    </AsText>
  );
}

/** The text under the title; a string child takes `dialogText`'s type, anything else as given. */
export function DialogDescription(props: DialogTextProps) {
  const [, rest] = split(props, ["children", "class", "classList", "style"]);
  return (
    <AsText
      {...rest}
      class={joinClass(dialogText().class, props.class)}
      classList={props.classList}
      style={[dialogText().rest, props.style ?? null]}
    >
      {props.children}
    </AsText>
  );
}

/**
 * The row of the card's actions, laid out as upstream's dialog demo (`el-dialog`) lays them:
 * 8 points apart, at the trailing edge with a pointer. On a touch screen the demo's buttons
 * share the width: give each `style={{ flex: 1 }}`.
 *
 * It registers with `DialogContent`, which draws it under the scrolling body, so the actions
 * stay where they are while the body scrolls. One that goes away — a footer shown while a form is
 * being filled, an `If` around it — takes its slot with it: the card draws no footer after it.
 */
export function DialogFooter(props: DialogFooterProps) {
  const ctx = useDialog();
  const [, rest] = split(props, ["children", "class", "classList", "style"]);
  cleanup(() => ctx.setFooter(null));
  ctx.setFooter(
    <View
      {...rest}
      class={props.class}
      classList={props.classList}
      style={[
        {
          flexDirection: "row",
          gap: 8,
          paddingTop: 4,
          justifyContent: pointer ? "flex-end" : undefined,
        },
        props.style ?? null,
      ]}
    >
      {props.children}
    </View>,
  );
  return null;
}

// Shared dialog primitives
// `image-viewer` wears `dialogPage`. `sheet` wears the title and the text.

/**
 * A dialog that is a page rather than a card in the middle of the window: it fills what the
 * `nsh/base` dialog gives it, over the page's fill, and takes the card's edge, radius, shadow,
 * padding, width and height cap off (it fills the window) — the content is laid out as a page.
 *
 * `DialogContent` wears it for a `presentation` the system presents itself (`fullScreen`,
 * `pageSheet`, `formSheet`), which draws the card there; a dialog of the app's own that owns its
 * whole surface on every platform — a lightbox, a full-screen editor — passes its `class` and its
 * `style` to the card's dialog: `<DialogContent class={dialogPage().class} style={dialogPage().style}>`.
 *
 * `fill` is the page's own ground: the window's fill unless the page paints one (`"transparent"`
 * over an image viewer's ground).
 */
export function dialogPage(fill: ViewStyle["backgroundColor"] = colors.background): {
  /** The page's fill, no edge, no corners. */
  class: string;
  /** Where the page fills its box. */
  style: ViewStyle | undefined;
} {
  const page = lookClasses({
    flex: 1,
    margin: 0,
    // Over a card's width and height cap, when this is passed as `style` to the card's dialog.
    width: "100%",
    maxWidth: "100%",
    maxHeight: "100%",
    borderWidth: 0,
    borderColor: "transparent",
    borderRadius: 0,
    padding: 0,
    gap: 0,
    boxShadow: "none",
    ...(terminal ? {} : { backgroundColor: fill }),
  });
  return { class: page.class, style: page.rest };
}

// Private helpers

/** A card's width where the app gives none: 360 points with a pointer, 320 on a touch screen
 * (upstream's dialog demo, `el-dialog`; never wider than 90% of the window).
 * density: upstream's `el-dialog`, 360 with a pointer and 320 on touch; no theme step has either. */
const cardWidth = pointer ? 360 : 320;

/**
 * The box a card dialog sits in, which is `nsh/base`'s `Dialog`'s `style`: centered, `width`
 * across and never wider than 90% of the window. It paints nothing; the card inside does.
 *
 * It is never taller than the window holds inside the safe areas, 24 points
 * clear of either edge (`DialogContent` scrolls its body under that cap): a
 * card that outgrows the window scrolls instead of running off it. While the
 * software keyboard is up the cap is what it leaves, whichever of the home
 * indicator and the keyboard is taller, so a dialog with a field keeps its
 * title and its footer in sight.
 */
function dialogBox(width: number): ViewStyle {
  return {
    margin: "auto",
    width,
    maxWidth: "90%",
    alignSelf: "center",
    // Above the software keyboard, which the fields in a dialog's body raise: the cap is what the
    // keyboard leaves, read as a frame so it follows the height as it animates (a `calc()` of it
    // could not be combined with the safe areas in one value).
    maxHeight:
      windowSize().height -
      safeArea().top -
      Math.max(safeArea().bottom, keyboardFrame().height) -
      48,
  };
}

/**
 * A dialog's card, filling its box over the backdrop's scrim: the modal face (`finish.modal`: the
 * card's colour, the border's edge and the floating shadow of a menu), the theme's card radius, 20
 * points of padding, its rows 12 apart. A terminal draws its edge alone. `DialogContent` draws its
 * fill, edge and radius as classes (so an app's `class` restyles them); the shadow, the material and
 * the blur stay in the style.
 */
function dialogCard(): ViewStyle {
  const modal = surface("modal").style;
  const glass: ViewStyle = {};
  if (modal.backdropFilter !== undefined) glass.backdropFilter = modal.backdropFilter;
  if (modal.glassEffect !== undefined) glass.glassEffect = modal.glassEffect;
  return {
    flexGrow: 1,
    flexShrink: 1,
    minHeight: 0,
    ...rounded(shape.modal),
    borderWidth: terminal
      ? stroke.hairline
      : surfaceBorderWidth(modal.borderColor as string | undefined),
    padding: 20,
    gap: 12,
    ...(terminal
      ? { borderColor: colors.border }
      : {
          backgroundColor: modal.backgroundColor,
          boxShadow: modal.boxShadow,
          borderColor: modal.borderColor,
          ...glass,
        }),
  };
}

/** The modal surface a card paints: a caller's own fill replaces its material. */
function cardSurface(modal: ResolvedSurface, own: ViewStyle): ResolvedSurface {
  return own.backgroundColor === undefined ? modal : { ...modal, effect: null, platformProps: {} };
}

/** The style keys that place and size a box; everything else paints or lays out its content. */
const BOX_KEYS =
  /^(margin|flex$|flexGrow|flexShrink|flexBasis|alignSelf|position|zIndex|inset)|^(min|max)?(width|height)$|^(top|bottom|left|right|start|end)$/i;

/** A caller's `style` parted into what places the dialog's box and what goes on its card. */
function splitStyle(style: StyleProp<ViewStyle>): { box: ViewStyle; card: ViewStyle } {
  const box: Record<string, unknown> = {};
  const card: Record<string, unknown> = {};
  const add = (layer: unknown) => {
    if (Array.isArray(layer)) {
      for (const inner of layer) add(inner);
    } else if (layer && typeof layer === "object") {
      for (const [key, value] of Object.entries(layer)) {
        (BOX_KEYS.test(key) ? box : card)[key] = value;
      }
    }
  };
  add(style);
  return { box: box as ViewStyle, card: card as ViewStyle };
}

type DialogContextValue = OpenState<DialogOpenChangeReason> &
  Pick<DialogProps, "onOpen" | "onClose" | "onCancel"> & {
    /** Where `DialogFooter` leaves its row: `DialogContent` draws it under the scrolling body. */
    footer: Signal<JSX.Element | null>;
    setFooter: (node: JSX.Element | null) => void;
  };

const DialogContext = context<DialogContextValue | null>(null);

function useDialog() {
  const ctx = DialogContext();
  if (!ctx) throw new Error("Dialog parts must be used within <Dialog>");
  return ctx;
}
