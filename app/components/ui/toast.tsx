// A toast: the banner, the queue and the stack. The banner's look is private to this file.
// Derived from NSH examples/nsh-gallery-ui (Apache-2.0, © Longbridge); modified. See NOTICE.

import type { JSX, TextStyle, ViewStyle } from "nsh";
import { announce, computed, Overlay, signal, split, Text, View, windowSize } from "nsh";
import {
  Toast as BaseToast,
  ToastManager,
  ToastStack,
  type ToastEntry,
  type ToastProps as BaseToastProps,
} from "nsh/base";
import { t } from "nsh/i18n";

import {
  colors,
  control,
  feedback,
  motion,
  rounded,
  surface,
  surfaceBorderWidth,
  terminal,
  font,
  shape,
} from "../../lib/ui/theme";
import { Button } from "./button";
import { CircleCheck, CircleX, Icon, Info, TriangleAlert, X, type IconNode } from "../../lib/ui/icons";
import { joinClass, lookClasses } from "../../lib/ui/look";
import { motionClass, pressTransition } from "../../lib/ui/motion";
import { MaterialLayer } from "../../lib/ui/surface";
import { partTestID, pointer } from "../../lib/ui/utils";
import { Spinner } from "./spinner";

/**
 * `nsh/base`'s Toast in the look of `toastLook`. Every base prop passes through; `style` goes
 * over the look's. Without `children`, it draws `title` and `description` in `toastTitle` and
 * `toastText`; with them, the children are drawn as given.
 */
export type ToastProps = Omit<BaseToastProps, "children"> & {
  /** Convenience title when `children` is omitted. */
  title?: string;
  /** Convenience description when `children` is omitted. */
  description?: string;
  children?: JSX.Element;
};

/** What a toast is about. Sonner's names: `success`, `error`, `warning`, `info`, `loading`. */
export type ToastType = "success" | "error" | "warning" | "info" | "loading";

/** The action a toast offers (`ToastOptions.action`). `label` is what `onDismiss` hears when it closes the toast. */
export interface ToastActionOptions {
  label: string;
  onClick?: () => void;
}

/**
 * What `toast` takes, after sonner: an id to replace, a description, how long it stays
 * (`Infinity` until dismissed), a type, an action, a close button. `progress` is the bar under
 * the text (0 to 1); sonner has no progress, and the upload scene needs one.
 */
export interface ToastOptions {
  id?: string;
  description?: string;
  /** Milliseconds it stays. Omitted is 4000, sonner's default. `Infinity` stays until dismissed. */
  duration?: number;
  type?: ToastType;
  action?: ToastActionOptions;
  /**
   * `true` is a close button labelled with `ui.close` (`Close`, in the app's language); a string
   * is that button's accessible label.
   */
  closeButton?: boolean | string;
  /** A bar under the text, 0 to 1. `null` clears it. */
  progress?: number | null;
  /** Called once the toast is gone. The action's label when that closed it, otherwise `null`. */
  onDismiss?: (reason: string | null) => void;
  /** The toast's test id; its mark is `<testID>-spinner` while loading, `<testID>-icon` after. */
  testID?: string;
}

/** A change `toast.update` applies in place. `null` clears `description`, `action` or `progress`. */
export type ToastUpdate = {
  title?: string;
  description?: string | null;
  type?: ToastType;
  action?: ToastActionOptions | null;
  closeButton?: boolean | string;
  progress?: number | null;
  duration?: number;
};

/** One moment of the queue, for a log. `expanded` is the stack opening or closing. */
export interface ToastEvent {
  phase: "push" | "presented" | "ending" | "removed" | "expanded";
  id?: string;
  expanded?: boolean;
}

/** A toast banner. */
export function Toast(props: ToastProps) {
  const [, rest] = split(props, [
    "title",
    "description",
    "children",
    "style",
    "class",
    "classList",
  ]);
  // Each look is split once per read, and its class and rest both come from that one split.
  const frame = computed(() => lookClasses(toastLook()));
  const title = computed(() => lookClasses(toastTitle()));
  const text = computed(() => lookClasses(toastText()));
  return (
    <BaseToast
      {...rest}
      class={joinClass(joinClass(frame().class, toastInk()), props.class)}
      classList={props.classList}
      style={[frame().rest, props.style ?? null]}
    >
      {props.children ?? (
        <View style={toastTextColumn}>
          {props.title ? (
            <Text class={title().class} style={title().rest}>
              {props.title}
            </Text>
          ) : null}
          {props.description ? (
            <Text class={text().class} style={text().rest}>
              {props.description}
            </Text>
          ) : null}
        </View>
      )}
    </BaseToast>
  );
}

