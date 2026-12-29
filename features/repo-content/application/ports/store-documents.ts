import "server-only";

/**
 * The files of a repository in a sync. `prepareDocuments()` reads and renders them before the transaction of
 * the store, and `storeDocuments()` writes the result inside it.
 */
export {
  prepareDocuments,
  storeDocuments,
  type PreparedDocuments,
} from "../../infrastructure/documents";
