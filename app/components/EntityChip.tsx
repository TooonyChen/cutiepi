// Ported to NSH from Beautiful UI (MIT, (c) 2026 Shane Levine).
// An inline entity reference: a monogram disc and a name in a soft field
// pill, naming a supplier, a person or a record inside running text. Placed
// inside a <Text>, it sits in the line as an inline view.

import { Text, View } from "nsh";
import { shadow } from "../theme/tokens";

export function Monogram(props: { children: string; color?: string; size?: number }) {
  const size = () => props.size ?? 16;
  return (
    <View
      class="shrink-0 items-center justify-center rounded-full"
      style={{ width: size(), height: size(), backgroundColor: props.color ?? "#e08a3c" }}
    >
      <Text class="text-[9px] font-semibold leading-none text-white">{props.children}</Text>
    </View>
  );
}

export type EntityChipProps = {
  name: string;
  /** A CSS colour for the monogram disc. */
  color?: string;
  /** Defaults to the name's first letter. */
  monogram?: string;
};

export function EntityChip(props: EntityChipProps) {
  return (
    <View
      class={`mx-0.5 flex-row items-center gap-1 self-start rounded-full bg-field py-px pl-[3px] pr-1.5 align-middle ${shadow.hairline}`}
    >
      <Monogram color={props.color}>{props.monogram ?? props.name.charAt(0)}</Monogram>
      <Text class="text-[12px] font-medium leading-[18px] text-ink">{props.name}</Text>
    </View>
  );
}
