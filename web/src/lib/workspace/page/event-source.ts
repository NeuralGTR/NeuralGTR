/** `EventSource` over the page's own `fetch` (page.ts): the events of a stream, and a new try when it drops. */

const RETRY_MS = 3000;

export function eventSourceOver(request: typeof fetch) {
  return class EventSource {
    static readonly CONNECTING = 0;
    static readonly OPEN = 1;
    static readonly CLOSED = 2;
    readyState = 0;
    onopen: ((e: Event) => void) | null = null;
    onmessage: ((e: MessageEvent) => void) | null = null;
    onerror: ((e: Event) => void) | null = null;
    readonly url: string;
    private readonly stop = new AbortController();

    constructor(url: string) {
      this.url = url;
      void this.run();
    }

    close(): void {
      this.readyState = 2;
      this.stop.abort();
    }

    private async run(): Promise<void> {
      const { signal } = this.stop;
      while (!signal.aborted) {
        try {
          const res = await request(this.url, { headers: { Accept: "text/event-stream" }, cache: "no-store", signal });
          // An answer that isn't a stream is the last one, as in a browser: signed out, or not offered here.
          if (!res.ok || !res.body || !res.headers.get("content-type")?.startsWith("text/event-stream")) {
            void res.body?.cancel();
            this.readyState = 2;
            this.onerror?.(new Event("error"));
            return;
          }
          this.readyState = 1;
          this.onopen?.(new Event("open"));
          await this.read(res.body);
        } catch {
          // Dropped, or never reached.
        }
        if (signal.aborted) return;
        this.readyState = 0;
        this.onerror?.(new Event("error"));
        await new Promise((r) => setTimeout(r, RETRY_MS));
      }
    }

    private async read(body: ReadableStream<Uint8Array>): Promise<void> {
      let text = "";
      let data: string[] = [];
      for await (const part of body.pipeThrough(new TextDecoderStream() as ReadableWritablePair<string, Uint8Array>)) {
        const lines = (text + part).split(/\r?\n/);
        text = lines.pop()!;
        for (const line of lines) {
          if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
          else if (!line && data.length) {
            const said = data.join("\n");
            data = [];
            if (this.readyState === 1) this.onmessage?.(new MessageEvent("message", { data: said }));
          }
        }
      }
    }
  };
}
