// 通用: the name this device calls the person, the language and the appearance. All three
// are kept on this device (data/prefs.ts) and apply at once.

import { View } from "nsh";
import { SettingsRow } from "../../components/SettingsRow";
import { Input } from "../../components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "../../components/ui/tabs";
import type { Appearance, Language, PrefsStore } from "../../data/prefs";
import { s } from "../../strings";

export function GeneralSection(props: { prefs: PrefsStore; compact?: boolean }) {
  const p = () => props.prefs.prefs();
  return (
    <View>
      <SettingsRow title={s.nameLabel} description={s.nameHint} stacked={props.compact} testID="settings-row-name">
        <Input
          value={p().name}
          onChange={({ value }) => void props.prefs.setName(value)}
          placeholder={s.defaultName}
          accessibilityLabel={s.nameLabel}
          autoCorrect={false}
          style={{ width: props.compact ? undefined : 220 }}
        />
      </SettingsRow>
      <SettingsRow title={s.languageLabel} description={s.languageHint} stacked={props.compact} testID="settings-row-language">
        <Tabs value={p().language} onValueChange={(value) => void props.prefs.setLanguage(value as Language)}>
          <TabsList accessibilityLabel={s.languageLabel}>
            <TabsTrigger value="system">{s.followSystem}</TabsTrigger>
            <TabsTrigger value="zh">{s.langZh}</TabsTrigger>
            <TabsTrigger value="en">{s.langEn}</TabsTrigger>
          </TabsList>
        </Tabs>
      </SettingsRow>
      <SettingsRow title={s.appearanceLabel} description={s.appearanceHint} stacked={props.compact} testID="settings-row-appearance">
        <Tabs value={p().appearance} onValueChange={(value) => void props.prefs.setAppearance(value as Appearance)}>
          <TabsList accessibilityLabel={s.appearanceLabel}>
            <TabsTrigger value="system">{s.followSystem}</TabsTrigger>
            <TabsTrigger value="light">{s.light}</TabsTrigger>
            <TabsTrigger value="dark">{s.dark}</TabsTrigger>
          </TabsList>
        </Tabs>
      </SettingsRow>
    </View>
  );
}
