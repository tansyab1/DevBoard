/** Module boundaries of architecture §5, for `eslint-plugin-boundaries`. */

const FEATURE = { capture: ["feature"] };

/** Kinds of files. The first match counts, so a special file stands before its folder. */
const FILES = [
  { category: "app", pattern: "app/**" },
  { category: "root-entry", pattern: "{proxy,instrumentation,instrumentation-client}.ts" },
  { category: "primitive", pattern: "components/ui/**" },
  { category: "composition", pattern: "components/devboard/**" },
  { category: "feature-index", pattern: "features/(*)/application/index.ts", ...FEATURE },
  { category: "feature-port", pattern: "features/(*)/application/ports/**", ...FEATURE },
  { category: "feature-application", pattern: "features/(*)/application/**", ...FEATURE },
  { category: "feature-domain", pattern: "features/(*)/domain/**", ...FEATURE },
  { category: "feature-infrastructure", pattern: "features/(*)/infrastructure/**", ...FEATURE },
  { category: "feature-ui", pattern: "features/(*)/ui/**", ...FEATURE },
  { category: "api-client", pattern: "platform/http/{client,api-types.gen}.ts" },
  { category: "github", pattern: "platform/github/**" },
  { category: "seal", pattern: "platform/seal/**" },
  { category: "platform", pattern: "platform/**" },
  { category: "worker", pattern: "worker/**" },
  { category: "db", pattern: "db/**" },
  { category: "lib", pattern: "lib/**" },
  { category: "hooks", pattern: "hooks/**" },
  { category: "catalogue", pattern: "i18n/catalogue.ts" },
  { category: "i18n", pattern: "i18n/**" },
  { category: "messages", pattern: "messages/**" },
  { category: "tools", pattern: "tools/**" },
  { category: "tests", pattern: "tests/**" },
];

const I18N = ["i18n", "catalogue"];
const PLATFORM = ["platform", "github", "api-client"];
const FEATURE_SERVER = [
  "feature-index",
  "feature-port",
  "feature-application",
  "feature-domain",
  "feature-infrastructure",
];

const from = (categories, ...to) => ({
  from: { file: { categories } },
  allow: { to: to.map((file) => ({ file })) },
});
const any = (...categories) => ({ categories });
/** Files of the same feature. */
const own = (...categories) => ({
  categories,
  captured: { feature: "{{ from.file.captured.feature }}" },
});
/** The public side of any feature. */
const PUBLIC = any("feature-index");

const POLICIES = [
  // app/ and worker/ connect adapters to use cases.
  from(
    "app",
    any("app", "primitive", "composition", "feature-ui", ...FEATURE_SERVER, ...PLATFORM),
    any("lib", "hooks", ...I18N),
  ),
  from("worker", any("worker", "lib", "seal", ...FEATURE_SERVER, ...PLATFORM)),
  from("root-entry", any("lib", ...I18N, ...PLATFORM)),

  from("primitive", any("primitive", "lib", "hooks")),
  from("composition", any("composition", "primitive", "lib", "hooks", ...I18N, "api-client")),

  // ui → application → domain
  from(
    "feature-ui",
    own("feature-ui", "feature-application", "feature-port", "feature-domain"),
    PUBLIC,
    any("primitive", "composition", "lib", "hooks", ...I18N, "api-client"),
  ),
  from(
    "feature-application",
    own("feature-application", "feature-port", "feature-domain"),
    PUBLIC,
    any("lib", ...PLATFORM),
  ),
  from("feature-index", own("feature-application", "feature-port", "feature-domain")),
  from("feature-domain", own("feature-domain"), any("lib")),
  from(
    "feature-infrastructure",
    own("feature-infrastructure", "feature-application", "feature-port", "feature-domain"),
    PUBLIC,
    any("lib", ...PLATFORM),
  ),
  // A port file is the only file that its later task replaces, so it names its own adapter.
  from(
    "feature-port",
    own("feature-port", "feature-application", "feature-domain", "feature-infrastructure"),
    PUBLIC,
    any("lib", ...PLATFORM),
  ),

  from(PLATFORM, any("lib", ...PLATFORM)),
  // Architecture §8: `web` never holds APP_ENCRYPTION_KEY. Only worker/ and the setup commands open the
  // seal, and hand the key on. `web` may import all other platform code, so none of it opens the seal.
  from("seal", any("seal", "lib", "platform")),
  // The budget stores its usage events through the port `usage/record-event` (T-045).
  from("github", { ...PUBLIC, captured: { feature: "usage" } }),

  from("db", any("db", "lib", ...FEATURE_SERVER, ...PLATFORM)),
  from("lib", any("lib")),
  from("hooks", any("hooks", "lib")),
  from("i18n", any(...I18N, "lib")),
  // The one loader of the texts. It has `server-only`, so that they never reach the browser as a whole.
  from("catalogue", any("messages", "i18n", "lib")),
  from("tools", any("tools", "lib", "seal", ...PLATFORM)),
];

export const boundarySettings = {
  "boundaries/files": FILES,
  "boundaries/files-single-match": true,
  "boundaries/dependency-nodes": ["import", "dynamic-import", "export", "require"],
  "import/resolver": { typescript: { alwaysTryTypes: true } },
};

/** @type {import("eslint").Linter.RulesRecord} */
export const boundaryRules = {
  "boundaries/no-unknown-files": "error",
  "boundaries/dependencies": [
    "error",
    {
      default: "disallow",
      checkInternals: true,
      checkUnknownLocals: true,
      message:
        "'{{ from.file.categories.[0] }}' may not import '{{ to.file.categories.[0] }}' ({{ dependency.source }}). See architecture §5.",
      policies: POLICIES,
    },
  ],
};
