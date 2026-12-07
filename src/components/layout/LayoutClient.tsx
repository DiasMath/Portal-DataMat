"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { Header } from "@/components/layout/Header";
import { isPortalBrandPath } from "@/lib/portal-brand";

export function LayoutClient({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const isBranded = isPortalBrandPath(pathname);

  useEffect(() => {
    document.body.classList.toggle("datamat-portal", isBranded);
    return () => document.body.classList.remove("datamat-portal");
  }, [isBranded]);

  useEffect(() => {
    const handleContextMenu = (e: MouseEvent) => {
      e.preventDefault();
    };
    document.addEventListener("contextmenu", handleContextMenu);
    return () => document.removeEventListener("contextmenu", handleContextMenu);
  }, []);
  const isLoginPage = pathname === "/login" || pathname === "/forgot-password" || pathname === "/unauthorized" || pathname.startsWith("/auth/");
  const isStudio = pathname.startsWith("/studio");

  if (isLoginPage) {
    return <>{children}</>;
  }

  if (isStudio) {
    return (
      <div className="h-screen w-full overflow-hidden">
        <Header />
        <main className="mt-14 h-[calc(100vh-3.5rem)] w-full overflow-hidden">{children}</main>
      </div>
    );
  }

  return (
    <>
      <Header />
      <main className="flex-grow">{children}</main>
    </>
  );
}
