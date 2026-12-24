import { noLiteralText } from "./no-literal-text.mjs";
import { ruleTester } from "./testing/rule-tester";

const errors = [{ messageId: "literal" }];

ruleTester.run("no-literal-text", noLiteralText, {
  valid: [
    {
      name: "accepts a text of the catalogue",
      code: `<p aria-label={t("label")}>{t("title")}</p>`,
    },
    { name: "accepts data", code: `<p title={app.name}>{app.name}</p>` },
    { name: "accepts signs and numbers", code: `<p>{count} · 100% —{" "}</p>` },
    { name: "accepts an empty alternative text", code: `<img alt="" />` },
    {
      name: "accepts technical attributes",
      code: `<input type="text" name="query" id="search" />`,
    },
    { name: "accepts a template of data", code: "<p>{`${owner}/${repo}`}</p>" },
    { name: "accepts a comparison", code: `<p>{status === "idea" && <Icon />}</p>` },
    { name: "accepts a translated toast", code: `toast.error(t("failed"))` },
  ],
  invalid: [
    { name: "reports literal JSX text", code: `<p>Save</p>`, errors },
    { name: "reports text of another script", code: `<p>Lưu</p>`, errors },
    { name: "reports a string in braces", code: `<p>{"Save"}</p>`, errors },
    { name: "reports a template with words", code: "<p>{`${count} apps`}</p>", errors },
    {
      name: "reports both sides of a condition",
      code: `<p>{isOpen ? "Close" : "Open"}</p>`,
      errors: [...errors, ...errors],
    },
    { name: "reports a fallback", code: `<p>{name ?? "Unknown"}</p>`, errors },
    { name: "reports an accessible name", code: `<button aria-label="Close" />`, errors },
    {
      name: "reports a conditional placeholder",
      code: `<input placeholder={isWide ? "Search apps" : t("search")} />`,
      errors,
    },
    { name: "reports a joined text", code: `<p>{"Hello " + name}</p>`, errors },
    { name: "reports a toast", code: `toast("Saved")`, errors },
    { name: "reports a toast of a kind", code: `toast.error("Failed")`, errors },
  ],
});
