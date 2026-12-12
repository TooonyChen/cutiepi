import { mount, signal } from "nsh";
import { StreamingText } from "../../components/StreamingText";
import { ThinkingState } from "../../components/ThinkingState";
import * as data from "../../gallery/data";
import { Button } from "../../components/Button";
import { Harness, log } from "./Log";

const streaming = signal(true);

mount(() => (
  <Harness>
    <ThinkingState
      variant="coding"
      working={false}
      activeLabel="Running tools"
      doneLabel="Ran 3 tools"
      rows={data.codingTrace}
      onExpandedChange={(e) => log(`expanded:${e}`)}
      onRowPress={(row) => log(`row:${row.primary}`)}
    />
    <StreamingText
      markdown={streaming() ? "Your **review** moves" : data.reply}
      streaming={streaming()}
      sources={data.replySources}
      followUps={data.followUps}
      onFollowUp={(text) => log(`followUp:${text}`)}
      onAction={(a) => log(`action:${a}`)}
    />
    <Button label="Finish" onPress={() => streaming.set(false)} />
  </Harness>
));