/** What `ToastAction` takes: the words on the button, and what pressing it does. */
export type ToastActionProps = {
  /** The words on the button; a toast's dismissal reason when that button closes it. */
  label: string;
  /** Runs when it is pressed. */
  onPress: () => void;
  /** Its test id. */
  testID?: string;
};

/**
 * The action button of a toast (an Undo, a Retry): the theme's primary `Button`, sized by the
 * toast — the default step with a pointer, the small one on a touch screen (`sm`'s height, a hit
 * slop making the target 44).
 *
 * density: the pointer takes the button's `default` step with 10 points of side padding, the touch
 * screen its `sm` one; no `metrics.height` step is that pair (`sm` is 24/32, `md` 28/40, `lg`
 * 32/48).
 */
export function ToastAction(props: ToastActionProps) {
  return (
    <Button
      variant="default"
      size={pointer ? "default" : "sm"}
      style={pointer ? toastActionInset : undefined}
      onPress={props.onPress}
      testID={props.testID}
    >
      {props.label}
    </Button>
  );
}

/** Hears every push, present, end, removal and expand. Returns the unsubscribe. */
export function onToastEvent(listener: (event: ToastEvent) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Shows a toast and returns its id (`toast-1`, `toast-2`, …, or `options.id`). The same id
 * replaces the toast that held it. `toast.success` and the other types set `type`.
 */
export function toast(title: string, options?: ToastOptions): string {
  return raise(title, options);
}

toast.success = (title: string, options?: ToastOptions) =>
  raise(title, { ...options, type: "success" });
toast.error = (title: string, options?: ToastOptions) =>
  raise(title, { ...options, type: "error" });
toast.warning = (title: string, options?: ToastOptions) =>
  raise(title, { ...options, type: "warning" });
toast.info = (title: string, options?: ToastOptions) => raise(title, { ...options, type: "info" });
toast.loading = (title: string, options?: ToastOptions) =>
  raise(title, { ...options, type: "loading" });

/**
 * Changes the toast `id` where it is, without showing it again (a loading note becoming its
 * result, a bar moving). A finite `duration` starts a new wait beside the one the push set.
 * False when no such toast is showing.
 */
toast.update = (id: string, change: ToastUpdate): boolean => {
  const record = records()[id];
  if (!record) return false;
  // nsh/base reads a toast's label when it shows, once. An update that changes the text needs
  // its own announcement; an unrelated change (a bar moving) must not repeat the old one.
  const before = [record.title, record.description].filter(Boolean).join(". ");
  const next: ToastRecord = { ...record };
  if (change.title !== undefined) next.title = change.title;
  if ("description" in change) {
    if (change.description) next.description = change.description;
    else delete next.description;
  }
  if ("type" in change) next.type = change.type;
  if ("action" in change) {
    if (change.action) next.action = change.action;
    else delete next.action;
  }
  if ("closeButton" in change) next.closeButton = change.closeButton;
  if ("progress" in change) {
    if (change.progress === null || change.progress === undefined) delete next.progress;
    else next.progress = change.progress;
  }
  remember(id, next);
  const after = [next.title, next.description].filter(Boolean).join(". ");
  if (after && after !== before) announce(after);
  if (change.duration !== undefined) {
    if (Number.isFinite(change.duration)) lingering.set(id, change.duration);
    else lingering.delete(id);
  }
  return true;
};

/** Closes the toast `id`, or every toast when `id` is omitted. */
toast.dismiss = (id?: string) => {
  if (id === undefined) manager.dismissAll();
  else manager.dismiss(id);
  run();
};

/** Where the toasts show: the foot of the window, bottom-right when it is at least 700 points wide. */
export function Toaster() {
  const wide = () => windowSize().width >= 700;
  const newest = () =>
    shown()
      .filter((entry) => entry.status !== "ending")
      .at(-1);
  if (terminal) {
    return (
      <ToastStack
        onCancel={() => {
          const id = newest()?.id;
          if (id) toast.dismiss(id);
        }}
      >
        <Each of={shown()} key={(entry) => entry.id}>
          {(entry) => <ToastItem entry={entry()} />}
        </Each>
      </ToastStack>
    );
  }
  return (
    <Overlay
      style={{
        pointerEvents: "box-none",
        left: 0,
        right: 0,
        bottom: 0,
        padding: 16,
        paddingBottom: "calc(env(safe-area-inset-bottom) + 16px)",
        // Above the software keyboard: a toast that arrives while a field has it would otherwise
        // sit behind the keyboard. `marginBottom` rather than padding, so the space below the
        // stack stays the keyboard's own (a padding would paint the overlay's fill over it).
        marginBottom: "env(keyboard-inset-height)",
        alignItems: wide() ? "flex-end" : "center",
      }}
    >
      <ToastStack
        placement={wide() ? "bottomRight" : "bottomCenter"}
        style={{ width: 340, maxWidth: "100%" }}
        onExpandedChange={({ expanded: open }) => {
          expanded.set(open);
          emit({ phase: "expanded", expanded: open });
        }}
        onCancel={() => {
          const id = newest()?.id;
          if (id) toast.dismiss(id);
        }}
      >
        <Each of={shown()} key={(entry) => entry.id}>
          {(entry) => <ToastItem entry={entry()} />}
        </Each>
      </ToastStack>
    </Overlay>
  );
}

// Private helpers

/**
 * A toast (`nsh/base`'s `Toast`'s look): a row 12 points apart on the overlay surface
 * (`surface("overlay")`, a popover's, as sonner draws it), the theme's `popup.corner`, edge
 * width following the surface's border (zero where transparent), 12 by 14 points of padding. Its title takes `toastTitle`,
 * its description `toastText`. The fill, edge, corner and ink become classes (`lookClasses`), so an
 * app's `class` reaches them.
 */
function toastLook(): ViewStyle {
  const face = surface("overlay").style;
  const edge = face.borderColor;
  return {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 12,
    paddingHorizontal: 14,
    ...rounded(control("popup").corner),
    borderWidth: surfaceBorderWidth(typeof edge === "string" ? edge : undefined),
    ...face,
  };
}

/** A toast's title: 14 points semibold, in the overlay surface's ink. */
/** The card's ink as a class on the card: an app's `text-…` after it recolours the title and the
 * description, which would not happen if the ink sat on the texts themselves. */
function toastInk(): string {
  return lookClasses({ color: surface("overlay").ink } as TextStyle).class;
}

function toastTitle(): TextStyle {
  // No type role has this size: a toast's title is 14 in both tiers.
  return { fontSize: 14, fontWeight: font.weight("title") };
}

/** A toast's description: 13 points in the overlay surface's ink, its figures tabular. */
function toastText(): TextStyle {
  // No type role has this size: a toast's description is 13 in both tiers.
  return { fontSize: 13, fontVariant: ["tabular-nums"] };
}

/**
 * The size of a toast's action: 10 points of padding at its sides with a pointer (the `default`
 * button has 12); `small` on a touch screen (the theme's small height, a hit slop making the
 * target 44), so the toast stays a compact row.
 *
 * density: the same step `ToastAction` takes (the `default` button with a pointer, `sm` on touch);
 * no `metrics.height` step is that pair.
 */
const toastActionInset: ViewStyle = { paddingHorizontal: 10 };

/** A toast's close button (its cross): a circle 24 points across (the theme's
 * `radius-lg` corners, half its side in the NSH Gallery theme), bare until the
 * pointer is over it, sinking by `press.compactScale` while pressed (none with reduced
 * motion); keyboard focus `feedback.focusRing()`. */
function toastCloseLook() {
  const look = lookClasses({
    width: 24,
    height: 24,
    alignItems: "center",
    justifyContent: "center",
    ...rounded(shape.container),
    ...pressTransition("background-color"),
  } as ViewStyle);
  // Read where the cross is drawn, so a theme switch redraws them.
  const hover = (): ViewStyle => feedback.hoverStyle("foreground");
  const active = (): ViewStyle =>
    feedback.press("ghost", { compact: true, ink: "foreground" }).activeStyle;
  return {
    get class(): string {
      return [
        look.class,
        lookClasses(hover(), "hover").class,
        lookClasses(active(), "active").class,
      ]
        .filter(Boolean)
        .join(" ");
    },
    style: look.rest,
    get hoverStyle(): ViewStyle | undefined {
      return lookClasses(hover()).rest;
    },
    get activeStyle(): ViewStyle | undefined {
      return lookClasses(active()).rest;
    },
    get focusVisibleStyle(): ViewStyle {
      return feedback.focusRing();
    },
  };
}

/** The bar's track: the theme's `track` recipe, 4 points high in the toast's corners. */
function toastProgressTrack(): ViewStyle {
  return {
    height: 4,
    marginTop: 6,
    borderRadius: 2,
    overflow: "hidden",
    backgroundColor: control("track").face,
  };
}

/** The bar's fill: the success colour for a success toast, the theme's primary otherwise. */
function toastProgressFill(type: ToastType | undefined): ViewStyle {
  return {
    height: 4,
    borderRadius: 2,
    backgroundColor: type === "success" ? colors.success : colors.primary,
  };
}

/** The column that holds `title` and `description`: it takes the row's room and may shrink. */
const toastTextColumn: ViewStyle = { flex: 1, gap: 2, minWidth: 0 };

/** What one toast shows. The manager holds the id; this holds the words. */
interface ToastRecord {
  title: string;
  description?: string;
  type?: ToastType;
  action?: ToastActionOptions;
  closeButton?: boolean | string;
  progress?: number;
  onDismiss?: (reason: string | null) => void;
  testID?: string;
}

const kinds: Record<Exclude<ToastType, "loading">, { icon: IconNode; tint: () => string }> = {
  success: { icon: CircleCheck, tint: () => colors.success },
  error: { icon: CircleX, tint: () => colors.destructive },
  warning: { icon: TriangleAlert, tint: () => colors.warning },
  info: { icon: Info, tint: () => colors.info },
};

/** How many show at once, and how often the lifecycle advances. */
const LIMIT = 3;
const TICK = 50;
/** Sonner's default: four seconds, then it leaves. */
const DEFAULT_DURATION = 4000;

/**
 * The toasts there are: one store per process, as sonner's one `Toaster` — an app mounts `Toaster`
 * once, and a second one would show the same toasts rather than its own.
 */
const manager = new ToastManager(terminal ? { exitDuration: 0 } : undefined);
const shown = signal<ToastEntry[]>([]);
const expanded = signal(false);
const records = signal<Record<string, ToastRecord>>({});
const reasons = new Map<string, string>();
/** Time left for a toast whose duration changed after it was pushed. The manager keeps the
 * timeout from the push, so a new finite duration counts here. A finite timeout from the push
 * itself is not cleared. */
const lingering = new Map<string, number>();
const listeners = new Set<(event: ToastEvent) => void>();
let ticking: ReturnType<typeof setInterval> | undefined;
let count = 0;

function emit(event: ToastEvent) {
  for (const listener of listeners) listener(event);
}

function sync() {
  shown.set(manager.visible(LIMIT));
}

function tick() {
  if (!expanded()) {
    for (const [id, left] of lingering) {
      if (left - TICK > 0) lingering.set(id, left - TICK);
      else {
        lingering.delete(id);
        manager.dismiss(id);
      }
    }
  }
  const advanced = manager.advance(expanded());
  for (const id of advanced.presented) emit({ phase: "presented", id });
  for (const id of advanced.ending) emit({ phase: "ending", id });
  for (const gone of advanced.removed) {
    const reason = reasons.get(gone.id) ?? null;
    const record = records()[gone.id];
    reasons.delete(gone.id);
    lingering.delete(gone.id);
    const { [gone.id]: _dropped, ...rest } = records();
    records.set(rest);
    record?.onDismiss?.(reason);
    emit({ phase: "removed", id: gone.id });
  }
  if (advanced.changed) sync();
  if (manager.isEmpty() && ticking !== undefined) {
    clearInterval(ticking);
    ticking = undefined;
  }
}

function run() {
  sync();
  ticking ??= setInterval(tick, TICK);
}

function timeoutOf(duration: number | undefined): number | undefined {
  const value = duration ?? DEFAULT_DURATION;
  return Number.isFinite(value) ? value : undefined;
}

function remember(id: string, record: ToastRecord) {
  records.set({ ...records(), [id]: record });
}

function raise(title: string, options?: ToastOptions): string {
  const id = options?.id ?? `toast-${++count}`;
  const previous = records()[id];
  if (previous) {
    reasons.delete(id);
    lingering.delete(id);
    previous.onDismiss?.(null);
  }
  if (terminal) for (const entry of shown()) if (entry.id !== id) manager.dismiss(entry.id);
  const record: ToastRecord = { title, onDismiss: options?.onDismiss, testID: options?.testID };
  if (options?.description) record.description = options.description;
  if (options?.type) record.type = options.type;
  if (options?.action) record.action = options.action;
  if (options?.closeButton) record.closeButton = options.closeButton;
  if (typeof options?.progress === "number") record.progress = options.progress;
  remember(id, record);
  manager.push(id, id, { timeout: timeoutOf(options?.duration) });
  emit({ phase: "push", id });
  run();
  return id;
}

function choose(id: string, label: string) {
  records()[id]?.action?.onClick?.();
  reasons.set(id, label);
  toast.dismiss(id);
}

/** The close button's accessible label: the app's own words first, then `ui.close`. */
function closeLabel(value: boolean | string | undefined): string | undefined {
  if (!value) return undefined;
  return typeof value === "string" ? value : t("ui.close");
}

/** The mark of a type: a spinner while loading, a lucide glyph otherwise. */
function KindMark(props: { type: ToastType; testID?: string }) {
  const spec = () => (props.type === "loading" ? undefined : kinds[props.type]);
  return (
    <If
      when={props.type === "loading"}
      else={
        <If when={spec()}>
          {(entry) => (
            <View testID={partTestID(props.testID, "icon")} style={{ flexShrink: 0 }}>
              <Icon icon={entry().icon} size={18} tint={entry().tint()} />
            </View>
          )}
        </If>
      }
    >
      <Spinner
        testID={partTestID(props.testID, "spinner")}
        diameter={18}
        tint={surface("overlay").ink}
      />
    </If>
  );
}

/** One toast in the stack. */
function ToastItem(props: { entry: ToastEntry }) {
  const record = (): ToastRecord => records()[props.entry.id] ?? { title: "" };
  const type = () => record().type;
  const progress = () => record().progress;
  const action = () => record().action;
  const close = () => closeLabel(record().closeButton);
  const title = computed(() => lookClasses(toastTitle()));
  const text = computed(() => lookClasses(toastText()));
  const track = computed(() => lookClasses(toastProgressTrack()));
  const fill = computed(() => lookClasses(toastProgressFill(type())));
  return (
    <Toast
      testID={record().testID}
      transitionStatus={props.entry.status}
      accessibilityLabel={[record().title, record().description].filter(Boolean).join(". ")}
      onDismissRequest={() => toast.dismiss(props.entry.id)}
      class={motionClass("all", motion.fast)}
      startingClass="opacity-0 translate-y-4"
      endingClass="opacity-0 scale-95"
      swipingClass="transition-none"
    >
      <MaterialLayer look={() => surface("overlay")} corner={() => toastLook()} />
      <If when={type()}>
        <KindMark type={type()!} testID={record().testID} />
      </If>
      <View style={toastTextColumn}>
        <Text class={title().class} style={title().rest}>
          {record().title}
        </Text>
        <If when={record().description}>
          <Text class={text().class} style={text().rest}>
            {record().description}
          </Text>
        </If>
        <If when={progress() !== undefined}>
          <View class={track().class} style={track().rest}>
            <View
              // The fill's side follows the reading direction: `scaleX` turns about the bar's
              // reading start, the left edge left to right.
              class={joinClass("origin-left rtl:origin-right", fill().class)}
              style={{
                ...fill().rest,
                transform: [{ scaleX: Math.max(0, Math.min(1, progress() ?? 0)) }],
              }}
            />
          </View>
        </If>
      </View>
      <If when={action()}>
        <ToastAction
          label={action()!.label}
          onPress={() => choose(props.entry.id, action()!.label)}
        />
      </If>
      <If when={close()}>
        <View
          role="button"
          accessibilityLabel={close()}
          onPress={() => toast.dismiss(props.entry.id)}
          {...toastCloseLook()}
        >
          <Icon icon={X} size={14} tint={surface("overlay").ink} />
        </View>
      </If>
    </Toast>
  );
}
