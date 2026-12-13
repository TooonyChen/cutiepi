// The browser as a block of the conversation: who holds it, the live view
// (a web view of the daemon's view link, which signs itself in), a pill to
// take over or hand back, and a full-window view with the same bar (shadcn-nsh's Dialog,
// filling the window; Escape closes it).

import { WebView, signal, windowSize } from "nsh";
import { Dialog, DialogContent } from "../components/ui/dialog";
import { AgentScreen } from "../components/AgentScreen";
import type { Store } from "../data/store";
import { s } from "../strings";

function LiveView(props: { link: string }) {
  return <WebView src={props.link} class="absolute inset-0" scrollable={false} />;
}

export function BrowserBlock(props: { store: Store }) {
  const expanded = signal(false);
  const state = () => props.store.browser();
  const userHolds = () => state()?.control === "user";
  const screen = (fill: boolean) => (
    <AgentScreen
      fill={fill}
      controlLabel={userHolds() ? s.youOperating : s.assistantOperating}
      action={userHolds() ? s.handBack : s.takeOver}
      actionAccent={userHolds()}
      onAction={() => void (userHolds() ? props.store.handback() : props.store.takeover())}
      expanded={fill}
      expandLabel={fill ? s.collapse : s.expand}
      onExpand={() => expanded.set(!fill)}
      caption={s.browserCaptionFor(state()?.task)}
      aspect={16 / 10}
    >
      <LiveView link={state()?.viewLink ?? ""} />
    </AgentScreen>
  );
  return (
    <>
      {expanded() ? null : screen(false)}
      <Dialog open={expanded()} onOpenChange={(open) => expanded.set(open)}>
        <DialogContent
          scroll={false}
          width={windowSize().width}
          accessibilityLabel={s.browserCaptionFor(state()?.task)}
          testID="browser-full"
          class="flex-col bg-page p-4 pt-[calc(env(safe-area-inset-top)+12px)] pb-[calc(env(safe-area-inset-bottom)+12px)]"
          style={{
            width: windowSize().width,
            maxWidth: windowSize().width,
            height: windowSize().height,
            maxHeight: windowSize().height,
            margin: 0,
            borderRadius: 0,
            borderWidth: 0,
            gap: 0,
          }}
        >
          {/* <If>, not a ternary: the content is built when the dialog mounts, while it is closed. */}
          <If when={expanded()}>{screen(true)}</If>
        </DialogContent>
      </Dialog>
    </>
  );
}
