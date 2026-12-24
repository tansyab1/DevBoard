/**
 * HTML that went through the pipeline of ADR-0006, whose last step sanitises it. A plain string does
 * not fit. Lint allows `as SanitisedHtml` only in the pipeline and in the reader of its stored result.
 */
export type SanitisedHtml = string & { readonly __brand: "SanitisedHtml" };
