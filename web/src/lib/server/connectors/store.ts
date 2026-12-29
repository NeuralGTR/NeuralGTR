import "server-only";

import { MAX_ACCOUNT_CONNECTORS, readAccountConnector, readAccountConnectors, withConnector, type AccountConnector } from "@/lib/connectors/account";
import { translator } from "@/lib/i18n/core";

import { get, run } from "../accounts/db";
import { AccountError, audit } from "../accounts/store";
import { decryptWith, encryptWith } from "../sharing/crypto";
import { userKey } from "../sync/store";

const errorText = translator("errors");
const context = (userId: string) => `connectors:${userId}`;

/**
 * The connectors kept in an account (docs/product/connectors.md#where-a-connector-is-kept): one encrypted list per
 * account, read and written only by the desktop app's main process (app/api/connectors). The audit log records which
 * connector by name, never its address or sign-in.
 */
/**
 * The account's list; null when its copy can't be read (the server key changed). The route answers that with an error
 * rather than an empty list, which a desktop app would take as every connector removed on another device.
 */
export async function accountConnectors(userId: string): Promise<AccountConnector[] | null> {
  const r = await get<{ data: string }>("SELECT data FROM account_connectors WHERE user_id = ?", userId);
  if (!r) return [];
  try {
    return readAccountConnectors(JSON.parse(decryptWith(await userKey(userId), r.data, context(userId))));
  } catch {
    return null;
  }
}

async function write(userId: string, list: AccountConnector[]): Promise<void> {
  const now = Date.now();
  if (!list.length) {
    await run("DELETE FROM account_connectors WHERE user_id = ?", userId);
    return;
  }
  await run(
    `INSERT INTO account_connectors (user_id, data, updated_at) VALUES (?, ?, ?)
     ON CONFLICT (user_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`,
    userId,
    encryptWith(await userKey(userId), JSON.stringify(list), context(userId)),
    now,
  );
}

export async function saveAccountConnector(userId: string, input: unknown, ip = ""): Promise<AccountConnector> {
  const c = readAccountConnector(input, Date.now());
  if (!c) throw new AccountError(errorText("connectors.invalid"));
  const list = withConnector((await accountConnectors(userId)) ?? [], c);
  if (!list) throw new AccountError(errorText("connectors.tooMany", { max: MAX_ACCOUNT_CONNECTORS }));
  await write(userId, list);
  await audit("connector.save", { actor: userId, target: userId, ip, detail: { name: c.name, signIn: c.signIn } });
  return c;
}

export async function deleteAccountConnector(userId: string, name: string, ip = ""): Promise<void> {
  const list = (await accountConnectors(userId)) ?? [];
  const rest = list.filter((c) => c.name !== name);
  if (rest.length === list.length) return;
  await write(userId, rest);
  await audit("connector.remove", { actor: userId, target: userId, ip, detail: { name } });
}
