import { beforeEach, describe, expect, it } from "vitest";

import type { SharedEvent } from "@/lib/sharing/types";

import { db, resetDatabaseForTests } from "../accounts/db";
import { resetRateLimitsForTests } from "../accounts/http";
import { AccountError, adminDeleteUser, createUser, type UserRow } from "../accounts/store";

import { decrypt, encrypt, resetKeyForTests } from "./crypto";
import { subscribe } from "./events";
import {
  addMember,
  cleanMessage,
  createReport,
  createShared,
  deleteMessage,
  deleteShared,
  getShared,
  isMember,
  linkView,
  listReports,
  listShared,
  putMessages,
  removeMember,
  renameShared,
  resolveReport,
  setLink,
} from "./store";

const client = { ip: "127.0.0.1", userAgent: "vitest" };
const PW = "correct horse battery";

let owner: UserRow;
let ana: UserRow;
let bo: UserRow;

const msg = (id: string, content: string, role: "user" | "assistant" = "user") => ({ id, role, content, createdAt: 1 });

/** The AccountError status a call fails with. */
function statusOf(fn: () => unknown): number {
  try {
    fn();
  } catch (e) {
    if (e instanceof AccountError) return e.status;
    throw e;
  }
  return 200;
}

beforeEach(async () => {
  resetDatabaseForTests();
  resetRateLimitsForTests();
  resetKeyForTests();
  owner = await createUser({ email: "owner@x.io", name: "Olive Owner", password: PW }, client);
  ana = await createUser({ email: "ana@x.io", name: "Ana", password: PW }, client);
  bo = await createUser({ email: "bo@x.io", password: PW }, client);
});

describe("encryption at rest", () => {
  it("round-trips and binds each value to its row", () => {
    const s = encrypt("hello", "chat:a:title");
    expect(s.startsWith("v1.")).toBe(true);
    expect(s).not.toContain("hello");
    expect(decrypt(s, "chat:a:title")).toBe("hello");
    expect(() => decrypt(s, "chat:b:title")).toThrow();
    // A fresh IV each time: the same text never encrypts the same way twice.
    expect(encrypt("hello", "x")).not.toBe(encrypt("hello", "x"));
  });

  it("stores no plain text in the database", () => {
    const chat = createShared(owner, { title: "Secret plans", messages: [msg("m1", "the launch date is friday")] }, client);
    const rows = JSON.stringify([
      db().prepare("SELECT * FROM shared_chats").all(),
      db().prepare("SELECT * FROM shared_messages").all(),
    ]);
    expect(rows).not.toContain("Secret plans");
    expect(rows).not.toContain("friday");
    expect(getShared(chat.id, owner).messages[0].content).toBe("the launch date is friday");
  });
});

