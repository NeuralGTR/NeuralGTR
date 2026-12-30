/** Says everything a source has to the native app, at the speed it takes it. */

import type { Socket } from "node:net";

import { HandoverError, linesFrom, type Source } from "../handover/format.js";

/** Done when the other end has all of it on disk. */
export async function give(socket: Socket, answers: AsyncIterable<string>, source: Source, stop: AbortSignal, tell: (items: number) => void = () => undefined): Promise<void> {
  let gone = false;
  const end = () => void socket.destroy();
  stop.addEventListener("abort", end);
  const closed = new Promise<void>((resolve) => socket.once("close", () => ((gone = true), resolve())));
  let taken = false;
  const answer = (async () => {
    for await (const line of answers) if (line === "taken") return void (taken = true);
  })().catch(() => undefined);
  try {
    let items = 0;
    for await (const line of linesFrom(source)) {
      if (gone || stop.aborted) throw new HandoverError("cut");
      if (line.startsWith('{"t":"part"') && line.includes('"last":true')) tell(++items);
      if (!socket.write(`${line}\n`)) await Promise.race([new Promise<void>((resolve) => socket.once("drain", resolve)), closed]);
    }
    await Promise.race([answer, closed]);
    if (!taken) throw new HandoverError("cut");
  } finally {
    stop.removeEventListener("abort", end);
    end();
  }
}
