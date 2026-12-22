"use client";

import { ProtectedRoute } from "@/components/auth/ProtectedRoute";

export default function PipelinesLayout({ children }: { children: React.ReactNode }) {
  return <ProtectedRoute requireMasterAdmin>{children}</ProtectedRoute>;
}
