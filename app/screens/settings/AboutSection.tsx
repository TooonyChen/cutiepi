// 关于: the app and the daemon's versions, the source code, and the licenses.

import { Text, View, appInfo, openUrl } from "nsh";
import { Button } from "../../components/Button";
import type { Status } from "../../data/types";
import { s } from "../../strings";
import { Row } from "./common";

export const REPOSITORY_URL = "https://github.com/TooonyChen/cutiepi";

export function AboutSection(props: { status: Status | null }) {
  return (
    <View>
      <Row title={s.appName} description={s.aboutHint} testID="settings-row-about">
        <View />
      </Row>
      <Row title={s.appVersion}>
        <Text class="text-[13px] tabular-nums text-ink-2">{appInfo().version}</Text>
      </Row>
      <Row title={s.daemonVersion}>
        <Text class="text-[13px] tabular-nums text-ink-2">{props.status?.version ?? s.unknown}</Text>
      </Row>
      <Row title={s.repository} description={s.repositoryHint} testID="settings-row-repository">
        <Button
          variant="secondary"
          size="sm"
          label={s.open}
          onPress={() => void openUrl(REPOSITORY_URL).catch(() => undefined)}
          accessibilityLabel={s.fieldOf(s.repository, s.open)}
          testID="settings-repository"
        />
      </Row>
      <Row title={s.licenses} stacked>
        <View class="gap-1.5">
          <Text class="text-[12.5px] leading-[19px] text-ink-2">{s.licenseCutiepi}</Text>
          <Text class="text-[12.5px] leading-[19px] text-ink-2">{s.licenseBeautiful}</Text>
          <Text class="text-[12.5px] leading-[19px] text-ink-2">{s.licenseShadcn}</Text>
        </View>
      </Row>
    </View>
  );
}
