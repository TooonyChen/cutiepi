// The browser as a block of the conversation: who holds it, the live view
// (a web view of the daemon's view link, which signs itself in), a pill to
// take over or hand back, and a full-window view with the same bar.

import { WebView, signal } from "nsh";
import { Dialog } from "nsh/base";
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
      <Dialog
        open={expanded()}
        animation="fade"
        onOpenChange={(e) => expanded.set(e.open)}
        accessibilityLabel={s.browserCaptionFor(state()?.task)}
        class="h-full w-full flex-col bg-page p-4 pt-[calc(env(safe-area-inset-top)+12px)] pb-[calc(env(safe-area-inset-bottom)+12px)]"
      >
        {expanded() ? screen(true) : null}
      </Dialog>
    </>
  );
}
