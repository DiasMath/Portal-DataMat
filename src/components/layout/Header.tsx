"use client";

import Link from "next/link";
import Image from "next/image";
import { usePathname } from "next/navigation";
import { useAuth } from "@/contexts/AuthContext";
import { UserNav } from "./UserNav";
import { isPortalBrandPath } from "@/lib/portal-brand";
import { Menu } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

export function Header() {
  const { user, userData, isAdmin, isMasterAdmin } = useAuth();
  const pathname = usePathname();
  const branded = isPortalBrandPath(pathname);

  if (branded) {
    const canAdmin = isAdmin || isMasterAdmin || userData?.permissions?.canEdit;
    const canResources = isMasterAdmin || !!userData?.companyId || !!userData?.permissions?.allowedResources;
    const links = [
      ...(canAdmin ? [{ href: "/admin", label: "Administração" }] : []),
      { href: "/dashboard", label: "Dashboards" },
      ...(canResources ? [{ href: "/resources", label: "Recursos" }] : []),
    ];

    return (
      <header className="fixed inset-x-0 top-0 z-50 border-b border-white/10 bg-[#171719]/95 text-[#f1e8d9] backdrop-blur-xl">
        <div className="mx-auto flex h-16 w-full max-w-7xl items-center gap-6 px-4 md:px-8">
          <Link href="/" aria-label="DATAMAT, início do Portal" className="flex shrink-0 items-center gap-3">
            <Image
              src="/brand/datamat-horizontal.svg"
              alt="DATAMAT"
              width={174}
              height={35}
              priority
              className="h-8 w-auto max-w-[150px] sm:max-w-none"
            />
            <span className="hidden border-l border-white/15 pl-3 text-[10px] font-bold tracking-[0.22em] text-[#b9b6b1] lg:block">
              PORTAL
            </span>
          </Link>
          <nav aria-label="Navegação do Portal" className="ml-auto hidden items-center gap-7 md:flex">
            {links.map(({ href, label }) => {
              const active = pathname === href || pathname.startsWith(href + "/");
              return (
                <Link
                  key={href}
                  href={href}
                  aria-current={active ? "page" : undefined}
                  className={
                    "relative py-2 text-sm font-medium transition-colors after:absolute after:inset-x-0 after:-bottom-0.5 after:h-px after:origin-left after:bg-[#ffb03f] after:transition-transform after:duration-300 " +
                    (active
                      ? "text-[#f1e8d9] after:scale-x-100"
                      : "text-[#f1e8d9]/70 after:scale-x-0 hover:text-[#ffb03f] hover:after:scale-x-100")
                  }
                >
                  {label}
                </Link>
              );
            })}
          </nav>
          <div className="ml-auto flex items-center gap-2 md:ml-2">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  aria-label="Abrir navegação do Portal"
                  className="inline-flex size-10 items-center justify-center rounded-full border border-white/15 text-[#f1e8d9] transition-colors hover:border-[#ffb03f]/50 hover:text-[#ffb03f] md:hidden"
                >
                  <Menu className="size-5" aria-hidden="true" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56 border-white/10 bg-[#242326] p-2 text-[#f1e8d9] md:hidden">
                <DropdownMenuLabel className="px-2 pb-2 text-[10px] font-bold uppercase tracking-[0.18em] text-[#b9b6b1]">Navegação</DropdownMenuLabel>
                {links.map(({ href, label }) => (
                  <DropdownMenuItem key={href} asChild className="cursor-pointer focus:bg-[#ffb03f]/10 focus:text-[#ffb03f]">
                    <Link href={href} aria-current={pathname === href || pathname.startsWith(href + "/") ? "page" : undefined}>
                      {label}
                    </Link>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
            {user && <UserNav branded />}
          </div>
        </div>
      </header>
    );
  }

  const baseClasses =
    "flex items-center justify-between px-6 border-b border-navbar-accent/20 bg-navbar backdrop-blur supports-[backdrop-filter]:bg-navbar/95";

  return (
    <nav
      className={`${baseClasses} absolute top-0 left-0 w-full h-[42px] z-50`}
    >
      <Link
        href="/"
        className="flex items-center gap-2"
      >
        <Image
          src="/logo.png"
          alt="Datamat"
          width={32}
          height={32}
          className="h-8 w-8"
        />
        <span className="text-2xl font-datamat font-[700] leading-none -mb-1 tracking-tight">
          DATA<span className="text-yellow-text">MAT</span>
        </span>
      </Link>

      <div className="flex items-center gap-4">{user && <UserNav />}</div>
    </nav>
  );
}

