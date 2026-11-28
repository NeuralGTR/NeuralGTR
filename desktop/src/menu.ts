/**
 * Native menus (docs/product/desktop.md#native-feel): the macOS app menu bar and the right-click menu.
 * Menu items the page already handles as keyboard shortcuts show their key but don't take it
 * (`registerAccelerator: false`), so the key still reaches the page; clicking them sends a command.
 */

import { BrowserWindow, Menu, app, clipboard, shell, type MenuItemConstructorOptions, type WebContents } from "electron";

import { troubleshootingItems } from "./troubleshooting.js";
import { checkForUpdatesNow } from "./updates.js";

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
              { label: "Check for Updates…", click: checkForUpdatesNow },
              { type: "separator" },
              { label: "Settings…", accelerator: "CmdOrCtrl+,", click: send("settings") },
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
      label: "File",
      submenu: [
        { label: "New Chat", accelerator: "CmdOrCtrl+N", click: send("new-chat") },
        pageShortcut("New Private Chat", "CmdOrCtrl+Shift+P", "private-chat"),
        { type: "separator" },
        pageShortcut("Search Chats…", "CmdOrCtrl+K", "search"),
        { type: "separator" },
        { label: "Open Code", accelerator: "CmdOrCtrl+Shift+C", click: send("code") },
        ...(mac ? [] : ([{ type: "separator" }, { label: "Settings…", accelerator: "CmdOrCtrl+,", click: send("settings") }, { label: "Check for Updates…", click: checkForUpdatesNow }, { role: "quit" }] as MenuItemConstructorOptions[])),
        ...(mac ? ([{ type: "separator" }, { role: "close" }] as MenuItemConstructorOptions[]) : []),
      ],
    },
    { role: "editMenu" },
    {
      label: "View",
      submenu: [
        pageShortcut("Toggle Sidebar", "CmdOrCtrl+B", "toggle-sidebar"),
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
        pageShortcut("Keyboard Shortcuts", "CmdOrCtrl+/", "shortcuts"),
        { type: "separator" },
        { label: "Troubleshooting", submenu: troubleshootingItems() },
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
      items.push({ label: "Learn Spelling", click: () => contents.session.addWordToSpellCheckerDictionary(params.misspelledWord) });
      items.push({ type: "separator" });
    }
    if (params.linkURL && /^https?:/i.test(params.linkURL)) {
      items.push({ label: "Open Link in Browser", click: () => void shell.openExternal(params.linkURL) });
      items.push({ label: "Copy Link", click: () => clipboard.writeText(params.linkURL) });
      items.push({ type: "separator" });
    }
    const { editFlags, isEditable, selectionText } = params;
    if (isEditable) {
      items.push({ role: "cut", enabled: editFlags.canCut }, { role: "copy", enabled: editFlags.canCopy }, { role: "paste", enabled: editFlags.canPaste });
      items.push({ type: "separator" }, { role: "selectAll" });
    } else if (selectionText.trim()) {
      items.push({ role: "copy" });
      if (process.platform === "darwin") items.push({ type: "separator" }, { label: `Look Up “${selectionText.trim().slice(0, 30)}”`, click: () => contents.showDefinitionForSelection() });
    }
    while (items.at(-1)?.type === "separator") items.pop();
    if (items.length) Menu.buildFromTemplate(items).popup();
  });
}
