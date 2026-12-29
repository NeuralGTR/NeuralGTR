/** Key names as the model writes them ("Enter", "Control+a", "Meta+Shift+K") into CDP key events. Pure. */

export interface KeyPress {
  key: string;
  code: string;
  keyCode: number;
  /** The text a key types ("a", "\r"); none for a key that only moves or edits, or with Control/Alt/Meta held. */
  text?: string;
  modifiers: number;
}

/** CDP modifier bits. */
const MODS: Record<string, number> = { alt: 1, option: 1, control: 2, ctrl: 2, meta: 4, cmd: 4, command: 4, shift: 8 };

const SPECIAL: Record<string, { key: string; code: string; keyCode: number; text?: string }> = {
  enter: { key: "Enter", code: "Enter", keyCode: 13, text: "\r" },
  return: { key: "Enter", code: "Enter", keyCode: 13, text: "\r" },
  tab: { key: "Tab", code: "Tab", keyCode: 9 },
  escape: { key: "Escape", code: "Escape", keyCode: 27 },
  esc: { key: "Escape", code: "Escape", keyCode: 27 },
  backspace: { key: "Backspace", code: "Backspace", keyCode: 8 },
  delete: { key: "Delete", code: "Delete", keyCode: 46 },
  space: { key: " ", code: "Space", keyCode: 32, text: " " },
  arrowup: { key: "ArrowUp", code: "ArrowUp", keyCode: 38 },
  arrowdown: { key: "ArrowDown", code: "ArrowDown", keyCode: 40 },
  arrowleft: { key: "ArrowLeft", code: "ArrowLeft", keyCode: 37 },
  arrowright: { key: "ArrowRight", code: "ArrowRight", keyCode: 39 },
  up: { key: "ArrowUp", code: "ArrowUp", keyCode: 38 },
  down: { key: "ArrowDown", code: "ArrowDown", keyCode: 40 },
  left: { key: "ArrowLeft", code: "ArrowLeft", keyCode: 37 },
  right: { key: "ArrowRight", code: "ArrowRight", keyCode: 39 },
  home: { key: "Home", code: "Home", keyCode: 36 },
  end: { key: "End", code: "End", keyCode: 35 },
  pageup: { key: "PageUp", code: "PageUp", keyCode: 33 },
  pagedown: { key: "PageDown", code: "PageDown", keyCode: 34 },
};

/** One key with its modifiers ("Control+Shift+a"); throws on an unknown name. */
export function parseKey(spec: string): KeyPress {
  const parts = spec.split("+").map((p) => p.trim()).filter(Boolean);
  if (!parts.length) throw new Error("No key given.");
  let modifiers = 0;
  for (const m of parts.slice(0, -1)) {
    const bit = MODS[m.toLowerCase()];
    if (bit === undefined) throw new Error(`Unknown modifier ${m} in ${spec}: use Control, Alt, Shift or Meta.`);
    modifiers |= bit;
  }
  const name = parts.at(-1)!;
  const typing = (modifiers & (1 | 2 | 4)) === 0;
  const special = SPECIAL[name.toLowerCase()];
  if (special) return { ...special, text: typing ? special.text : undefined, modifiers };
  const fn = /^f([1-9]|1[0-2])$/i.exec(name);
  if (fn) return { key: `F${fn[1]}`, code: `F${fn[1]}`, keyCode: 111 + Number(fn[1]), modifiers };
  if ([...name].length === 1) {
    const ch = modifiers & 8 && /[a-z]/.test(name) ? name.toUpperCase() : name;
    const upper = name.toUpperCase();
    const code = /[a-z]/i.test(name) ? `Key${upper}` : /\d/.test(name) ? `Digit${name}` : "";
    return { key: ch, code, keyCode: upper.charCodeAt(0), text: typing ? ch : undefined, modifiers };
  }
  throw new Error(`Unknown key ${name}. Use a character, or Enter, Tab, Escape, Backspace, Delete, Space, ArrowUp/Down/Left/Right, Home, End, PageUp, PageDown, F1-F12.`);
}

/** Several keys pressed one after another: "Tab Tab Enter". */
export const parseKeys = (spec: string) => spec.trim().split(/\s+/).filter(Boolean).map(parseKey);
