// A tiny harness for the test fixtures: the component under test, and a line
// that shows the last callback so a test can read it from the screen.

import type { JSX } from "nsh";
import { Text, View, signal } from "nsh";
import { baseText } from "../../theme/tokens";

export const last = signal("none");
export const log = (event: string) => last.set(event);

export function Harness(props: { children: JSX.Element }) {
  return (
    <View class={`flex-1 gap-4 bg-page p-4 ${baseText}`}>
      {props.children}
      <Text testID="log">{`log: ${last()}`}</Text>
    </View>
  );
}
