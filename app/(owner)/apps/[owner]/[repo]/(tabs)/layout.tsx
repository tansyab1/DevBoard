import type { ReactNode } from "react";
import { AppTabs } from "@/features/app-detail/ui/tabs";

export default function TabsLayout({ children }: { children: ReactNode }) {
  return <AppTabs>{children}</AppTabs>;
}