describe("shared chats", () => {
  it("shares a chat with its messages and the owner as the only member", () => {
    const chat = createShared(owner, { title: "Trip", messages: [msg("m1", "Where to?"), msg("m2", "Lisbon.", "assistant")] }, client);
    expect(chat.role).toBe("owner");
    expect(chat.members.map((m) => m.role)).toEqual(["owner"]);
    expect(chat.messages.map((m) => [m.id, m.seq, m.author.name])).toEqual([
      ["m1", 1, "Olive Owner"],
      ["m2", 2, "Olive Owner"],
    ]);
    expect(listShared(owner)).toHaveLength(1);
    expect(listShared(ana)).toHaveLength(0);
  });

  it("drops fields a shared message may not carry (branches stay local)", () => {
    const m = cleanMessage({ ...msg("m1", "hi"), branches: { tails: [], index: 0 }, author: { id: "x" }, seq: 9, extra: 1 });
    expect(Object.keys(m).sort()).toEqual(["content", "createdAt", "id", "role"]);
    expect(() => cleanMessage({ id: "m", role: "system", content: "" })).toThrow(AccountError);
    expect(() => cleanMessage({ id: "../x", role: "user", content: "" })).toThrow(AccountError);
  });

  it("lets only members in, and only the owner manage it", () => {
    const chat = createShared(owner, { title: "Group", messages: [] }, client);
    expect(statusOf(() => getShared(chat.id, ana))).toBe(404);
    expect(statusOf(() => putMessages(chat.id, ana, [msg("a1", "let me in")]))).toBe(404);
    addMember(chat.id, owner, "ANA@x.io", client);
    expect(getShared(chat.id, ana).role).toBe("member");
    // Members see names, not emails; the owner sees both.
    expect(getShared(chat.id, ana).members.every((m) => m.email === "")).toBe(true);
    expect(getShared(chat.id, owner).members.map((m) => m.email)).toEqual(["owner@x.io", "ana@x.io"]);
    expect(statusOf(() => addMember(chat.id, ana, "bo@x.io", client))).toBe(403);
    expect(statusOf(() => renameShared(chat.id, ana, "Mine now"))).toBe(403);
    expect(statusOf(() => setLink(chat.id, ana, true, client))).toBe(403);
    expect(statusOf(() => deleteShared(chat.id, ana, client))).toBe(403);
    expect(statusOf(() => addMember(chat.id, owner, "ana@x.io", client))).toBe(409);
    expect(statusOf(() => addMember(chat.id, owner, "nobody@x.io", client))).toBe(404);
  });

  it("lets members add messages but change only their own", () => {
    const chat = createShared(owner, { title: "Group", messages: [msg("o1", "hello")] }, client);
    addMember(chat.id, owner, "ana@x.io", client);
    const [saved] = putMessages(chat.id, ana, [msg("a1", "hi all")]);
    expect(saved.seq).toBe(2);
    expect(saved.author).toEqual({ id: ana.id, name: "Ana" });
    // Streaming a reply: the same id written again updates it in place.
    putMessages(chat.id, ana, [msg("a2", "Hel", "assistant")]);
    putMessages(chat.id, ana, [msg("a2", "Hello!", "assistant")]);
    expect(getShared(chat.id, owner).messages.map((m) => m.content)).toEqual(["hello", "hi all", "Hello!"]);
    expect(statusOf(() => putMessages(chat.id, ana, [msg("o1", "rewritten")]))).toBe(403);
    expect(getShared(chat.id, owner).messages[0].content).toBe("hello");
  });

  it("sends live updates to everyone in the chat", () => {
    const chat = createShared(owner, { title: "Group", messages: [] }, client);
    addMember(chat.id, owner, "ana@x.io", client);
    const seen: SharedEvent[] = [];
    const stop = subscribe(chat.id, (e) => seen.push(e));
    putMessages(chat.id, ana, [msg("a1", "hi")]);
    renameShared(chat.id, owner, "  New   name ");
    deleteMessage(chat.id, owner, "a1");
    stop();
    putMessages(chat.id, ana, [msg("a2", "after unsubscribe")]);
    expect(seen.map((e) => e.type)).toEqual(["messages", "chat", "deleted"]);
    expect(seen[1]).toEqual({ type: "chat", title: "New name" });
  });

  it("removes messages: the author or the owner", () => {
    const chat = createShared(owner, { title: "Group", messages: [msg("o1", "owner says")] }, client);
    addMember(chat.id, owner, "ana@x.io", client);
    addMember(chat.id, owner, "bo@x.io", client);
    putMessages(chat.id, ana, [msg("a1", "ana says")]);
    expect(statusOf(() => deleteMessage(chat.id, bo, "a1"))).toBe(403);
    expect(statusOf(() => deleteMessage(chat.id, ana, "o1"))).toBe(403);
    deleteMessage(chat.id, ana, "a1");
    putMessages(chat.id, bo, [msg("b1", "bo says")]);
    deleteMessage(chat.id, owner, "b1");
    expect(getShared(chat.id, owner).messages.map((m) => m.id)).toEqual(["o1"]);
  });

  it("lets members leave and the owner remove them, but not the owner leave", () => {
    const chat = createShared(owner, { title: "Group", messages: [] }, client);
    addMember(chat.id, owner, "ana@x.io", client);
    addMember(chat.id, owner, "bo@x.io", client);
    expect(statusOf(() => removeMember(chat.id, ana, bo.id, client))).toBe(403);
    removeMember(chat.id, ana, ana.id, client);
    expect(isMember(chat.id, ana.id)).toBe(false);
    removeMember(chat.id, owner, bo.id, client);
    expect(statusOf(() => getShared(chat.id, bo))).toBe(404);
    expect(statusOf(() => removeMember(chat.id, owner, owner.id, client))).toBe(409);
  });

  it("deletes the chat for everyone when the owner stops sharing", () => {
    const chat = createShared(owner, { title: "Group", messages: [msg("o1", "x")] }, client);
    addMember(chat.id, owner, "ana@x.io", client);
    deleteShared(chat.id, owner, client);
    expect(statusOf(() => getShared(chat.id, ana))).toBe(404);
    expect(db().prepare("SELECT COUNT(*) AS n FROM shared_messages").get()).toEqual({ n: 0 });
  });

  it("keeps a deleted member's messages, without a name", () => {
    const chat = createShared(owner, { title: "Group", messages: [] }, client);
    addMember(chat.id, owner, "ana@x.io", client);
    putMessages(chat.id, ana, [msg("a1", "still here")]);
    adminDeleteUser(ana.id, owner.id, client);
    expect(getShared(chat.id, owner).messages[0].author).toEqual({ id: null, name: "Deleted account" });
  });
});

