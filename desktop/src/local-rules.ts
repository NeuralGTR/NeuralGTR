/** Pure rules for local models (local-models.ts), unit tested. docs/product/desktop.md#local-models */

/** Downloads come only from Hugging Face over HTTPS, and only .gguf files. */
export function modelDownloadAllowed(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && ["huggingface.co", "hf.co"].includes(u.hostname) && /\.gguf$/i.test(u.pathname) && !u.username && !u.password;
  } catch {
    return false;
  }
}

/** A short id for the picker, from the file name, unique among `taken`. */
export function modelIdFromName(file: string, taken: string[]): string {
  const base =
    file
      .replace(/\.gguf$/i, "")
      .toLowerCase()
      .replace(/[^a-z0-9.-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "model";
  let id = base;
  for (let n = 2; taken.includes(id); n++) id = `${base}-${n}`;
  return id;
}

/** llama-server's arguments, as scripts/serve/gguf.sh runs it: loopback only, all layers on the GPU, the model's own chat template. */
export function llamaArgs(o: { model: string; port: number; alias: string; ctx: number }): string[] {
  return ["-m", o.model, "--host", "127.0.0.1", "--port", String(o.port), "--alias", o.alias, "-c", String(o.ctx), "-ngl", "99", "--jinja", "-fa", "on", "--reasoning-format", "deepseek"];
}
