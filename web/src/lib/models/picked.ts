/** A model chosen on another page (the one a scanned Local Anywhere code opens), for the chat to start with once. */
const KEY = "neuralgtr.model.pick";

export function pickOnOpen(id: string): void {
  try {
    window.sessionStorage.setItem(KEY, id);
  } catch {
    // Storage blocked: it is in the model menu all the same.
  }
}

export function takePick(): string | null {
  try {
    const id = window.sessionStorage.getItem(KEY);
    window.sessionStorage.removeItem(KEY);
    return id;
  } catch {
    return null;
  }
}
