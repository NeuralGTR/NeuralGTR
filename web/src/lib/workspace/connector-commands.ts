/** Settings → Connectors for the native app (commands.ts; docs/product/connectors.md). How it goes comes as `connectors`. */

import { CONNECTOR_PLACES } from "@/lib/connectors/account";
import { connectorById, CONNECTORS } from "@/lib/connectors/directory";
import { typedHeaders } from "@/lib/connectors/secrets";

import type { Command } from "./commands";
import { bool, oneOf, optional, text, type Fields } from "./fields";

const IDS = CONNECTORS.map((c) => c.id);
const name = (a: Fields) => text(a.name, "name", 100);

export const connectorCommands: Record<string, Command> = {
  /** Reads what is saved. Nothing is read before Settings → Connectors is opened. */
  "connectors.load": async (_a, { connectors }) => {
    const { list, apps } = connectors();
    await Promise.all([list.load(), apps.load()]);
  },
  /** One of the directory, with its token where it needs one, or a server at an address of the user's own. */
  "connectors.connect": (a, { connectors }) => {
    const { connect } = connectors().list;
    if (a.id === undefined) {
      const as = text(name(a).replace(/[^A-Za-z0-9_-]/g, ""), "name", 100);
      return connect({ kind: "custom", name: as, url: text(a.url, "url", 2000).trim(), headers: typedHeaders(optional(a.headers, (h) => text(h, "headers", 50_000)) ?? "") }, as);
    }
    const connector = connectorById(oneOf(a.id, IDS, "id"))!;
    const token = connector.auth === "token" ? text(a.token, "token", 4000) : "";
    return connect({ kind: "connector", connector, token }, connector.id);
  },
  "connectors.remove": (a, { connectors }) => connectors().list.remove(name(a)),
  "connectors.dismiss": (_a, { connectors }) => connectors().list.dismiss(),
  "connectors.place": (a, { connectors }) => connectors().list.place(name(a), oneOf(a.place, CONNECTOR_PLACES, "place")),
  /** Answers once the browser's sign-in is done, or it is signed `out`. */
  "connectors.signIn": (a, { connectors }) => connectors().list.signIn(name(a), bool(a.out ?? false, "out")),
  "connectors.apps": (a, { connectors }) => connectors().apps.change(bool(a.on, "on")),
};
