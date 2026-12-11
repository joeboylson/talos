import { Columns3Icon, FolderIcon, MessagesSquareIcon, ServerIcon, SettingsIcon, type LucideIcon } from "lucide-react";
import type { View } from "@/constants";
import type { PageLocation } from "@/hooks/use-page-path";

type NavItem = { view: View; icon: LucideIcon };

const ITEMS: NavItem[] = [
  { view: "sessions", icon: MessagesSquareIcon },
  { view: "boards", icon: Columns3Icon },
  { view: "folders", icon: FolderIcon },
  { view: "machines", icon: ServerIcon },
];

// Sessions first, since that's where the work is. Settings is only for the admin.
export const buildNavItems = (isAdmin: boolean): NavItem[] => (isAdmin ? [...ITEMS, { view: "settings", icon: SettingsIcon }] : ITEMS);

export const viewLocation = (pageKind: View): PageLocation => ({ pageKind, machineName: null, sessionId: null });
