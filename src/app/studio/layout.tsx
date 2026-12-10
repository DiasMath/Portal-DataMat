'use client';

import { ProtectedRoute } from '@/components/auth/ProtectedRoute';

export default function StudioLayout({ children }: { children: React.ReactNode }) {
  return (
    <ProtectedRoute requireMasterAdmin>
      <div className="h-full w-full overflow-hidden bg-background text-foreground flex flex-col">
        {children}
      </div>
    </ProtectedRoute>
  );
}