describe("read-only links", () => {
  it("shows the chat to anyone with the link, until it is turned off", () => {
    const chat = createShared(owner, { title: "Recipe", messages: [msg("m1", "Pancakes?"), msg("m2", "Flour, eggs, milk.", "assistant")] }, client);
    const token = setLink(chat.id, owner, true, client)!;
    expect(token.length).toBeGreaterThanOrEqual(40);
    expect(getShared(chat.id, owner).link).toBe(token);
    const view = linkView(token);
    expect(view.title).toBe("Recipe");
    expect(view.messages.map((m) => m.author)).toEqual(["Olive", "GTR"]);
    expect(JSON.stringify(view)).not.toContain("owner@x.io");
    // A new link replaces the old one.
    const next = setLink(chat.id, owner, true, client)!;
    expect(statusOf(() => linkView(token))).toBe(404);
    expect(linkView(next).title).toBe("Recipe");
    setLink(chat.id, owner, false, client);
    expect(statusOf(() => linkView(next))).toBe(404);
    expect(statusOf(() => linkView("short"))).toBe(404);
  });
});

describe("reports and takedowns", () => {
  it("lets members and link holders report, and admins act on it", () => {
    const chat = createShared(owner, { title: "Group", messages: [msg("o1", "fine")] }, client);
    addMember(chat.id, owner, "ana@x.io", client);
    putMessages(chat.id, ana, [msg("a1", "bad message")]);
    expect(statusOf(() => createReport({ chatId: chat.id, reason: "spam" }, bo, client))).toBe(404);
    expect(statusOf(() => createReport({ chatId: chat.id, reason: "nope" }, owner, client))).toBe(400);
    createReport({ chatId: chat.id, messageId: "a1", reason: "harassment", details: "rude" }, owner, client);
    const token = setLink(chat.id, owner, true, client)!;
    createReport({ token, messageId: "a1", reason: "harassment" }, null, client);

    const open = listReports();
    expect(open).toHaveLength(2);
    expect(open[0].snapshot.at(-1)).toEqual({ author: "Ana", role: "user", content: "bad message" });
    expect(open[1].reporter?.email).toBe("owner@x.io");

    resolveReport(open[0].id, owner, "remove_message", "", client);
    // Both reports about that message are closed by the one action.
    expect(listReports()).toHaveLength(0);
    expect(listReports("resolved")).toHaveLength(2);
    expect(getShared(chat.id, owner).messages.map((m) => m.id)).toEqual(["o1"]);
  });

  it("removes a whole chat for everyone, keeping the report readable", () => {
    const chat = createShared(owner, { title: "Group", messages: [msg("o1", "reported text")] }, client);
    addMember(chat.id, owner, "ana@x.io", client);
    const token = setLink(chat.id, owner, true, client)!;
    const id = createReport({ chatId: chat.id, reason: "illegal" }, ana, client);
    const seen: SharedEvent[] = [];
    subscribe(chat.id, (e) => seen.push(e));
    resolveReport(id, owner, "remove_chat", "Against the rules", client);
    expect(seen).toEqual([{ type: "removed", reason: "Against the rules" }]);
    expect(statusOf(() => getShared(chat.id, owner))).toBe(410);
    expect(statusOf(() => getShared(chat.id, ana))).toBe(404);
    expect(statusOf(() => linkView(token))).toBe(404);
    expect(listShared(owner)).toHaveLength(0);
    const [r] = listReports("resolved");
    expect(r.chatStatus).toBe("removed");
    expect(r.snapshot[0].content).toBe("reported text");
    expect(statusOf(() => resolveReport(id, owner, "dismiss", "", client))).toBe(409);
  });
});
