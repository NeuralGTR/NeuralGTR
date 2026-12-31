// Waiting, for the trials of packaged apps.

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
