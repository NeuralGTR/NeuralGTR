/**
 * Every text of the app's catalogs (web/src/messages/en) that neither the native app nor its host shows, with the reason
 * (docs/product/desktop-core.md#tests). `texts.test.ts` fails for a text that is missing here, and for a line here
 * that no longer holds. A key ends in `*` for all that begin so.
 */
export const UNUSED: { why: string; keys: string }[] = [
  {
    why: "The account service or the bundled server says these itself, in its replies.",
    keys: "errors.*",
  },
  {
    why: "Signing in, Google and passkeys are pages in the user's browser; the app opens them and hears how it went.",
    keys: `account.authPage.* account.botCheck.* account.linkDesktop.* account.desktopSignIn.signedInAs account.accountPage.*
      account.accountMenu.signUp account.accountMenu.nudge account.accountMenu.maybeLater account.accountMenu.noThanks`,
  },
  {
    why: "Pages a browser opens: a shared chat or session, an invitation, a phone, another computer's models.",
    keys: `share.sharedLinkPage.* share.sharedSession.* share.modelInvite.* pairing.phoneApp.* pairing.phone.* pairing.push.* anywhere.page.*
      code.remoteCode.* code.yourComputers.* code.serveCode.* code.syncedCode.* sidebar.servedOn sidebar.servedOnUnnamed sidebar.servedManage common.meta.*`,
  },
  {
    why: "The browser app's way to something the desktop app has itself, or an offer to install it.",
    keys: `code.codePage.* chat.modelPicker.yourComputer chat.modelPicker.yourComputerHint chat.handoffDialog.* chat.projectHome.code.desktopOnly chat.mcpApp.onlyDesktop
      settings.connectors.browserHint settings.connectors.getDesktop settings.connectors.ngtrCommand settings.about.web settings.about.webBuild settings.about.webUpdates
      settings.page.inThisBrowserThese settings.page.analyticsHint settings.page.analyticsGpc settings.skills.usedInYourChats settings.skills.importSkillMd settings.skills.downloadSkillMd
      settings.searchBackend.searxngNote settings.searchBackend.neuralgtrSOwnSearch settings.code.aSystemNotificationWhen2 anywhere.computers.download anywhere.computers.relayOff
      chat.welcomeDialog.* chat.chatApp.freeAndPrivateNo2 chat.chatApp.loadingNeuralgtr common.languageMenu.site common.actions.reload`,
  },
  {
    why: "The Electron app's half of handing its data over.",
    keys: "settings.handover.* desktop.giveOver.*",
  },
  {
    why: "Said by Electron's own menus, installer and start; here the system or the app's packages do it.",
    keys: "desktop.menu.* desktop.install.* desktop.app.*",
  },
  {
    why: "Settings has the Browser section only once what it shows is known, so it never waits there.",
    keys: "settings.browser.loading settings.browser.cantLoad",
  },
  {
    why: "Not built yet: bringing sign-ins over from another browser, and extensions (docs/product/desktop-parity.md).",
    keys: `code.browserPanel.bringYourSignIns code.browserPanel.bringYourSignInsHint settings.browser.signIns settings.browser.signInsHint
      settings.browser.chooseSites settings.browser.importFrom settings.browser.noBrowsers settings.browser.pickSites settings.browser.profile
      settings.browser.filterSites settings.browser.noSitesFound settings.browser.cookies settings.browser.importSites settings.browser.atMost
      settings.browser.imported settings.browser.skipped settings.browser.blocked.* settings.browser.extensions settings.browser.extensionsHint
      settings.browser.addExtension settings.browser.extensionLimits settings.browser.extensionFailed settings.browser.version settings.browser.cancel`,
  },
  {
    why: "Said by macOS when it asks the user: the package carries them (app/packaging/mac.mjs).",
    keys: "desktop.permissions.*",
  },
  {
    why: "Not built yet: waits for the native app's own update feed.",
    keys: "updates.* settings.about.getItNow settings.about.details.*",
  },
  {
    why: "Not built yet: a Code session that works in the cloud.",
    keys: "code.cloudComputer.* code.cloudSession.startError",
  },
  {
    why: "Not built yet: a diagram opened large.",
    keys: "chat.diagramBlock.expand chat.diagramBlock.openLargeInThe",
  },
  {
    why: "Only on the website's page of a shared session, whose changes are cut there.",
    keys: "code.toolCard.sharedDiffCut",
  },
  {
    why: "Not built yet: the microphone's button naming what listens.",
    keys: "composer.voice.inputTitle",
  },
  {
    why: "Left out on purpose: a side question about words picked in a chat (docs/product/desktop-parity.md).",
    keys: "chat.sideQuestionPanel.askInChat",
  },
  {
    why: "Shown by an id that the host sends, which the window's source doesn't have as a word.",
    keys: "shortcuts.items.*",
  },
  {
    why: "The archived GTR models.",
    keys: `chat.modelPicker.ourOwnModelsGtr chat.modelPicker.gtrFamily chat.modelPicker.madeByNeuralgtr chat.modelPicker.research chat.modelPicker.aResearchModelA
      chat.modelPicker.cancel chat.modelPicker.useItAnyway chat.modelPicker.researchModel`,
  },
  {
    why: "The same is said by another text, or by what is on the screen.",
    keys: `code.inspector.confirmDelete chat.quizBlock.writing2 chat.markdown.quiz chat.markdown.flashcards chat.modelPicker.rankedFor chat.modelPicker.models localModels.try.listenUnreadable account.allowanceMeters.used2 settings.searchBackend.enterSearxngAddress
      settings.searchBackend.pasteYourKey share.shareDialog.privateChatsCanT share.shareDialog.sharingNeedsAccountsWhich common.actions.notNow chat.chatApp.closeSidebar ui.icons.neuralgtr`,
  },
];
