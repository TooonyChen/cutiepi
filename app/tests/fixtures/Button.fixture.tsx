import { mount } from "nsh";
import { Button } from "../../components/Button";
import { Harness, log } from "./Log";

mount(() => (
  <Harness>
    <Button label="Continue" variant="accent" size="sm" onPress={() => log("onPress")} />
    <Button label="Locked" variant="primary" disabled onPress={() => log("locked")} />
  </Harness>
));
