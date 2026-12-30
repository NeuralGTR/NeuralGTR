// Reaching a page of a packaged Electron app through the port it was started with (--remote-debugging-port), for the checks that start
// one: the handover's trial (handover.mjs), with the last Electron app that was released.

export const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** Asks again until it is so. `why` says what there was instead. */
export async function until(name, so, why = () => "", seconds = 90) {
  const end = Date.now() + seconds * 1000;
  for (;;) {
    const got = await so();
    if (got) return got;
    if (Date.now() > end) throw new Error(`${name}: not after ${seconds} s.\n${await why()}`);
    await wait(1000);
  }
}

/** What the app's page answers. Fails while it has none, which is also so when its web server didn't start. */
export async function evaluate(port, expression) {
  const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const page = pages.find((p) => p.type === "page" && p.url.startsWith("neuralgtr://app/"));
  if (!page) throw new Error(`It has no page of its own yet, only ${JSON.stringify(pages.map((p) => p.url))}.`);
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  try {
    await new Promise((yes, no) => ((socket.onopen = yes), (socket.onerror = () => no(new Error("The page can't be reached.")))));
    const answer = new Promise((r) => (socket.onmessage = (m) => r(JSON.parse(m.data))));
    socket.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression, awaitPromise: true, returnByValue: true } }));
    const { result } = await Promise.race([answer, wait(15_000).then(() => ({}))]);
    if (!result || result.exceptionDetails) throw new Error(`The page didn't do it: ${JSON.stringify(result)}`);
    return result.result.value;
  } finally {
    socket.close();
  }
}
