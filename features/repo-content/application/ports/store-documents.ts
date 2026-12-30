import "server-only";

/**
 * The files of a repository in a sync. `prepareDocuments()` reads and renders them before the transaction of
 * the store, and `storeDocuments()` writes the result inside it. Who stores another owner or name of an app calls
 * `dropMovedHtml()` in the same transaction.
 */
export {
  dropMovedHtml,
  prepareDocuments,
  storeDocuments,
  type PreparedDocuments,
} from "../../infrastructure/documents";
