/** The Brazilian Portuguese catalogs, translated from en/ (docs/product/i18n.md#translations); loaded only when a page or process needs them (messages/index.ts). */

import account from "./account.json" with { type: "json" };
import admin from "./admin.json" with { type: "json" };
import anywhere from "./anywhere.json" with { type: "json" };
import changelog from "./changelog.json" with { type: "json" };
import chat from "./chat.json" with { type: "json" };
import code from "./code.json" with { type: "json" };
import common from "./common.json" with { type: "json" };
import composer from "./composer.json" with { type: "json" };
import desktop from "./desktop.json" with { type: "json" };
import docs from "./docs.json" with { type: "json" };
import errors from "./errors.json" with { type: "json" };
import extension from "./extension.json" with { type: "json" };
import localModels from "./localModels.json" with { type: "json" };
import mail from "./mail.json" with { type: "json" };
import ngtr from "./ngtr.json" with { type: "json" };
import pages from "./pages.json" with { type: "json" };
import pairing from "./pairing.json" with { type: "json" };
import settings from "./settings.json" with { type: "json" };
import share from "./share.json" with { type: "json" };
import shortcuts from "./shortcuts.json" with { type: "json" };
import sidebar from "./sidebar.json" with { type: "json" };
import site from "./site.json" with { type: "json" };
import ui from "./ui.json" with { type: "json" };
import updates from "./updates.json" with { type: "json" };
import vscode from "./vscode.json" with { type: "json" };

import type { Catalog } from "..";

export default { account, admin, anywhere, changelog, chat, code, common, composer, desktop, docs, errors, extension, localModels, mail, ngtr, pages, pairing, settings, share, shortcuts, sidebar, site, ui, updates, vscode } satisfies Catalog;
