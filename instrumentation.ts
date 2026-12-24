/** Next.js calls this once when a server starts, before the first request. */
export async function register(): Promise<void> {
  // Next.js replaces the variable at build time, so other runtimes do not load the Node.js modules.
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startLogging } = await import("@/platform/logging");
    startLogging("web");
  }
}
