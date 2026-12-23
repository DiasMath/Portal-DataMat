"use client";

import { ProtectedRoute } from "@/components/auth/ProtectedRoute";
import { PipelinesShell } from "@/components/pipelines/PipelinesShell";

export default function PipelinesLayout({ children }: { children: React.ReactNode }) {
  return <ProtectedRoute requireMasterAdmin><PipelinesShell>{children}</PipelinesShell></ProtectedRoute>;
}
