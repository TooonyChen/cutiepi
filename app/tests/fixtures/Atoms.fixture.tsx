import { mount } from "nsh";
import { LoadingState } from "../../components/LoadingState";
import { Shimmer } from "../../components/Shimmer";
import { StreamText } from "../../components/StreamText";
import { Harness, log } from "./Log";

mount(() => (
  <Harness>
    <Shimmer class="text-[13px]">Reading your calendar</Shimmer>
    <StreamText text="Hello from the stream." onDone={() => log("onDone")} />
    <LoadingState label="Syncing mail" elapsed={65.25} />
  </Harness>
));
