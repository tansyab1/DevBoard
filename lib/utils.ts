import { createCn } from "cn/config";

/**
 * Joins class names; of two classes that set the same property, the last one wins.
 * Components import it from here and not from "cn", which does not know the token names below:
 * it takes `text-display` for a colour and drops it beside `text-foreground`.
 */
export const cn = createCn({
  extend: {
    theme: {
      text: ["2xs", "display"],
      "font-weight": ["regular"],
      leading: ["body", "prose"],
      tracking: ["display", "heading", "body", "caps"],
      shadow: ["0", "1", "2", "3"],
      ease: ["standard", "out-expo", "in"],
    },
  },
});
