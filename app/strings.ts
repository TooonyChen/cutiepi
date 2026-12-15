// Every word the app shows, in Chinese and English. The text lives in locales/app.yml and is
// read through nsh/i18n's t(), so reading a value follows the language shown: a view that
// shows `s.x` changes when the language changes. Screens use `s`, never t() directly.

import { t } from "nsh/i18n";

type Key = Parameters<typeof t>[0];
/** A key built at run time (a month or a weekday by number). */
const dynamic = (key: string): string => t(key as Key);

const monthName = (m: number) => dynamic(`app.month${m}`);

export const s = {
  get appName() {
    return t("app.appName");
  },
  get navChat() {
    return t("app.navChat");
  },
  get navActivity() {
    return t("app.navActivity");
  },
  get navMemory() {
    return t("app.navMemory");
  },
  get watching() {
    return t("app.watching");
  },
  waitingBadge: (n: number) => t("app.waitingBadge", { n }),
  get more() {
    return t("app.more");
  },
  get menu() {
    return t("app.menu");
  },
  get tidyContext() {
    return t("app.tidyContext");
  },
  get statusOffline() {
    return t("app.statusOffline");
  },
  get statusUserBrowser() {
    return t("app.statusUserBrowser");
  },
  get statusAssistantBrowser() {
    return t("app.statusAssistantBrowser");
  },
  statusWaiting: (n: number) => t("app.statusWaiting", { n }),
  statusRunningFor: (n: number) => (n === 1 ? t("app.statusRunningOne") : t("app.statusRunning", { n })),
  get statusReplying() {
    return t("app.statusReplying");
  },
  get statusIdle() {
    return t("app.statusIdle");
  },
  get statusUnauthorized() {
    return t("app.statusUnauthorized");
  },
  get connectTitle() {
    return t("app.connectTitle");
  },
  get connectIntro() {
    return t("app.connectIntro");
  },
  get addressLabel() {
    return t("app.addressLabel");
  },
  get addressPlaceholder() {
    return t("app.addressPlaceholder");
  },
  get tokenLabel() {
    return t("app.tokenLabel");
  },
  get tokenPlaceholder() {
    return t("app.tokenPlaceholder");
  },
  get connect() {
    return t("app.connect");
  },
  get connecting() {
    return t("app.connecting");
  },
  get cancel() {
    return t("app.cancel");
  },
  get save() {
    return t("app.save");
  },
  get saved() {
    return t("app.saved");
  },
  connectFailed: (why: string) => t("app.connectFailed", { why }),
  get tokenRejected() {
    return t("app.tokenRejected");
  },
  get today() {
    return t("app.today");
  },
  get yesterday() {
    return t("app.yesterday");
  },
  get composerPlaceholder() {
    return t("app.composerPlaceholder");
  },
  get loadingOlder() {
    return t("app.loadingOlder");
  },
  get beginning() {
    return t("app.beginning");
  },
  get emptyConversation() {
    return t("app.emptyConversation");
  },
  get sending() {
    return t("app.sending");
  },
  get messageNotSent() {
    return t("app.messageNotSent");
  },
  get deliveryUnconfirmed() {
    return t("app.deliveryUnconfirmed");
  },
  get restoreDraft() {
    return t("app.restoreDraft");
  },
  get discardDraft() {
    return t("app.discardDraft");
  },
  get brief() {
    return t("app.brief");
  },
  get questionsLabel() {
    return t("app.questionsLabel");
  },
  get questionLabel() {
    return t("app.questionLabel");
  },
  get answerLabel() {
    return t("app.answerLabel");
  },
  get noAnswerYet() {
    return t("app.noAnswerYet");
  },
  get summaryLabel() {
    return t("app.summaryLabel");
  },
  get failureLabel() {
    return t("app.failureLabel");
  },
  get taskLabel() {
    return t("app.taskLabel");
  },
  get waitingFor() {
    return t("app.waitingFor");
  },
  get waitingYou() {
    return t("app.waitingYou");
  },
  get reply() {
    return t("app.reply");
  },
  get otherOptions() {
    return t("app.otherOptions");
  },
  get otherOptionsHeading() {
    return t("app.otherOptionsHeading");
  },
  get stopTask() {
    return t("app.stopTask");
  },
  get stopTaskShort() {
    return t("app.stopTaskShort");
  },
  get assistantOperating() {
    return t("app.assistantOperating");
  },
  get youOperating() {
    return t("app.youOperating");
  },
  get takeOver() {
    return t("app.takeOver");
  },
  get handBack() {
    return t("app.handBack");
  },
  get expand() {
    return t("app.expand");
  },
  get collapse() {
    return t("app.collapse");
  },
  browserCaptionTask: (task: string) => t("app.browserCaptionTask", { task }),
  get browserCaption() {
    return t("app.browserCaption");
  },
  get doing() {
    return t("app.doing");
  },
  get finished() {
    return t("app.finished");
  },
  get stop() {
    return t("app.stop");
  },
  get runNow() {
    return t("app.runNow");
  },
  get delete() {
    return t("app.delete");
  },
  deleteTitle: (name: string) => t("app.deleteTitle", { name }),
  get deleteBody() {
    return t("app.deleteBody");
  },
  get completed() {
    return t("app.completed");
  },
  get failed() {
    return t("app.failed");
  },
  lastRun: (when: string) => t("app.lastRun", { when }),
  scheduleTimezone: (zone: string) => t("app.scheduleTimezone", { zone }),
  get daemonTimezone() {
    return t("app.daemonTimezone");
  },
  nextRun: (when: string) => t("app.nextRun", { when }),
  get neverRun() {
    return t("app.neverRun");
  },
  fired: (n: number) => t("app.fired", { n }),
  get showMore() {
    return t("app.showMore");
  },
  get nothingDoing() {
    return t("app.nothingDoing");
  },
  get nothingWatching() {
    return t("app.nothingWatching");
  },
  get nothingFinished() {
    return t("app.nothingFinished");
  },
  get fireStarted() {
    return t("app.fireStarted");
  },
  fireDropped: (why: string) => t("app.fireDropped", { why }),
  get onCall() {
    return t("app.onCall");
  },
  daily: (time: string) => t("app.daily", { time }),
  weekly: (day: string, time: string) => t("app.weekly", { day, time }),
  weekdays: (time: string) => t("app.weekdays", { time }),
  monthly: (day: number, time: string) => t("app.monthly", { day, time }),
  everyMinutes: (n: number) => t("app.everyMinutes", { n }),
  get hourly() {
    return t("app.hourly");
  },
  seconds: (n: number) => t("app.seconds", { n }),
  minutes: (n: number) => t("app.minutes", { n }),
  hours: (n: number) => t("app.hours", { n }),
  get searchPlaceholder() {
    return t("app.searchPlaceholder");
  },
  get searchAria() {
    return t("app.searchAria");
  },
  get searching() {
    return t("app.searching");
  },
  get found() {
    return t("app.found");
  },
  get foundHint() {
    return t("app.foundHint");
  },
  get noResults() {
    return t("app.noResults");
  },
  get noResultsHint() {
    return t("app.noResultsHint");
  },
  get notes() {
    return t("app.notes");
  },
  get notesTitle() {
    return t("app.notesTitle");
  },
  notesVersion: (v: number) => t("app.notesVersion", { v }),
  get notesEmpty() {
    return t("app.notesEmpty");
  },
  get summaries() {
    return t("app.summaries");
  },
  get summariesEmpty() {
    return t("app.summariesEmpty");
  },
  summaryChipOne: (from: number) => t("app.summaryChipOne", { from }),
  summaryChip: (from: number, to: number) => t("app.summaryChip", { from, to }),
  rawChip: (n: number) => t("app.rawChip", { n }),
  get rawTitle() {
    return t("app.rawTitle");
  },
  get summaryBadge() {
    return t("app.summaryBadge");
  },
  get rawMessages() {
    return t("app.rawMessages");
  },
  get close() {
    return t("app.close");
  },
  get you() {
    return t("app.you");
  },
  get listSeparator() {
    return t("app.listSeparator");
  },
  get tidyTitle() {
    return t("app.tidyTitle");
  },
  get tidyBody() {
    return t("app.tidyBody");
  },
  get tidyConfirm() {
    return t("app.tidyConfirm");
  },
  get tidyDone() {
    return t("app.tidyDone");
  },
  get ok() {
    return t("app.ok");
  },
  get tidyRefusedTitle() {
    return t("app.tidyRefusedTitle");
  },
  get refusedTurn() {
    return t("app.refusedTurn");
  },
  get refusedStarting() {
    return t("app.refusedStarting");
  },
  get refusedRotation() {
    return t("app.refusedRotation");
  },
  get refusedNothing() {
    return t("app.refusedNothing");
  },
  get tidyRefusedOther() {
    return t("app.tidyRefusedOther");
  },
  get defaultName() {
    return t("app.defaultName");
  },
  get notConnected() {
    return t("app.notConnected");
  },
  get accountMenu() {
    return t("app.accountMenu");
  },
  get settings() {
    return t("app.settings");
  },
  get disconnect() {
    return t("app.disconnect");
  },
  get disconnectTitle() {
    return t("app.disconnectTitle");
  },
  get disconnectBody() {
    return t("app.disconnectBody");
  },
  get settingsTitle() {
    return t("app.settingsTitle");
  },
  get settingsSections() {
    return t("app.settingsSections");
  },
  get back() {
    return t("app.back");
  },
  get sectionGeneral() {
    return t("app.sectionGeneral");
  },
  get sectionConnection() {
    return t("app.sectionConnection");
  },
  get sectionAbout() {
    return t("app.sectionAbout");
  },
  get groupApp() {
    return t("app.groupApp");
  },
  get groupDaemon() {
    return t("app.groupDaemon");
  },
  get nameLabel() {
    return t("app.nameLabel");
  },
  get nameHint() {
    return t("app.nameHint");
  },
  get languageLabel() {
    return t("app.languageLabel");
  },
  get languageHint() {
    return t("app.languageHint");
  },
  get followSystem() {
    return t("app.followSystem");
  },
  get langZh() {
    return t("app.langZh");
  },
  get langEn() {
    return t("app.langEn");
  },
  get appearanceLabel() {
    return t("app.appearanceLabel");
  },
  get appearanceHint() {
    return t("app.appearanceHint");
  },
  get light() {
    return t("app.light");
  },
  get dark() {
    return t("app.dark");
  },
  get connectionState() {
    return t("app.connectionState");
  },
  get stateOpen() {
    return t("app.stateOpen");
  },
  get stateConnecting() {
    return t("app.stateConnecting");
  },
  get stateReconnecting() {
    return t("app.stateReconnecting");
  },
  get stateUnauthorized() {
    return t("app.stateUnauthorized");
  },
  get addressHint() {
    return t("app.addressHint");
  },
  get tokenHint() {
    return t("app.tokenHint");
  },
  get tokenKeep() {
    return t("app.tokenKeep");
  },
  get apiVersion() {
    return t("app.apiVersion");
  },
  get daemonVersion() {
    return t("app.daemonVersion");
  },
  get unknown() {
    return t("app.unknown");
  },
  get browserFeature() {
    return t("app.browserFeature");
  },
  get browserOn() {
    return t("app.browserOn");
  },
  get browserOff() {
    return t("app.browserOff");
  },
  get disconnectHint() {
    return t("app.disconnectHint");
  },
  get appVersion() {
    return t("app.appVersion");
  },
  get licenses() {
    return t("app.licenses");
  },
  get licenseCutiepi() {
    return t("app.licenseCutiepi");
  },
  get licenseBeautiful() {
    return t("app.licenseBeautiful");
  },
  get licenseShadcn() {
    return t("app.licenseShadcn");
  },
  get aboutHint() {
    return t("app.aboutHint");
  },
  labelled: (label: string, text: string) => t("app.labelled", { label, text }),
  get rawTitleYou() {
    return t("app.rawTitleYou");
  },
  tidyDoneTitle: (title: string) => t("app.tidyDoneTitle", { title }),

  get sectionModels() {
    return t("app.sectionModels");
  },
  get sectionChannels() {
    return t("app.sectionChannels");
  },
  get sectionNotifications() {
    return t("app.sectionNotifications");
  },
  get settingsUnsupportedTitle() {
    return t("app.settingsUnsupportedTitle");
  },
  get settingsUnsupported() {
    return t("app.settingsUnsupported");
  },
  get settingsLoading() {
    return t("app.settingsLoading");
  },
  get keyNotSet() {
    return t("app.keyNotSet");
  },
  get modelMain() {
    return t("app.modelMain");
  },
  get modelBackground() {
    return t("app.modelBackground");
  },
  get modelBackgroundHint() {
    return t("app.modelBackgroundHint");
  },
  get backgroundRunsOn() {
    return t("app.backgroundRunsOn");
  },
  get backgroundSame() {
    return t("app.backgroundSame");
  },
  get backgroundOwn() {
    return t("app.backgroundOwn");
  },
  get modelEndpoint() {
    return t("app.modelEndpoint");
  },
  get modelEndpointHint() {
    return t("app.modelEndpointHint");
  },
  get modelName() {
    return t("app.modelName");
  },
  get modelNameHint() {
    return t("app.modelNameHint");
  },
  get apiKey() {
    return t("app.apiKey");
  },
  get apiKeyHint() {
    return t("app.apiKeyHint");
  },
  get apiKeyPlaceholder() {
    return t("app.apiKeyPlaceholder");
  },
  get inheritPlaceholder() {
    return t("app.inheritPlaceholder");
  },
  get contextWindow() {
    return t("app.contextWindow");
  },
  get contextWindowHint() {
    return t("app.contextWindowHint");
  },
  get maxTokens() {
    return t("app.maxTokens");
  },
  get maxTokensHint() {
    return t("app.maxTokensHint");
  },
  get testConnection() {
    return t("app.testConnection");
  },
  testOk: (ms: string | number) => t("app.testOk", { ms }),
  testFailed: (why: string | number) => t("app.testFailed", { why }),
  get testUnsaved() {
    return t("app.testUnsaved");
  },
  get fetchModels() {
    return t("app.fetchModels");
  },
  get chooseModel() {
    return t("app.chooseModel");
  },
  get searchModels() {
    return t("app.searchModels");
  },
  get typeModelByHand() {
    return t("app.typeModelByHand");
  },
  get pickModelFromList() {
    return t("app.pickModelFromList");
  },
  modelsListed: (n: string | number) => t("app.modelsListed", { n }),
  modelsListedDraft: (n: string | number) => t("app.modelsListedDraft", { n }),
  get errApiKeyForAddress() {
    return t("app.errApiKeyForAddress");
  },
  get modelWaitsForEndpoint() {
    return t("app.modelWaitsForEndpoint");
  },
  listFailed: (why: string | number) => t("app.listFailed", { why }),
  get effort() {
    return t("app.effort");
  },
  get effortHint() {
    return t("app.effortHint");
  },
  get effortHintBackground() {
    return t("app.effortHintBackground");
  },
  get effortDefault() {
    return t("app.effortDefault");
  },
  get noThinkingLevels() {
    return t("app.noThinkingLevels");
  },
  get filledFromEndpoint() {
    return t("app.filledFromEndpoint");
  },
  get searchGroup() {
    return t("app.searchGroup");
  },
  get searchModel() {
    return t("app.searchModel");
  },
  get searchModelHint() {
    return t("app.searchModelHint");
  },
  get notReadyTitle() {
    return t("app.notReadyTitle");
  },
  get notReadyBody() {
    return t("app.notReadyBody");
  },
  get notReadyAction() {
    return t("app.notReadyAction");
  },
  get noModelError() {
    return t("app.noModelError");
  },
  get statusNoModel() {
    return t("app.statusNoModel");
  },
  get errBaseUrl() {
    return t("app.errBaseUrl");
  },
  get errModelId() {
    return t("app.errModelId");
  },
  get errModelIdMissing() {
    return t("app.errModelIdMissing");
  },
  get errApiKey() {
    return t("app.errApiKey");
  },
  get errContextWindow() {
    return t("app.errContextWindow");
  },
  get errMaxTokens() {
    return t("app.errMaxTokens");
  },
  get errTelegramToken() {
    return t("app.errTelegramToken");
  },
  get errChatId() {
    return t("app.errChatId");
  },
  get errQuietHours() {
    return t("app.errQuietHours");
  },
  get errSearchModel() {
    return t("app.errSearchModel");
  },
  get telegramGroup() {
    return t("app.telegramGroup");
  },
  get tgState() {
    return t("app.tgState");
  },
  get tgOff() {
    return t("app.tgOff");
  },
  get tgStarting() {
    return t("app.tgStarting");
  },
  get tgRunning() {
    return t("app.tgRunning");
  },
  tgRunningAs: (bot: string | number) => t("app.tgRunningAs", { bot }),
  tgError: (why: string | number) => t("app.tgError", { why }),
  get tgToken() {
    return t("app.tgToken");
  },
  get tgTokenHint() {
    return t("app.tgTokenHint");
  },
  get tgTokenPlaceholder() {
    return t("app.tgTokenPlaceholder");
  },
  get tgRemove() {
    return t("app.tgRemove");
  },
  get tgRemoveTitle() {
    return t("app.tgRemoveTitle");
  },
  get tgRemoveBody() {
    return t("app.tgRemoveBody");
  },
  get tgChat() {
    return t("app.tgChat");
  },
  get tgBoundHint() {
    return t("app.tgBoundHint");
  },
  tgChatNumber: (id: string | number) => t("app.tgChatNumber", { id }),
  get tgUnbind() {
    return t("app.tgUnbind");
  },
  get tgWaitingHint() {
    return t("app.tgWaitingHint");
  },
  tgWaitingHintBot: (bot: string | number) => t("app.tgWaitingHintBot", { bot }),
  get tgNoWaiting() {
    return t("app.tgNoWaiting");
  },
  get tgNeedToken() {
    return t("app.tgNeedToken");
  },
  get tgBind() {
    return t("app.tgBind");
  },
  tgWrote: (when: string | number) => t("app.tgWrote", { when }),
  get quietHours() {
    return t("app.quietHours");
  },
  get quietHoursHint() {
    return t("app.quietHoursHint");
  },
  get quietHoursZonedHint() {
    return t("app.quietHoursZonedHint");
  },
  get quietTimezone() {
    return t("app.quietTimezone");
  },
  get quietTimezoneHint() {
    return t("app.quietTimezoneHint");
  },
  get quietFrom() {
    return t("app.quietFrom");
  },
  get quietTo() {
    return t("app.quietTo");
  },
  get repository() {
    return t("app.repository");
  },
  get repositoryHint() {
    return t("app.repositoryHint");
  },
  get open() {
    return t("app.open");
  },

  fieldOf: (group: string, field: string) => t("app.fieldOf", { group, field }),

  // The task page.
  get stepCommand() {
    return t("app.stepCommand");
  },
  get stepPath() {
    return t("app.stepPath");
  },
  get stepUrl() {
    return t("app.stepUrl");
  },
  get stepInput() {
    return t("app.stepInput");
  },
  get stepOutput() {
    return t("app.stepOutput");
  },
  get taskFiles() {
    return t("app.taskFiles");
  },
  downloadTaskFile(name: string) {
    return t("app.downloadTaskFile", { name });
  },
  get taskFileUnavailable() {
    return t("app.taskFileUnavailable");
  },
  get taskBack() {
    return t("app.taskBack");
  },
  get taskStatusRunning() {
    return t("app.taskStatusRunning");
  },
  get taskStatusWaiting() {
    return t("app.taskStatusWaiting");
  },
  get taskStatusDone() {
    return t("app.taskStatusDone");
  },
  get taskStatusFailed() {
    return t("app.taskStatusFailed");
  },
  get taskReopenedOnce() {
    return t("app.taskReopenedOnce");
  },
  taskReopenedTimes: (n: number) => t("app.taskReopenedTimes", { n }),
  get taskStopTitle() {
    return t("app.taskStopTitle");
  },
  get taskStopBody() {
    return t("app.taskStopBody");
  },
  get taskComposerRunning() {
    return t("app.taskComposerRunning");
  },
  get taskComposerWaiting() {
    return t("app.taskComposerWaiting");
  },
  get taskComposerFinished() {
    return t("app.taskComposerFinished");
  },
  get taskAsks() {
    return t("app.taskAsks");
  },
  taskRequesterWrote: (parent: boolean, attached: boolean) => {
    if (parent) return t("app.taskParentWrote");
    return attached ? t("app.taskRequesterWroteWithMessage") : t("app.taskRequesterWrote");
  },
  taskRequesterAnswered: (parent: boolean, attached: boolean) => {
    if (parent) return t("app.taskParentAnswered");
    return attached ? t("app.taskRequesterAnsweredWithMessage") : t("app.taskAnsweredForYou");
  },
  get taskYouAnswered() {
    return t("app.taskYouAnswered");
  },
  taskNoAnswer: (text: string) => t("app.taskNoAnswer", { text }),
  get taskPeer() {
    return t("app.taskPeer");
  },
  taskReopenedMarker: (time: string, by: "person" | "requester", parent: boolean) => {
    if (by === "person") return t("app.taskReopenedMarker", { time });
    return parent ? t("app.taskParentReopenedMarker", { time }) : t("app.taskRequesterReopenedMarker", { time });
  },
  get taskResultDone() {
    return t("app.taskResultDone");
  },
  get taskResultFailed() {
    return t("app.taskResultFailed");
  },
  taskStepsFailed: (steps: string, n: number) => t("app.taskStepsFailed", { steps, n }),
  get taskStepStillRunning() {
    return t("app.taskStepStillRunning");
  },
  get taskStepNoOutput() {
    return t("app.taskStepNoOutput");
  },
  taskStepCut: (n: number) => t("app.taskStepCut", { n }),
  get taskNowThinking() {
    return t("app.taskNowThinking");
  },
  get taskLoading() {
    return t("app.taskLoading");
  },
  get taskLoadingOlder() {
    return t("app.taskLoadingOlder");
  },
  get taskBeginning() {
    return t("app.taskBeginning");
  },
  get taskTooOldTitle() {
    return t("app.taskTooOldTitle");
  },
  get taskTooOldBody() {
    return t("app.taskTooOldBody");
  },
  get taskNotFoundTitle() {
    return t("app.taskNotFoundTitle");
  },
  get taskNotFoundBody() {
    return t("app.taskNotFoundBody");
  },
  taskLoadFailed: (error: string) => t("app.taskLoadFailed", { error }),
  get taskRetry() {
    return t("app.taskRetry");
  },
  get taskAnsweredToast() {
    return t("app.taskAnsweredToast");
  },
  get taskSteeredToast() {
    return t("app.taskSteeredToast");
  },
  get taskReopenedToast() {
    return t("app.taskReopenedToast");
  },
  get taskRefusedUnknown() {
    return t("app.taskRefusedUnknown");
  },
  get taskRefusedNotLive() {
    return t("app.taskRefusedNotLive");
  },
  get taskRefusedBusy() {
    return t("app.taskRefusedBusy");
  },
  get taskRefusedShuttingDown() {
    return t("app.taskRefusedShuttingDown");
  },
  get taskRefusedNoModel() {
    return t("app.taskRefusedNoModel");
  },
  get taskRefusedFull() {
    return t("app.taskRefusedFull");
  },
  get taskRefusedTranscript() {
    return t("app.taskRefusedTranscript");
  },
  get taskRefusedReopen() {
    return t("app.taskRefusedReopen");
  },
  taskRefusedOther: (reason: string) => t("app.taskRefusedOther", { reason }),
  get taskRefusedTooOld() {
    return t("app.taskRefusedTooOld");
  },
  taskOpenChip: (title: string) => t("app.taskOpenChip", { title }),
  taskReopenedFor: (n: number) => (n === 1 ? t("app.taskReopenedOnce") : t("app.taskReopenedTimes", { n })),
  taskRunningCmdsFor: (n: number) => (n === 1 ? t("app.taskRunningCmdsOne") : t("app.taskRunningCmds", { n })),
  taskRanFor: (n: number) => (n === 1 ? t("app.taskRanOne") : t("app.taskRan", { n })),
  /** What a message to a task came to when it was not delivered, by the daemon's `code`; an unknown code keeps the daemon's reason. */
  taskRefusedFor: (code: string | undefined, reason: string): string => {
    switch (code) {
      case "unknown_task":
        return t("app.taskRefusedUnknown");
      case "question_changed":
        return t("app.taskRefusedQuestionChanged");
      case "question_unavailable":
        return t("app.taskRefusedQuestionUnavailable");
      case "task_draft_unsupported":
        return t("app.taskRefusedDraftUnsupported");
      case "parent_not_running":
        return t("app.taskRefusedParentNotRunning");
      case "task_not_live":
        return t("app.taskRefusedNotLive");
      case "task_busy":
        return t("app.taskRefusedBusy");
      case "shutting_down":
        return t("app.taskRefusedShuttingDown");
      case "no_model":
        return t("app.taskRefusedNoModel");
      case "live_sessions_full":
        return t("app.taskRefusedFull");
      case "transcript_missing":
        return t("app.taskRefusedTranscript");
      case "reopen_failed":
        return t("app.taskRefusedReopen");
      default:
        return t("app.taskRefusedOther", { reason });
    }
  },

  // Voice.
  get sectionVoice() {
    return t("app.sectionVoice");
  },
  get voiceDictate() {
    return t("app.voiceDictate");
  },
  get voiceSetUp() {
    return t("app.voiceSetUp");
  },
  get voiceNeedsSecureLabel() {
    return t("app.voiceNeedsSecureLabel");
  },
  get voiceNeedsSecure() {
    return t("app.voiceNeedsSecure");
  },
  get voiceStop() {
    return t("app.voiceStop");
  },
  get voiceListening() {
    return t("app.voiceListening");
  },
  get voiceRecording() {
    return t("app.voiceRecording");
  },
  get voiceTranscribing() {
    return t("app.voiceTranscribing");
  },
  get voiceLimit() {
    return t("app.voiceLimit");
  },
  get taskDictationDraftChanged() {
    return t("app.taskDictationDraftChanged");
  },
  get taskDictationQuestionChanged() {
    return t("app.taskDictationQuestionChanged");
  },
  get taskDictationEarlierQuestion() {
    return t("app.taskDictationEarlierQuestion");
  },
  get voiceNothingHeard() {
    return t("app.voiceNothingHeard");
  },
  get voiceDenied() {
    return t("app.voiceDenied");
  },
  get voiceNoDevice() {
    return t("app.voiceNoDevice");
  },
  get voiceUnsupported() {
    return t("app.voiceUnsupported");
  },
  get voiceRefusedNotConfigured() {
    return t("app.voiceRefusedNotConfigured");
  },
  get voiceRefusedTooLarge() {
    return t("app.voiceRefusedTooLarge");
  },
  get voiceRefusedFormat() {
    return t("app.voiceRefusedFormat");
  },
  get voiceRefusedProvider() {
    return t("app.voiceRefusedProvider");
  },
  get voiceRefusedUnreachable() {
    return t("app.voiceRefusedUnreachable");
  },
  voiceRefusedOther: (reason: string) => t("app.voiceRefusedOther", { reason }),
  get voiceStyle() {
    return t("app.voiceStyle");
  },
  get voiceStyleHint() {
    return t("app.voiceStyleHint");
  },
  get voiceStyleQwen() {
    return t("app.voiceStyleQwen");
  },
  get voiceStyleOpenai() {
    return t("app.voiceStyleOpenai");
  },
  get voiceEndpointHintQwen() {
    return t("app.voiceEndpointHintQwen");
  },
  get voiceEndpointHintOpenai() {
    return t("app.voiceEndpointHintOpenai");
  },
  get voiceModelHint() {
    return t("app.voiceModelHint");
  },
  get voiceKeyHintOpenai() {
    return t("app.voiceKeyHintOpenai");
  },
  get voiceLanguage() {
    return t("app.voiceLanguage");
  },
  get voiceLanguageHint() {
    return t("app.voiceLanguageHint");
  },
  get voiceLanguageAuto() {
    return t("app.voiceLanguageAuto");
  },
  get voiceSentTo() {
    return t("app.voiceSentTo");
  },
  get voiceTest() {
    return t("app.voiceTest");
  },
  get voiceUnsupportedTitle() {
    return t("app.voiceUnsupportedTitle");
  },
  get voiceUnsupportedBody() {
    return t("app.voiceUnsupportedBody");
  },
  /** Why a recording did not become text, by the daemon's `code`; an unknown code keeps its reason. */
  voiceRefusedFor: (code: string | undefined, reason: string): string => {
    switch (code) {
      case "not_configured":
        return t("app.voiceRefusedNotConfigured");
      case "too_large":
        return t("app.voiceRefusedTooLarge");
      case "unsupported_format":
        return t("app.voiceRefusedFormat");
      case "empty":
        return t("app.voiceNothingHeard");
      case "provider_refused":
        return t("app.voiceRefusedProvider");
      case "provider_unreachable":
        return t("app.voiceRefusedUnreachable");
      default:
        return t("app.voiceRefusedOther", { reason });
    }
  },

  // Follow-ups.
  get justNow() {
    return t("app.justNow");
  },
  get todayWord() {
    return t("app.todayWord");
  },
  get tomorrowWord() {
    return t("app.tomorrowWord");
  },
  get yesterdayWord() {
    return t("app.yesterdayWord");
  },
  get everyDay() {
    return t("app.everyDay");
  },
  get notLookedYet() {
    return t("app.notLookedYet");
  },
  get firstLookSoon() {
    return t("app.firstLookSoon");
  },
  get nextLookSoon() {
    return t("app.nextLookSoon");
  },
  get scheduledGroup() {
    return t("app.scheduledGroup");
  },
  get watchedGroup() {
    return t("app.watchedGroup");
  },
  get nothingScheduled() {
    return t("app.nothingScheduled");
  },
  get followupsEmpty() {
    return t("app.followupsEmpty");
  },
  get followupNothingSeen() {
    return t("app.followupNothingSeen");
  },
  get stateWatching() {
    return t("app.stateWatching");
  },
  get stateChanged() {
    return t("app.stateChanged");
  },
  get stateCannot() {
    return t("app.stateCannot");
  },
  get stateDone() {
    return t("app.stateDone");
  },
  get stateCancelled() {
    return t("app.stateCancelled");
  },
  get stateChecking() {
    return t("app.stateChecking");
  },
  get verdictUnchanged() {
    return t("app.verdictUnchanged");
  },
  get verdictChanged() {
    return t("app.verdictChanged");
  },
  get verdictDone() {
    return t("app.verdictDone");
  },
  get verdictUnknown() {
    return t("app.verdictUnknown");
  },
  get reasonDue() {
    return t("app.reasonDue");
  },
  get reasonIdle() {
    return t("app.reasonIdle");
  },
  get reasonNow() {
    return t("app.reasonNow");
  },
  get followupCheckNow() {
    return t("app.followupCheckNow");
  },
  get followupSnooze() {
    return t("app.followupSnooze");
  },
  followupSnoozedUntil: (time: string) => t("app.followupSnoozedUntil", { time }),
  get followupSnoozedToast() {
    return t("app.followupSnoozedToast");
  },
  get followupEnd() {
    return t("app.followupEnd");
  },
  get followupAbout() {
    return t("app.followupAbout");
  },
  get followupGoal() {
    return t("app.followupGoal");
  },
  get followupHow() {
    return t("app.followupHow");
  },
  get followupEndWhen() {
    return t("app.followupEndWhen");
  },
  get followupEvery() {
    return t("app.followupEvery");
  },
  get followupEndReason() {
    return t("app.followupEndReason");
  },
  get followupLastSeen() {
    return t("app.followupLastSeen");
  },
  get followupHistory() {
    return t("app.followupHistory");
  },
  get followupNoChecks() {
    return t("app.followupNoChecks");
  },
  get followupNotificationUnconfirmed() {
    return t("app.followupNotificationUnconfirmed");
  },
  get followupCheckStarted() {
    return t("app.followupCheckStarted");
  },
  get followupEndBody() {
    return t("app.followupEndBody");
  },
  get followupDeleteBody() {
    return t("app.followupDeleteBody");
  },
  get followupEndedToast() {
    return t("app.followupEndedToast");
  },
  get followupDeletedToast() {
    return t("app.followupDeletedToast");
  },
  get followupNotFoundTitle() {
    return t("app.followupNotFoundTitle");
  },
  get followupNotFoundBody() {
    return t("app.followupNotFoundBody");
  },
  get followupTooOldTitle() {
    return t("app.followupTooOldTitle");
  },
  minutesAgo: (n: number) => (n === 1 ? t("app.minutesAgoOne") : t("app.minutesAgo", { n })),
  hoursAgo: (n: number) => (n === 1 ? t("app.hoursAgoOne") : t("app.hoursAgo", { n })),
  daysAgo: (n: number) => (n === 1 ? t("app.daysAgoOne") : t("app.daysAgo", { n })),
  dayAtTime: (day: string, time: string) => t("app.dayAtTime", { day, time }),
  everyDays: (n: number) => t("app.everyDays", { n }),
  everyHours: (n: number) => t("app.everyHours", { n }),
  endedOn: (day: string) => t("app.endedOn", { day }),
  joinClauses: (a: string, b: string) => t("app.joinClauses", { a, b }),
  lookedAgo: (ago: string) => t("app.lookedAgo", { ago }),
  lastLookedAgo: (ago: string) => t("app.lastLookedAgo", { ago }),
  firstLookAt: (when: string) => t("app.firstLookAt", { when }),
  nextLookAt: (when: string) => t("app.nextLookAt", { when }),
  endedGroupFor: (n: number) => (n === 1 ? t("app.endedGroupOne") : t("app.endedGroup", { n })),
  checkAtReason: (time: string, reason: string) => t("app.checkAtReason", { time, reason }),
  labelWithState: (label: string, state: string) => t("app.labelWithState", { label, state }),
  backoffEvery: (every: string) => t("app.backoffEvery", { every }),
  traceMeta: (time: string, tokens: string) => t("app.traceMeta", { time, tokens }),
  /** How a check session ended, when it did not simply finish; an unknown way keeps the daemon's word. */
  traceEndedFor: (ended: string): string | null => {
    if (ended === "finished") return null;
    if (ended === "timed_out") return t("app.traceEndedTimedOut");
    if (ended === "over_budget") return t("app.traceEndedOverBudget");
    if (ended === "failed") return t("app.traceEndedFailed");
    return ended;
  },
  traceSharedFor: (n: number) => (n === 1 ? t("app.traceSharedOne") : t("app.traceShared", { n })),
  traceLeftOut: (n: number) => t("app.traceLeftOut", { n }),
  get traceNoSteps() {
    return t("app.traceNoSteps");
  },
  followupSeenAgo: (ago: string) => t("app.followupSeenAgo", { ago }),
  followupOpenLink: (url: string) => t("app.followupOpenLink", { url }),
  followupEndTitle: (name: string) => t("app.followupEndTitle", { name }),
  /** Why 现在检查 did not start, by the daemon's `code`; an unknown code keeps the daemon's reason. */
  followupCheckRefusedFor: (code: string | undefined, reason: string): string => {
    switch (code) {
      case "checking":
        return t("app.followupRefusedChecking");
      case "not_active":
        return t("app.followupRefusedNotActive");
      case "no_model":
        return t("app.followupRefusedNoModel");
      case "unknown_followup":
        return t("app.followupRefusedUnknown");
      default:
        return t("app.followupRefusedOther", { reason });
    }
  },
  followupSnoozeRefusedFor: (code: string | undefined, reason: string): string => {
    if (code === "snooze_unsupported") return t("app.followupSnoozeUnavailable");
    if (code === "checking" || code === "not_active" || code === "unknown_followup") return s.followupCheckRefusedFor(code, reason);
    return t("app.followupSnoozeRefused", { reason });
  },
  /** Why 结束跟进 did not go through. */
  followupEndRefusedFor: (code: string | undefined, reason: string): string => {
    if (code === "not_active") return t("app.followupEndRefusedNotActive");
    if (code === "unknown_followup") return t("app.followupRefusedUnknown");
    return t("app.followupEndRefusedOther", { reason });
  },
  /** Why 删除 did not go through. */
  followupDeleteRefusedFor: (code: string | undefined, reason: string): string =>
    code === "unknown_followup" ? t("app.followupRefusedUnknown") : t("app.followupDeleteRefusedOther", { reason }),

  // Settings > Models: the endpoint's own web search.
  get webSearch() {
    return t("app.webSearch");
  },
  get webSearchHint() {
    return t("app.webSearchHint");
  },
  get webSearchFallback() {
    return t("app.webSearchFallback");
  },
  get webSearchOn() {
    return t("app.webSearchOn");
  },
  get webSearchOff() {
    return t("app.webSearchOff");
  },
  get webSearchFollowMain() {
    return t("app.webSearchFollowMain");
  },
  get webSearchWillFollow() {
    return t("app.webSearchWillFollow");
  },
  get searchTest() {
    return t("app.searchTest");
  },
  get searchTestPending() {
    return t("app.searchTestPending");
  },
  get searchTestNoSearch() {
    return t("app.searchTestNoSearch");
  },
  get searchTestUnconfirmed() {
    return t("app.searchTestUnconfirmed");
  },
  get searchTestUnconfirmedEmpty() {
    return t("app.searchTestUnconfirmedEmpty");
  },
  webSearchFollows: (state: string) => t("app.webSearchFollows", { state }),
  searchTestFailed: (why: string) => t("app.searchTestFailed", { why }),
  /** "搜索了（1 次搜索，7,172 tokens，6.4 秒）": what is known of a search, in that order. */
  searchTestSearchedFor: (searches: number | null, tokens: number | null, seconds: number): string => {
    const parts: string[] = [];
    if (searches !== null) parts.push(searches === 1 ? t("app.searchCountOne") : t("app.searchCount", { n: searches }));
    if (tokens !== null) parts.push(t("app.searchTokens", { n: tokens.toLocaleString("en-US") }));
    parts.push(t("app.seconds", { n: seconds }));
    return t("app.searchTestSearched", { details: parts.join(t("app.searchListSep")) });
  },

  // Settings > Models: three purposes.
  get purposeMain() {
    return t("app.purposeMain");
  },
  get purposeMainHint() {
    return t("app.purposeMainHint");
  },
  get purposeBackground() {
    return t("app.purposeBackground");
  },
  get purposeBackgroundHint() {
    return t("app.purposeBackgroundHint");
  },
  get purposeChecker() {
    return t("app.purposeChecker");
  },
  get purposeCheckerHint() {
    return t("app.purposeCheckerHint");
  },
  get sameAsMain() {
    return t("app.sameAsMain");
  },
  get sameAsBackground() {
    return t("app.sameAsBackground");
  },
  get manualModel() {
    return t("app.manualModel");
  },
  get manualModelLabel() {
    return t("app.manualModelLabel");
  },
  get manualModelHint() {
    return t("app.manualModelHint");
  },
  get listingModels() {
    return t("app.listingModels");
  },
  get noModelsListed() {
    return t("app.noModelsListed");
  },
  get noEffortLevels() {
    return t("app.noEffortLevels");
  },
  get noModelYet() {
    return t("app.noModelYet");
  },
  get endpointGroup() {
    return t("app.endpointGroup");
  },
  get endpointGroupHint() {
    return t("app.endpointGroupHint");
  },
  get otherEndpoint() {
    return t("app.otherEndpoint");
  },
  get sameEndpoint() {
    return t("app.sameEndpoint");
  },
  get advanced() {
    return t("app.advanced");
  },
  get limitsGroup() {
    return t("app.limitsGroup");
  },
  get followBody() {
    return t("app.followBody");
  },
  get followConfirm() {
    return t("app.followConfirm");
  },
  inheritedValue: (value: string, same: string) => t("app.inheritedValue", { value, same }),
  modelPick: (purpose: string) => t("app.modelPick", { purpose }),
  effortPick: (purpose: string) => t("app.effortPick", { purpose }),
  followAgain: (same: string) => t("app.followAgain", { same }),
  followTitle: (purpose: string, same: string) => t("app.followTitle", { purpose, same }),
  inheritedNote: (same: string) => t("app.inheritedNote", { same }),

  // Built from more than one entry.
  monthDay: (m: number, d: number) => t("app.monthDay", { d, month: monthName(m) }),
  yearMonthDay: (y: number, m: number, d: number) => t("app.yearMonthDay", { y, d, month: monthName(m) }),
  onceAt: (m: number, d: number, time: string) => t("app.onceAt", { d, time, month: monthName(m) }),
  /** 0 is Sunday. */
  weekday: (day: number) => dynamic(`app.weekday${day}`),
  browserCaptionFor: (task?: string) => (task ? t("app.browserCaptionTask", { task }) : t("app.browserCaption")),
  summaryChipFor: (from: number, to: number) => (from === to ? t("app.summaryChipOne", { from }) : t("app.summaryChip", { from, to })),
  tidyDoneFor: (title?: string) => (title ? t("app.tidyDoneTitle", { title }) : t("app.tidyDone")),
  /**
   * Why the daemon refused a setting, in the app's language, by the field it named (a dotted
   * path, docs/api.md). A field the app does not know keeps the daemon's own text.
   */
  settingError: (field: string, fallback: string): string => {
    switch (field.split(".").pop()) {
      case "baseUrl":
        return t("app.errBaseUrl");
      case "id":
        return t("app.errModelId");
      case "apiKey":
        return t("app.errApiKey");
      case "contextWindow":
        return t("app.errContextWindow");
      case "maxTokens":
        return t("app.errMaxTokens");
      case "effort":
        return t("app.errEffort");
      case "token":
        return t("app.errTelegramToken");
      case "chatId":
        return t("app.errChatId");
      case "quietHours":
        return t("app.errQuietHours");
      case "quietHoursTimezone":
        return t("app.errQuietTimezone");
      case "model":
        return t("app.errSearchModel");
      case "language":
        return t("app.errVoiceLanguage");
      case "style":
        return t("app.errVoiceStyle");
      case "webSearch":
        return t("app.errWebSearch");
      default:
        return fallback;
    }
  },
  /** Why the daemon refused to tidy up, by its `code` (docs/api.md). */
  tidyRefusedFor: (code?: string): string => {
    switch (code) {
      case "turn_in_progress":
        return t("app.refusedTurn");
      case "task_starting":
        return t("app.refusedStarting");
      case "rotation_in_progress":
        return t("app.refusedRotation");
      case "nothing_to_hand_off":
        return t("app.refusedNothing");
      default:
        return t("app.tidyRefusedOther");
    }
  },
  get subtasksOne() {
    return t("app.subtasksOne");
  },
  subtasksMany: (n: string | number) => t("app.subtasksMany", { n }),
  get subtasksHeading() {
    return t("app.subtasksHeading");
  },
  get subtasksFold() {
    return t("app.subtasksFold");
  },
  get subtasksUnfold() {
    return t("app.subtasksUnfold");
  },
  subtaskStopFor: (label: string | number) => t("app.subtaskStopFor", { label }),
  subtaskStopTitle: (label: string | number) => t("app.subtaskStopTitle", { label }),
  get subtaskStopBody() {
    return t("app.subtaskStopBody");
  },
  taskStopBodyWithSubtasks: (n: string | number) => t("app.taskStopBodyWithSubtasks", { n }),
  tokensWithSubtasks: (n: string | number) => t("app.tokensWithSubtasks", { n }),
  tokensOwn: (n: string | number) => t("app.tokensOwn", { n }),
  subtaskStarted: (label: string | number) => t("app.subtaskStarted", { label }),
  subtaskAsks: (label: string | number) => t("app.subtaskAsks", { label }),
  subtaskDone: (label: string | number) => t("app.subtaskDone", { label }),
  subtaskFailed: (label: string | number) => t("app.subtaskFailed", { label }),
  subtaskWasStopped: (label: string | number) => t("app.subtaskWasStopped", { label }),
  subtaskStoppedLine: (label: string | number, reason: string | number) => t("app.subtaskStoppedLine", { label, reason }),
  get taskStatusStopped() {
    return t("app.taskStatusStopped");
  },
  get waitingForSubtasksOne() {
    return t("app.waitingForSubtasksOne");
  },
  waitingForSubtasks: (n: string | number) => t("app.waitingForSubtasks", { n }),
  get subtaskWaitingAnswer() {
    return t("app.subtaskWaitingAnswer");
  },
  get parentEndedTitle() {
    return t("app.parentEndedTitle");
  },
  get parentEndedBody() {
    return t("app.parentEndedBody");
  },
  get openParent() {
    return t("app.openParent");
  },
  openParentFor: (label: string | number) => t("app.openParentFor", { label }),
  get openTaskAction() {
    return t("app.openTaskAction");
  },
  get taskResultStopped() {
    return t("app.taskResultStopped");
  },
  get taskRefusedParentNotRunning() {
    return t("app.taskRefusedParentNotRunning");
  },
  labelWithCount: (label: string | number, count: string | number) => t("app.labelWithCount", { label, count }),
  subtasksFor: (n: number): string => (n === 1 ? t("app.subtasksOne") : t("app.subtasksMany", { n })),
  waitingForSubtasksFor: (n: number): string => (n === 1 ? t("app.waitingForSubtasksOne") : t("app.waitingForSubtasks", { n })),
  /** A token count with thousands marked: 48,200. */
  tokenCount: (n: number): string => n.toLocaleString("en-US"),
  get sectionSkills() {
    return t("app.sectionSkills");
  },
  get skillsIntroTitle() {
    return t("app.skillsIntroTitle");
  },
  get skillsIntroBody() {
    return t("app.skillsIntroBody");
  },
  get skillsHowToAdd() {
    return t("app.skillsHowToAdd");
  },
  get skillsFolder() {
    return t("app.skillsFolder");
  },
  get skillsEmptyTitle() {
    return t("app.skillsEmptyTitle");
  },
  get skillOriginBundled() {
    return t("app.skillOriginBundled");
  },
  get skillOriginPerson() {
    return t("app.skillOriginPerson");
  },
  get skillOriginAssistant() {
    return t("app.skillOriginAssistant");
  },
  get skillOriginAdded() {
    return t("app.skillOriginAdded");
  },
  get skillHasScripts() {
    return t("app.skillHasScripts");
  },
  skillChanged: (when: string | number) => t("app.skillChanged", { when }),
  get skillNoSessions() {
    return t("app.skillNoSessions");
  },
  get skillProblemsTitle() {
    return t("app.skillProblemsTitle");
  },
  get skillAll() {
    return t("app.skillAll");
  },
  skillFileBinary: (path: string | number) => t("app.skillFileBinary", { path }),
  get skillTextCut() {
    return t("app.skillTextCut");
  },
  get skillDelete() {
    return t("app.skillDelete");
  },
  skillDeleteTitle: (name: string | number) => t("app.skillDeleteTitle", { name }),
  get skillDeleteBody() {
    return t("app.skillDeleteBody");
  },
  skillDeleted: (name: string | number) => t("app.skillDeleted", { name }),
  get skillRefusedUnknown() {
    return t("app.skillRefusedUnknown");
  },
  get skillRefusedBundled() {
    return t("app.skillRefusedBundled");
  },
  get skillRefusedOutside() {
    return t("app.skillRefusedOutside");
  },
  skillRefusedOther: (reason: string | number) => t("app.skillRefusedOther", { reason }),
  get skillGone() {
    return t("app.skillGone");
  },
  skillReadFailed: (reason: string | number) => t("app.skillReadFailed", { reason }),
  get skillLoading() {
    return t("app.skillLoading");
  },
  skillOpenFor: (name: string | number) => t("app.skillOpenFor", { name }),
  get sectionConnectors() {
    return t("app.sectionConnectors");
  },
  skillChangedByAssistant: (when: string | number) => t("app.skillChangedByAssistant", { when }),
  skillChangedByPerson: (when: string | number) => t("app.skillChangedByPerson", { when }),
  skillWrittenByTask: (task: string | number, when: string | number) => t("app.skillWrittenByTask", { task, when }),
  skillFirstSeen: (when: string | number) => t("app.skillFirstSeen", { when }),
  get skillHistory() {
    return t("app.skillHistory");
  },
  skillHistoryEntry: (when: string | number, by: string | number) => t("app.skillHistoryEntry", { when, by }),
  get skillByAssistant() {
    return t("app.skillByAssistant");
  },
  get skillByPerson() {
    return t("app.skillByPerson");
  },
  skillByAssistantTask: (task: string | number) => t("app.skillByAssistantTask", { task }),
  get connectorsIntro() {
    return t("app.connectorsIntro");
  },
  get connectorsFrontNote() {
    return t("app.connectorsFrontNote");
  },
  get connectorsAdd() {
    return t("app.connectorsAdd");
  },
  get connectorsEmpty() {
    return t("app.connectorsEmpty");
  },
  get connectorStateOff() {
    return t("app.connectorStateOff");
  },
  get connectorStateConnecting() {
    return t("app.connectorStateConnecting");
  },
  get connectorStateConnected() {
    return t("app.connectorStateConnected");
  },
  get connectorStateNeedsSignIn() {
    return t("app.connectorStateNeedsSignIn");
  },
  connectorStateError: (reason: string | number) => t("app.connectorStateError", { reason }),
  get connectorStateErrorPlain() {
    return t("app.connectorStateErrorPlain");
  },
  get connectorToolsOne() {
    return t("app.connectorToolsOne");
  },
  connectorToolsMany: (n: string | number) => t("app.connectorToolsMany", { n }),
  get connectorAll() {
    return t("app.connectorAll");
  },
  connectorOpenFor: (title: string | number) => t("app.connectorOpenFor", { title }),
  get connectorEnabled() {
    return t("app.connectorEnabled");
  },
  get connectorEnabledHint() {
    return t("app.connectorEnabledHint");
  },
  get connectorBackground() {
    return t("app.connectorBackground");
  },
  get connectorBackgroundHint() {
    return t("app.connectorBackgroundHint");
  },
  get connectorChecker() {
    return t("app.connectorChecker");
  },
  get connectorCheckerHint() {
    return t("app.connectorCheckerHint");
  },
  get connectorAskAll() {
    return t("app.connectorAskAll");
  },
  get connectorAskAllHint() {
    return t("app.connectorAskAllHint");
  },
  get connectorReconnect() {
    return t("app.connectorReconnect");
  },
  get connectorDelete() {
    return t("app.connectorDelete");
  },
  connectorDeleteTitle: (title: string | number) => t("app.connectorDeleteTitle", { title }),
  get connectorDeleteBody() {
    return t("app.connectorDeleteBody");
  },
  connectorDeleted: (title: string | number) => t("app.connectorDeleted", { title }),
  get connectorReconnected() {
    return t("app.connectorReconnected");
  },
  get connectorTools() {
    return t("app.connectorTools");
  },
  get connectorNoTools() {
    return t("app.connectorNoTools");
  },
  get connectorMarkReadOnly() {
    return t("app.connectorMarkReadOnly");
  },
  get connectorMarkOutward() {
    return t("app.connectorMarkOutward");
  },
  get connectorMarkChecker() {
    return t("app.connectorMarkChecker");
  },
  get connectorRemote() {
    return t("app.connectorRemote");
  },
  get connectorLocal() {
    return t("app.connectorLocal");
  },
  connectorSignInTitle: (title: string | number) => t("app.connectorSignInTitle", { title }),
  get connectorSignInBody() {
    return t("app.connectorSignInBody");
  },
  get connectorSignIn() {
    return t("app.connectorSignIn");
  },
  get connectorSignOut() {
    return t("app.connectorSignOut");
  },
  get connectorSignedIn() {
    return t("app.connectorSignedIn");
  },
  get connectorOpenAuth() {
    return t("app.connectorOpenAuth");
  },
  get connectorAuthNotWeb() {
    return t("app.connectorAuthNotWeb");
  },
  get connectorPasteLabel() {
    return t("app.connectorPasteLabel");
  },
  get connectorPastePlaceholder() {
    return t("app.connectorPastePlaceholder");
  },
  get connectorComplete() {
    return t("app.connectorComplete");
  },
  get connectorCancelSignIn() {
    return t("app.connectorCancelSignIn");
  },
  connectorSignInExpires: (time: string | number) => t("app.connectorSignInExpires", { time }),
  get connectorSignInDone() {
    return t("app.connectorSignInDone");
  },
  get connectorSignInRefreshed() {
    return t("app.connectorSignInRefreshed");
  },
  get connectorSignedOut() {
    return t("app.connectorSignedOut");
  },
  get connectorCodeWrongAddress() {
    return t("app.connectorCodeWrongAddress");
  },
  get connectorCodeWrongState() {
    return t("app.connectorCodeWrongState");
  },
  get connectorCodeNoFlow() {
    return t("app.connectorCodeNoFlow");
  },
  connectorCodeProviderRefused: (detail: string | number) => t("app.connectorCodeProviderRefused", { detail }),
  connectorCodeFailed: (detail: string | number) => t("app.connectorCodeFailed", { detail }),
  get connectorCodeNoOauth() {
    return t("app.connectorCodeNoOauth");
  },
  get connectorCodeUnknown() {
    return t("app.connectorCodeUnknown");
  },
  connectorCodeOther: (reason: string | number) => t("app.connectorCodeOther", { reason }),
  get connectorAddTitle() {
    return t("app.connectorAddTitle");
  },
  get connectorPresets() {
    return t("app.connectorPresets");
  },
  get connectorRecommended() {
    return t("app.connectorRecommended");
  },
  get connectorCanSend() {
    return t("app.connectorCanSend");
  },
  get connectorOwn() {
    return t("app.connectorOwn");
  },
  get connectorOwnHint() {
    return t("app.connectorOwnHint");
  },
  get connectorKindRemote() {
    return t("app.connectorKindRemote");
  },
  get connectorKindLocal() {
    return t("app.connectorKindLocal");
  },
  get connectorName() {
    return t("app.connectorName");
  },
  get connectorNameHint() {
    return t("app.connectorNameHint");
  },
  get connectorTitle() {
    return t("app.connectorTitle");
  },
  get connectorUrl() {
    return t("app.connectorUrl");
  },
  get connectorUrlHint() {
    return t("app.connectorUrlHint");
  },
  get connectorHeaders() {
    return t("app.connectorHeaders");
  },
  get connectorHeadersHint() {
    return t("app.connectorHeadersHint");
  },
  get connectorHeaderName() {
    return t("app.connectorHeaderName");
  },
  get connectorHeaderValue() {
    return t("app.connectorHeaderValue");
  },
  get connectorAddHeader() {
    return t("app.connectorAddHeader");
  },
  get connectorClientId() {
    return t("app.connectorClientId");
  },
  get connectorClientSecret() {
    return t("app.connectorClientSecret");
  },
  get connectorOauthHint() {
    return t("app.connectorOauthHint");
  },
  get connectorScope() {
    return t("app.connectorScope");
  },
  get connectorCommand() {
    return t("app.connectorCommand");
  },
  get connectorCommandHint() {
    return t("app.connectorCommandHint");
  },
  get connectorArgs() {
    return t("app.connectorArgs");
  },
  get connectorArgsHint() {
    return t("app.connectorArgsHint");
  },
  get connectorEnv() {
    return t("app.connectorEnv");
  },
  get connectorEnvName() {
    return t("app.connectorEnvName");
  },
  get connectorAddEnv() {
    return t("app.connectorAddEnv");
  },
  get connectorRemoveRow() {
    return t("app.connectorRemoveRow");
  },
  get connectorLocalWarningTitle() {
    return t("app.connectorLocalWarningTitle");
  },
  get connectorLocalWarning() {
    return t("app.connectorLocalWarning");
  },
  get connectorDocs() {
    return t("app.connectorDocs");
  },
  connectorNeeds: (fields: string | number) => t("app.connectorNeeds", { fields }),
  get connectorBack() {
    return t("app.connectorBack");
  },
  get connectorCreate() {
    return t("app.connectorCreate");
  },
  connectorAdded: (title: string | number) => t("app.connectorAdded", { title }),
  get connectorRequired() {
    return t("app.connectorRequired");
  },
  get connectorSaved() {
    return t("app.connectorSaved");
  },
  get githubTitle() {
    return t("app.githubTitle");
  },
  get githubNote() {
    return t("app.githubNote");
  },
  get githubNotInstalled() {
    return t("app.githubNotInstalled");
  },
  githubVersion: (version: string | number) => t("app.githubVersion", { version }),
  get githubNotLoggedIn() {
    return t("app.githubNotLoggedIn");
  },
  githubActive: (host: string | number, login: string | number) => t("app.githubActive", { host, login }),
  githubAccount: (host: string | number, login: string | number) => t("app.githubAccount", { host, login }),
  githubProblem: (problem: string | number) => t("app.githubProblem", { problem }),
  connectorToolsFor: (n: number): string => (n === 1 ? t("app.connectorToolsOne") : t("app.connectorToolsMany", { n })),
  /** Why the daemon refused a connector request, by its `code`, in the app's words. */
  connectorRefusedFor: (code: string | undefined, reason: string, detail?: string): string => {
    switch (code) {
      case "wrong_address":
        return t("app.connectorCodeWrongAddress");
      case "wrong_state":
        return t("app.connectorCodeWrongState");
      case "no_flow":
        return t("app.connectorCodeNoFlow");
      case "provider_refused":
        return t("app.connectorCodeProviderRefused", { detail: detail ?? reason });
      case "failed":
        return t("app.connectorCodeFailed", { detail: detail ?? reason });
      case "no_oauth":
        return t("app.connectorCodeNoOauth");
      case "unknown_connector":
        return t("app.connectorCodeUnknown");
      default:
        return t("app.connectorCodeOther", { reason });
    }
  },
  get connectorErrName() {
    return t("app.connectorErrName");
  },
  get connectorErrTitle() {
    return t("app.connectorErrTitle");
  },
  get connectorErrUrl() {
    return t("app.connectorErrUrl");
  },
  get connectorErrHeader() {
    return t("app.connectorErrHeader");
  },
  get connectorErrClientSecret() {
    return t("app.connectorErrClientSecret");
  },
  get connectorErrCommand() {
    return t("app.connectorErrCommand");
  },
  get connectorErrArgs() {
    return t("app.connectorErrArgs");
  },
  get connectorErrEnv() {
    return t("app.connectorErrEnv");
  },
  /** A connector field the daemon refused (a dotted path), in the app's words; another keeps its reason. */
  connectorFieldError: (field: string, reason: string): string => {
    const head = field.split(".")[0];
    if (field === "name") return t("app.connectorErrName");
    if (field === "title") return t("app.connectorErrTitle");
    if (field === "url") return t("app.connectorErrUrl");
    if (head === "headers") return t("app.connectorErrHeader");
    if (field === "oauth.clientSecret") return t("app.connectorErrClientSecret");
    if (field === "command") return t("app.connectorErrCommand");
    if (head === "args") return t("app.connectorErrArgs");
    if (head === "env") return t("app.connectorErrEnv");
    return t("app.connectorCodeOther", { reason });
  },
};
