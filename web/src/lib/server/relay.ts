import "server-only";

import { MAX_FRAME, type Role } from "@/lib/pairing/channel";
import { translator } from "@/lib/i18n/core";

const errorText = translator("errors");

/**
 * The relay between NeuralGTR Desktop and a paired phone (docs/product/phone.md#the-relay). It passes frames from
 * one side of a room to the other and keeps nothing: frames are end-to-end encrypted (lib/pairing/channel.ts), so it
 * can't read or change them. What it does see: the room id, when each side is connected, the size and time of each
 * frame, and the IP addresses. In memory, like sharing/events.ts: the web app runs as one Node process.
 *
 * Off unless `NEURALGTR_PHONE_RELAY=on`. It runs in the web container that is already up, so it costs that
 * container's CPU and network time; the caps below keep one room or one address from using much of it.
 */

export const relayOn = () => process.env.NEURALGTR_PHONE_RELAY?.trim() === "on";

/** Frames one side of a room may send a minute. */
export const FRAMES_PER_MINUTE = 600;
/** Bytes a room may pass in a day (both ways together). */
export const BYTES_PER_DAY = 256 * 1024 * 1024;
/** Rooms with someone connected, across the server. */
export const MAX_ROOMS = 5_000;

type Listener = { send: (frame: string) => void; close: () => void };
interface Room {
  listeners: Partial<Record<Role, Listener>>;
  day: number;
  bytes: number;
  frames: Partial<Record<Role, number[]>>;
}

const g = globalThis as unknown as { __neuralgtrRelay?: Map<string, Room> };
const rooms = () => (g.__neuralgtrRelay ??= new Map<string, Room>());

const today = () => Math.floor(Date.now() / 86_400_000);
export const other = (r: Role): Role => (r === "desktop" ? "phone" : "desktop");

export class RelayError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

/** Starts listening as one side of a room. A second listener for the same side replaces the first (a reload). */
export function listen(room: string, as: Role, l: Listener): () => void {
  let r = rooms().get(room);
  if (!r) {
    if (rooms().size >= MAX_ROOMS) throw new RelayError(errorText("relay.full"), 503);
    r = { listeners: {}, day: today(), bytes: 0, frames: {} };
    rooms().set(room, r);
  }
  const old = r.listeners[as];
  r.listeners[as] = l;
  old?.close();
  const room_ = r;
  return () => {
    if (room_.listeners[as] !== l) return;
    delete room_.listeners[as];
    if (!room_.listeners.desktop && !room_.listeners.phone && rooms().get(room) === room_) rooms().delete(room);
  };
}

/** Passes a frame to the room's other side. Throws when the other side isn't connected or a cap is reached. */
export function deliver(room: string, from: Role, frame: string) {
  if (frame.length > MAX_FRAME) throw new RelayError("That frame is too big.", 413);
  const r = rooms().get(room);
  const to = r?.listeners[other(from)];
  if (!r || !to) throw new RelayError(from === "phone" ? "Your computer isn't connected. Open NeuralGTR on it." : "The phone isn't connected.", 409);
  const now = Date.now();
  const recent = (r.frames[from] ?? []).filter((t) => t > now - 60_000);
  if (recent.length >= FRAMES_PER_MINUTE) throw new RelayError(errorText("relay.tooMany"), 429);
  recent.push(now);
  r.frames[from] = recent;
  if (r.day !== today()) {
    r.day = today();
    r.bytes = 0;
  }
  if (r.bytes + frame.length > BYTES_PER_DAY) throw new RelayError(errorText("relay.dailyLimit"), 429);
  r.bytes += frame.length;
  to.send(frame);
}
