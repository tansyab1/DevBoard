import { toast } from "@/components/ui/sonner";

/**
 * The message about the last save of the interval. It is kept here, because it stays when the owner leaves
 * the page. Each one has an ID of its own: a toast that is still closing takes a new one with the same ID
 * along.
 */
let last: string | number | undefined;

/** Shows the message in place of the last one. */
export const saveMessage = {
  saved(text: string): void {
    this.close();
    last = toast.success(text);
  },
  failed(text: string, action: { label: string; onClick: () => void }): void {
    this.close();
    last = toast.error(text, { action });
  },
  close(): void {
    if (last !== undefined) toast.dismiss(last);
    last = undefined;
  },
};
