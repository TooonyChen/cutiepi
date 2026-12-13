import { mount } from "nsh";
import { CodeBlock } from "../../components/CodeBlock";
import * as data from "../../gallery/data";
import { Harness, log } from "./Log";

mount(() => (
  <Harness>
    <CodeBlock lines={data.codeLines} filename="churn.ts" onCopy={(text) => log(`copy:${text.length}`)} testID="listing" />
    <CodeBlock variant="diff" diff={data.codeDiff} filename="churn.diff" testID="diff" />
    <CodeBlock lines={["<b>x</b> **y** [z](https://example.com)"]} numbered={false} highlight={false} filename="Output" testID="plain" />
  </Harness>
));
