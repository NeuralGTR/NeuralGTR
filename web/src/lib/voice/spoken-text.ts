/** What a message box holds once `spoken` is added after its `text` (hooks/use-voice-input.ts). */
export function withSpoken(text: string, spoken: string): string {
  const words = spoken.trim();
  if (!words) return text;
  return text.trim() ? `${text.trimEnd()} ${words}` : words;
}
