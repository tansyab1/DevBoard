/** Next.js calls this once when a server starts, before the first request. */
export async function register(): Promise<void> {
  // Next.js replaces the variable at build time, so other runtimes do not load the Node.js modules.
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startLogging, startStep } = await import("@/platform/logging");
    startLogging("web");
    // Refuses an address without checked TLS in production (NR-024). It opens no connection yet.
    const { getWebDatabase } = await import("@/platform/db");
    startStep(getWebDatabase);
  }
}
