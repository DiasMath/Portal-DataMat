"use client";

import { useEffect } from "react";
import type { ReactNode } from "react";
import { useTheme } from "next-themes";
import { doc, onSnapshot } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { useAuth } from "@/contexts/AuthContext";
import { CrmTabBar } from "./CrmTabBar";
import { BottomNav } from "./BottomNav";
import { FollowUpModal } from "../shared/FollowUpModal";
import { PostMortemModal } from "../shared/PostMortemModal";
import { LeadSplitView } from "../shared/LeadSplitView";
import { CommandPalette } from "../shared/CommandPalette";

export function CrmShell({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const { setTheme } = useTheme();

  useEffect(() => {
    if (!user) return;
    const unsub = onSnapshot(doc(db, "users", user.uid), (snap) => {
      const data = snap.data();
      if (data?.crmTheme) setTheme(data.crmTheme);
    });
    return unsub;
  }, [user, setTheme]);

  return (
    <div className="crm-shell mt-14 min-h-[calc(100vh-3.5rem)] bg-crm-background text-crm-ink">
      <div className="hidden md:block"><CrmTabBar /></div>
      <main className="mx-auto max-w-[1600px] px-4 pb-24 pt-7 md:px-8 md:pb-16 crm-animate-fade-in">{children}</main>
      <BottomNav />
      <LeadSplitView />
      <FollowUpModal />
      <PostMortemModal />
      <CommandPalette />
    </div>
  );
}
