"use client";

import { ProtectedRoute } from "@/components/auth/ProtectedRoute";
import { ErrorBoundary } from "@/components/shared/ErrorBoundary";
import { CrmShell } from "@/crm/components/layout/CrmShell";

export default function CrmLayout({ children }: { children: React.ReactNode }) {
  return (
    <ProtectedRoute requireModule="crm">
      <ErrorBoundary>
        <CrmShell>{children}</CrmShell>
      </ErrorBoundary>
    </ProtectedRoute>
  );
}
