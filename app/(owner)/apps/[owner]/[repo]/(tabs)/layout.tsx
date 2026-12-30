import type { ReactNode } from "react";
import { AppTabs } from "@/features/app-detail/ui/tabs";
import { requireOwnerPage } from "@/features/auth/infrastructure/owner-page";

export default async function TabsLayout({ children }: { children: ReactNode }) {
  await requireOwnerPage();
  return <AppTabs>{children}</AppTabs>;
}
