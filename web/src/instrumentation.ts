/** Runs once when the Next.js server starts (node_modules/next/dist/docs: instrumentation). */
export async function register() {
  // Scheduled chats run on this server (lib/server/schedules/runner.ts), on a minute ticker in its process.
  if (process.env.NEXT_RUNTIME === "nodejs") (await import("./lib/server/schedules/runner")).ensureTicker();
}
