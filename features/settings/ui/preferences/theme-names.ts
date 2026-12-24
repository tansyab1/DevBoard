import { type LucideIcon, MonitorIcon, MoonIcon, SunIcon } from "lucide-react";
import type { Theme } from "@/lib/preferences";

/** In the order of the design. The name is `shell.theme.<theme>`. */
export const THEMES: readonly { readonly theme: Theme; readonly Icon: LucideIcon }[] = [
  { theme: "light", Icon: SunIcon },
  { theme: "dark", Icon: MoonIcon },
  { theme: "system", Icon: MonitorIcon },
];
