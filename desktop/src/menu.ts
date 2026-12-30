/**
 * Native menus (docs/product/desktop.md#native-feel): the macOS app menu bar and the right-click menu.
 * Menu items the page already handles as keyboard shortcuts show their key but don't take it
 * (`registerAccelerator: false`), so the key still reaches the page; clicking them sends a command.
 */

import { Menu, app, clipboard, shell, type MenuItemConstructorOptions, type WebContents } from "electron";

import type { ShortcutId } from "@/lib/shortcuts";

import { troubleshootingItems } from "./troubleshooting.js";
import { checkForUpdatesNow } from "./updates.js";
import { appLocale } from "./app-locale.js";
import { translator } from "./i18n.js";
import { accelerator } from "./shortcuts.js";
import type { AppWindows } from "./windows.js";

const t = translator("desktop.menu", appLocale);
const ofApp = translator("desktop.app", appLocale);

export function installAppMenu(windows: Pick<AppWindows, "command" | "newWindow">): void {
  const send = (command: string) => () => windows.command(command);
  /** A menu item for a shortcut the page handles itself (⌘K, ⌘B, ...), with the keys the user gave it (shortcuts.ts). */
  const pageShortcut = (label: string, id: ShortcutId, command: string): MenuItemConstructorOptions => ({
    label,
    accelerator: accelerator(id),
    registerAccelerator: false,
    click: send(command),
  });
  const mac = process.platform === "darwin";
  const tabItems: MenuItemConstructorOptions[] = [pageShortcut(t("nextTab"), "nextTab", "next-tab"), pageShortcut(t("previousTab"), "previousTab", "previous-tab")];
  const template: MenuItemConstructorOptions[] = [
    ...(mac
      ? [
          {
            label: app.name,
            submenu: [
              { role: "about", label: t("about") },
              { label: t("checkUpdates"), click: checkForUpdatesNow },
              { type: "separator" },
              { label: t("settings"), accelerator: "CmdOrCtrl+,", click: send("settings") },
              { type: "separator" },
              { role: "services", label: t("services") },
              { type: "separator" },
              { role: "hide", label: t("hide") },
              { role: "hideOthers", label: t("hideOthers") },
              { role: "unhide", label: t("showAll") },
              { type: "separator" },
              { role: "quit", label: ofApp("quit") },
            ],
          } satisfies MenuItemConstructorOptions,
        ]
      : []),
    {
      label: t("file"),
      submenu: [
        { label: t("newChat"), accelerator: "CmdOrCtrl+N", click: send("new-chat") },
        { label: t("newWindow"), accelerator: "CmdOrCtrl+Shift+N", click: () => windows.newWindow() },
        pageShortcut(t("newPrivateChat"), "privateChat", "private-chat"),
        { type: "separator" },
        pageShortcut(t("searchChats"), "searchChats", "search"),
        { type: "separator" },
        { label: t("openCode"), accelerator: "CmdOrCtrl+Shift+C", click: send("code") },
        { type: "separator" },
        // ⌘T starts a session in a tab of its own, as the + beside the tabs does.
        pageShortcut(t("newTab"), "newTab", "new-tab"),
        // ⌘W closes the session tab in front, or the window when none is; ⇧⌘W always the window.
        pageShortcut(t("closeTab"), "closeTab", "close-tab"),
        pageShortcut(t("reopenTab"), "reopenTab", "reopen-tab"),
        { role: "close", label: t("closeWindow"), accelerator: "CmdOrCtrl+Shift+W" },
        ...(mac ? [] : ([{ type: "separator" }, { label: t("settings"), accelerator: "CmdOrCtrl+,", click: send("settings") }, { label: t("checkUpdates"), click: checkForUpdatesNow }, { role: "quit", label: ofApp("quit") }] as MenuItemConstructorOptions[])),
      ],
    },
    {
      // The items Electron gives this menu by itself, in the app's language.
      role: "editMenu",
      label: t("edit"),
      submenu: [
        { role: "undo", label: t("undo") },
        { role: "redo", label: t("redo") },
        { type: "separator" },
        { role: "cut", label: t("cut") },
        { role: "copy", label: t("copy") },
        { role: "paste", label: t("paste") },
        ...((mac ? [{ role: "pasteAndMatchStyle", label: t("pasteMatchStyle") }] : []) satisfies MenuItemConstructorOptions[]),
        { role: "delete", label: t("delete") },
        ...((mac ? [] : [{ type: "separator" }]) satisfies MenuItemConstructorOptions[]),
        { role: "selectAll", label: t("selectAll") },
        ...((mac
          ? [
              { type: "separator" },
              {
                label: t("speech"),
                submenu: [
                  { role: "startSpeaking", label: t("startSpeaking") },
                  { role: "stopSpeaking", label: t("stopSpeaking") },
                ],
              },
            ]
          : []) satisfies MenuItemConstructorOptions[]),
      ],
    },
    {
      label: t("view"),
      submenu: [
        pageShortcut(t("toggleSidebar"), "sidebar", "toggle-sidebar"),
        { type: "separator" },
        { role: "resetZoom", label: t("actualSize") },
        { role: "zoomIn", label: t("zoomIn") },
        { role: "zoomOut", label: t("zoomOut") },
        { type: "separator" },
        { role: "togglefullscreen", label: t("fullScreen") },
        ...(app.isPackaged ? [] : ([{ type: "separator" }, { role: "reload" }, { role: "toggleDevTools" }] as MenuItemConstructorOptions[])),
      ],
    },
    mac
      ? { role: "window", label: t("window"), submenu: [{ role: "minimize", label: t("minimize") }, { role: "zoom", label: t("zoom") }, { type: "separator" }, ...tabItems, { type: "separator" }, { role: "front", label: t("allToFront") }] }
      : { label: t("window"), submenu: [{ role: "minimize", label: t("minimize") }, { role: "zoom", label: t("zoom") }, { type: "separator" }, ...tabItems] },
    {
      role: "help",
      label: t("help"),
      submenu: [
        pageShortcut(t("shortcuts"), "shortcuts", "shortcuts"),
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
      items.push({ role: "cut", label: t("cut"), enabled: editFlags.canCut }, { role: "copy", label: t("copy"), enabled: editFlags.canCopy }, { role: "paste", label: t("paste"), enabled: editFlags.canPaste });
      items.push({ type: "separator" }, { role: "selectAll", label: t("selectAll") });
    } else if (selectionText.trim()) {
      items.push({ role: "copy", label: t("copy") });
      if (process.platform === "darwin") items.push({ type: "separator" }, { label: t("lookUp", { text: selectionText.trim().slice(0, 30) }), click: () => contents.showDefinitionForSelection() });
    }
    while (items.at(-1)?.type === "separator") items.pop();
    if (items.length) Menu.buildFromTemplate(items).popup();
  });
}
