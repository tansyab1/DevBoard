/**
 * Leaves the pages of the owner after the session has ended, by a full page load: nothing stays in memory or
 * in the cache of the router. The new page takes the place of this one in the history.
 */
export function leaveOwnerPages(address: string): void {
  window.location.replace(address);
}

/**
 * Loads a page again that the browser brings back from its back/forward cache, because the session can have
 * ended since. Hides it until then. Returns a function that stops the watch.
 */
export function reloadWhenRestored(): () => void {
  const reload = ({ persisted }: PageTransitionEvent) => {
    if (!persisted) return;
    document.body.hidden = true;
    window.location.reload();
  };
  window.addEventListener("pageshow", reload);
  return () => window.removeEventListener("pageshow", reload);
}
