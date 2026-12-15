/**
 * Native menus (docs/product/desktop.md#native-feel): the macOS app menu bar and the right-click menu.
 * Menu items the page already handles as keyboard shortcuts show their key but don't take it
 * (`registerAccelerator: false`), so the key still reaches the page; clicking them sends a command.
 */

import { BrowserWindow, Menu, app, clipboard, shell, type MenuItemConstructorOptions, type WebContents } from "electron";

import { troubleshootingItems } from "./troubleshooting.js";
import { checkForUpdatesNow } from "./updates.js";
import { systemLocale, translator } from "./i18n.js";

const t = translator("desktop.menu", () => systemLocale(app.getPreferredSystemLanguages()));

const send = (command: string) => () => BrowserWindow.getFocusedWindow()?.webContents.send("command", command);

/** A menu item for a shortcut the page handles itself (⌘K, ⌘O, ⌘B, ...). */
const pageShortcut = (label: string, accelerator: string, command: string): MenuItemConstructorOptions => ({
  label,
  accelerator,
  registerAccelerator: false,
  click: send(command),
});

export function installAppMenu(): void {
  const mac = process.platform === "darwin";
  const template: MenuItemConstructorOptions[] = [
    ...(mac
      ? [
          {
            label: app.name,
            submenu: [
              { role: "about" },
              { label: t("checkUpdates"), click: checkForUpdatesNow },
              { type: "separator" },
              { label: t("settings"), accelerator: "CmdOrCtrl+,", click: send("settings") },
              { type: "separator" },
              { role: "services" },
              { type: "separator" },
              { role: "hide" },
              { role: "hideOthers" },
              { role: "unhide" },
              { type: "separator" },
              { role: "quit" },
            ],
          } satisfies MenuItemConstructorOptions,
        ]
      : []),
    {
      label: t("file"),
      submenu: [
        { label: t("newChat"), accelerator: "CmdOrCtrl+N", click: send("new-chat") },
        pageShortcut(t("newPrivateChat"), "CmdOrCtrl+Shift+P", "private-chat"),
        { type: "separator" },
        pageShortcut(t("searchChats"), "CmdOrCtrl+K", "search"),
        { type: "separator" },
        { label: t("openCode"), accelerator: "CmdOrCtrl+Shift+C", click: send("code") },
        ...(mac ? [] : ([{ type: "separator" }, { label: t("settings"), accelerator: "CmdOrCtrl+,", click: send("settings") }, { label: t("checkUpdates"), click: checkForUpdatesNow }, { role: "quit" }] as MenuItemConstructorOptions[])),
        ...(mac ? ([{ type: "separator" }, { role: "close" }] as MenuItemConstructorOptions[]) : []),
      ],
    },
    { role: "editMenu" },
    {
      label: t("view"),
      submenu: [
        pageShortcut(t("toggleSidebar"), "CmdOrCtrl+B", "toggle-sidebar"),
        { type: "separator" },
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        { type: "separator" },
        { role: "togglefullscreen" },
        ...(app.isPackaged ? [] : ([{ type: "separator" }, { role: "reload" }, { role: "toggleDevTools" }] as MenuItemConstructorOptions[])),
      ],
    },
    { role: "windowMenu" },
    {
      role: "help",
      submenu: [
        pageShortcut(t("shortcuts"), "CmdOrCtrl+/", "shortcuts"),
        { type: "separator" },
        { label: t("troubleshooting"), submenu: troubleshootingItems() },
        // macOS has About in the app menu; elsewhere it opens Settings → About (the version and updates).
        ...(mac ? [] : ([{ type: "separator" }, { label: t("about"), click: send("about") }] as MenuItemConstructorOptions[])),
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

/** The native right-click menu: spelling suggestions, cut/copy/paste, copy link, Look Up. */
export function installContextMenu(contents: WebContents): void {
  contents.on("context-menu", (_event, params) => {
    const items: MenuItemConstructorOptions[] = [];
    for (const word of params.dictionarySuggestions.slice(0, 5)) {
      items.push({ label: word, click: () => contents.replaceMisspelling(word) });
    }
    if (params.misspelledWord) {
      items.push({ label: t("learnSpelling"), click: () => contents.session.addWordToSpellCheckerDictionary(params.misspelledWord) });
      items.push({ type: "separator" });
    }
    if (params.linkURL && /^https?:/i.test(params.linkURL)) {
      items.push({ label: t("openLink"), click: () => void shell.openExternal(params.linkURL) });
      items.push({ label: t("copyLink"), click: () => clipboard.writeText(params.linkURL) });
      items.push({ type: "separator" });
    }
    const { editFlags, isEditable, selectionText } = params;
    if (isEditable) {
      items.push({ role: "cut", enabled: editFlags.canCut }, { role: "copy", enabled: editFlags.canCopy }, { role: "paste", enabled: editFlags.canPaste });
      items.push({ type: "separator" }, { role: "selectAll" });
    } else if (selectionText.trim()) {
      items.push({ role: "copy" });
      if (process.platform === "darwin") items.push({ type: "separator" }, { label: t("lookUp", { text: selectionText.trim().slice(0, 30) }), click: () => contents.showDefinitionForSelection() });
    }
    while (items.at(-1)?.type === "separator") items.pop();
    if (items.length) Menu.buildFromTemplate(items).popup();
  });
}
