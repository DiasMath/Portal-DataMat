"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

export default function CrmPage() {
  const router = useRouter();

  useEffect(() => {
    router.replace("/crm/dashboard");
  }, [router]);

  return (
    <div className="flex items-center justify-center h-full">
      <div className="text-muted-foreground">Carregando CRM...</div>
    </div>
  );
}
