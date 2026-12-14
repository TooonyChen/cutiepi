// Pieces the activity page, the sidebar and a follow-up's page share: how a follow-up's state
// and a check's verdict look (a lucide icon in a tone, named for screen readers, a turning
// loader while a check runs), and the list of follow-ups as shadcn-nsh Items, each in a
// Pressable that opens the item's page. Composed here from the libraries' components with
// View and Text, not a component of the kit.

import { Text, View } from "nsh";
import { Icon } from "../components/Icon";
import type { GlyphName } from "../components/icons";
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemSeparator, ItemTitle } from "../components/ui/item";
import { Pressable } from "../components/ui/pressable";
import { followupState, type FollowupState } from "../data/followups";
import { followupWhen } from "../data/format";
import type { Store } from "../data/store";
import type { FollowupView, Verdict } from "../data/types";
import { s } from "../strings";
import { shadow } from "../theme/tokens";

export type Look = { glyph: GlyphName; tone: string; label: string; spin: boolean };

export function stateLook(state: FollowupState): Look {
  switch (state) {
    case "checking":
      return { glyph: "loader", tone: "text-accent-ink", label: s.stateChecking, spin: true };
    case "done":
      return { glyph: "check", tone: "text-green", label: s.stateDone, spin: false };
    case "cancelled":
      return { glyph: "ended", tone: "text-ink-3", label: s.stateCancelled, spin: false };
    case "cannot":
      return { glyph: "cannotCheck", tone: "text-orange", label: s.stateCannot, spin: false };
    case "changed":
      return { glyph: "changed", tone: "text-accent-ink", label: s.stateChanged, spin: false };
    case "watching":
      return { glyph: "watch", tone: "text-ink-3", label: s.stateWatching, spin: false };
  }
}

export function verdictLook(verdict: Verdict): Look {
  switch (verdict) {
    case "changed":
      return { glyph: "changed", tone: "text-accent-ink", label: s.verdictChanged, spin: false };
    case "done":
      return { glyph: "check", tone: "text-green", label: s.verdictDone, spin: false };
    case "unknown":
      return { glyph: "unknown", tone: "text-orange", label: s.verdictUnknown, spin: false };
    default:
      return { glyph: "unchanged", tone: "text-ink-3", label: s.verdictUnchanged, spin: false };
  }
}

/**
 * A check is running on the item: the daemon says so (`checking`), whoever started it, or one was
 * just asked for here (a short turn until the daemon's next word; with a daemon from before
 * `checking`, until the check is recorded).
 */
export const isChecking = (store: Store, item: FollowupView) => item.checking === true || item.id in store.checking();

/** A follow-up's state as the store sees it now. */
export const stateOf = (store: Store, item: FollowupView, now: number) => followupState(item, now, isChecking(store, item));

/** A look's icon, named for screen readers; the loader turns. */
export function LookIcon(props: { look: Look; size?: number; testID?: string }) {
  return (
    <View class={`shrink-0 items-center justify-center ${props.look.tone}`} accessibilityLabel={props.look.label} testID={props.testID}>
      <View
        class={props.look.spin ? "animate-spin" : ""}
        style={props.look.spin ? { animationDuration: 900, animationTimingFunction: "linear" } : {}}
      >
        <Icon glyph={props.look.glyph} size={props.size ?? 16} />
      </View>
    </View>
  );
}

/**
 * Follow-ups as rows on one card, like the activity page's other lists: the state icon, the
 * title, when it was looked at and is looked at next, the last observation in one line (as
 * text), and a chevron. A row opens the item's page.
 */
export function FollowupRows(props: { store: Store; items: FollowupView[]; now: number; onOpen: (id: string) => void }) {
  return (
    <View class={`w-full overflow-hidden rounded-card bg-surface px-1 py-1 ${shadow.card}`}>
      <ItemGroup>
        <Each of={props.items} key={(item: FollowupView) => item.id}>
          {(item, index) => {
            const look = () => stateLook(stateOf(props.store, item(), props.now));
            return (
              <View>
                <If when={index() > 0}>
                  <ItemSeparator />
                </If>
                <Pressable
                  onPress={() => props.onOpen(item().id)}
                  accessibilityLabel={s.labelWithState(item().title, look().label)}
                  testID={`followup-${item().id}`}
                >
                  <Item size="sm" selectable={false}>
                    <ItemMedia>
                      <LookIcon look={look()} testID={`followup-state-${item().id}`} />
                    </ItemMedia>
                    <ItemContent>
                      <ItemTitle>{item().title}</ItemTitle>
                      <ItemDescription style={{ numberOfLines: 1 }}>{followupWhen(item(), props.now)}</ItemDescription>
                      <ItemDescription style={{ numberOfLines: 1 }} testID={`followup-seen-${item().id}`}>
                        {item().lastObservation ?? s.followupNothingSeen}
                      </ItemDescription>
                    </ItemContent>
                    <ItemActions>
                      <View class="text-ink-3">
                        <Icon glyph="chevronRight" size={15} />
                      </View>
                    </ItemActions>
                  </Item>
                </Pressable>
              </View>
            );
          }}
        </Each>
      </ItemGroup>
    </View>
  );
}

/** A plain muted line, as the activity page says that a list is empty. */
export function Quiet(props: { text: string; testID?: string }) {
  return (
    <Text class="px-0.5 text-[12.5px] leading-[19px] text-ink-3" testID={props.testID}>
      {props.text}
    </Text>
  );
}
