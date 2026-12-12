// The composer as the app uses it (no plus, no mic, no models) next to the
// gallery's full one, each with its measured height printed under it.

import { Text, View, mount, signal } from "nsh";
import { PromptBar } from "../../components/PromptBar";
import { baseText } from "../../theme/tokens";

const bare = signal(0);
const full = signal(0);

mount(() => (
  <View class={`flex-1 gap-4 p-6 ${baseText}`}>
    <View onLayout={(e) => bare.set(Math.round(e.bounds.size.height))}>
      <PromptBar tall hideAttach hideDictation labels={{ placeholder: "bare" }} />
    </View>
    <Text>{`bare height: ${bare()}`}</Text>
    <View onLayout={(e) => full.set(Math.round(e.bounds.size.height))}>
      <PromptBar tall models={[{ key: "m", name: "Model", tag: "" }]} model="m" labels={{ placeholder: "full" }} />
    </View>
    <Text>{`full height: ${full()}`}</Text>
  </View>
));
