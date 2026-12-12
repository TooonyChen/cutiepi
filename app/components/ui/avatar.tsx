// An avatar: picture or named initials on the identity ring (`identityColor`, from the theme).
// Derived from NSH examples/nsh-gallery-ui (Apache-2.0, © Longbridge); modified. See NOTICE.

import type { TextProps, ViewProps, ViewStyle } from "nsh";
import { computed, context, split, Text, token, View } from "nsh";
import {
  Avatar as BaseAvatar,
  AvatarGroup as BaseAvatarGroup,
  type AvatarGroupProps as BaseAvatarGroupProps,
  type AvatarProps as BaseAvatarProps,
} from "nsh/base";

import { colors, font, identityColor, stroke } from "../../lib/ui/theme";
import { joinClass, lookClasses } from "../../lib/ui/look";

/** A look part: the class it wears and the style a class cannot say. */
interface Part {
  class: string;
  rest: ViewStyle | undefined;
}

/**
 * The ring a group draws on every avatar it holds, after shadcn/ui's `ring-2 ring-background`:
 * the cut that sets an avatar into the one it overlaps. It is a class, so an app's `class` on
 * the avatar goes over it.
 */
const GroupRingContext = context<() => Part | null>(() => null);

/**
 * `nsh/base`'s Avatar with identity colors for a named fallback. Every base prop passes through.
 * `name` drives initials and hue via `identityColor`; `src` is the picture, if there is one.
 * `class` and `classList` pass through. `imageClass` and `fallbackClass` replace the look's when
 * the app passes them.
 */
export type AvatarProps = BaseAvatarProps;

/** An avatar: picture or named initials on the identity ring. */
export function Avatar(props: AvatarProps) {
  const [, rest] = split(props, [
    "class",
    "classList",
    "style",
    "fallbackStyle",
    "fallbackClass",
    "imageClass",
  ]);
  // In a group, the avatar wears the group's ring under its own `class`.
  const groupRing = GroupRingContext();
  // One identity per name and appearance, for the class and the style below: `identityColor` runs a
  // hash and three OkLCH conversions, and the two bindings that ask for it ask at the same time.
  // Owned by this avatar, so it goes when the avatar does, and it follows the name and the
  // appearance (light / dark).
  const identity = computed(() => (props.name ? identityColor(props.name) : null));
  // The ring's ground, edge and ink are classes (the identity's hue, computed from the name);
  // the app's `fallbackClass` and `fallbackStyle` go over them.
  const ring = () =>
    identity()
      ? lookClasses({
          backgroundColor: identity()!.background,
          borderWidth: stroke.hairline,
          borderColor: identity()!.border,
          color: identity()!.foreground,
        })
      : null;
  const ringClass = () =>
    ring() ? `rounded-full overflow-hidden items-center justify-center font-semibold` : undefined;
  return (
    <BaseAvatar
      {...rest}
      class={joinClass(groupRing()?.class, props.class)}
      classList={props.classList}
      style={[groupRing()?.rest ?? null, props.style ?? null]}
      imageClass={props.imageClass ?? "rounded-full overflow-hidden"}
      fallbackClass={joinClass(joinClass(ringClass(), ring()?.class), props.fallbackClass)}
      fallbackStyle={[ring()?.rest ?? null, props.fallbackStyle ?? null]}
    />
  );
}

/** Every prop of `nsh/base` AvatarGroup: `limit`, `total` and the overflow's name stay there. */
export type AvatarGroupProps = BaseAvatarGroupProps;

/**
 * A row of avatars that shows the first `limit` and stands for the rest, after shadcn/ui's
 * `AvatarGroup`. The overlap is `-space-x-2`; an app's `class` follows it. The group rings every
 * avatar it holds in the page's background, so an app's `class` on an avatar goes over that ring.
 * The overflow part is a ringed circle too (`overflow` is its content, usually
 * `AvatarGroupCount`); `overflowStyle` goes over that ring.
 */
export function AvatarGroup(props: AvatarGroupProps) {
  const [, rest] = split(props, [
    "class",
    "classList",
    "overflowClass",
    "overflowStyle",
    "children",
  ]);
  // The ring on each avatar held, and the overflow's ring and ground: both classes, so an app's
  // `class` (or `overflowClass`) restyles them. The avatar's ring rounds the host it rings.
  const ring = () =>
    lookClasses({
      // fixed: shadcn's ring-2, the cut that sets an avatar into the one it overlaps.
      borderWidth: 2,
      borderColor: colors.background,
    });
  const held = (): Part => {
    const cut = ring();
    return { class: `${cut.class} rounded-full`, rest: cut.rest };
  };
  const overflow = () =>
    lookClasses({
      // fixed: shadcn's ring-2, the gap that sets the count into the avatars it counts.
      borderWidth: 2,
      borderColor: colors.background,
      backgroundColor: token("muted"),
    });
  return (
    <GroupRingContext.Provider value={held}>
      <BaseAvatarGroup
        {...rest}
        class={joinClass("flex-row items-center -space-x-2", props.class)}
        classList={props.classList}
        overflowClass={joinClass(
          joinClass("relative shrink-0 items-center justify-center rounded-full", overflow().class),
          props.overflowClass,
        )}
        overflowStyle={[overflow().rest, props.overflowStyle ?? null]}
      >
        {props.children}
      </BaseAvatarGroup>
    </GroupRingContext.Provider>
  );
}

/** The count's props: a text's. */
export type AvatarGroupCountProps = TextProps;

/** The people the group does not show ("+3"), drawn inside `AvatarGroup`'s overflow part. */
export function AvatarGroupCount(props: AvatarGroupCountProps) {
  const [, rest] = split(props, ["children", "class", "classList", "style"]);
  const ink = () => lookClasses({ color: colors.mutedForeground });
  return (
    <Text
      {...rest}
      class={joinClass(ink().class, props.class)}
      classList={props.classList}
      style={[
        {
          // No type role has this size: an avatar's count is 12 in both tiers.
          fontSize: 12,
          fontWeight: font.weight("title"),
          fontVariant: ["tabular-nums"],
        },
        props.style ?? null,
      ]}
    >
      {props.children}
    </Text>
  );
}

/** The badge's props: a view's. Put it inside `Avatar`; the avatar does not clip it. */
export type AvatarBadgeProps = ViewProps;

/**
 * A presence mark on an avatar's end-bottom corner, after shadcn/ui's `AvatarBadge`: a small
 * circle ringed in the page's background. Pass `style.backgroundColor` for the presence color.
 * It is not a status: say the presence in the avatar's `accessibilityLabel`.
 */
export function AvatarBadge(props: AvatarBadgeProps) {
  const [, rest] = split(props, ["children", "class", "classList", "style"]);
  // The dot's ring, ground and corners are classes; an app's `style` (its presence color) goes
  // over them.
  const look = () =>
    lookClasses({
      position: "absolute",
      end: 0,
      bottom: 0,
      width: 10,
      height: 10,
      borderRadius: 5,
      // fixed: shadcn's ring-2, the cut a status dot makes in the avatar it sits on.
      borderWidth: 2,
      borderColor: colors.background,
      backgroundColor: colors.primary,
    });
  return (
    <View
      {...rest}
      class={joinClass(look().class, props.class)}
      classList={props.classList}
      style={[look().rest, props.style ?? null]}
    >
      {props.children}
    </View>
  );
}
