/**
 * Stored beside the HTML as `renderer_version`. Raise it with every change of the output, also one
 * that comes from a new version of a library: stored sources are then rendered again.
 */
export const RENDERER_VERSION = 3;

/**
 * The oldest version whose HTML may still be shown. Raise it to the new `RENDERER_VERSION` when that one closes a
 * hole: when an older one let something through that `rehype-sanitize` or the rules for links must stop. Until the
 * pipeline has made a text again, the pages then say that it is not processed yet. A change of the looks only does
 * not need it.
 */
export const SAFE_SINCE_VERSION = 1;
