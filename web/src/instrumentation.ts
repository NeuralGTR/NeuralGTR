/** Runs once when the Next.js server starts (node_modules/next/dist/docs: instrumentation). */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  // Corporate networks (docs/operations/corporate-networks.md): proxy, extra CAs and a client certificate from the
  // NEURALGTR_* variables, before anything goes out. The desktop app passes its settings this way.
  // Only when asked: a hosted server without them keeps Node's defaults.
  const network = await import("./lib/network/corporate");
  if (Object.values(network.NETWORK_ENV).some((k) => process.env[k])) {
    try {
      network.applyNetwork(network.parseNetworkSettings(null, process.env));
    } catch (e) {
      console.error(`Network settings not applied: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  await (await import("./lib/i18n/request-errors")).followRequests();
  // Scheduled chats run on this server (lib/server/schedules/runner.ts), on a minute ticker in its process.
  (await import("./lib/server/schedules/runner")).ensureTicker();
}
