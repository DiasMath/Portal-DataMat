"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { doc, onSnapshot } from "firebase/firestore";
import { useAuth } from "@/contexts/AuthContext";
import { db } from "@/lib/firebase";
import { isCompanyLogoDataUrl } from "@/lib/company-logo";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

export function UserNav({ branded = false, hamburger = false, compact = false }: { branded?: boolean; hamburger?: boolean; compact?: boolean }) {
  const { user, userData, signOut, isAdmin, isMasterAdmin } = useAuth();
  const hasAdminAccess = isAdmin || isMasterAdmin || userData?.permissions?.canEdit;
  const hasCompanyAccess = !!userData?.companyId; // Usuário comum com empresa
  const hasResourceAccess = hasCompanyAccess || (branded && (isMasterAdmin || !!userData?.permissions?.allowedResources));
  const router = useRouter();
  const [companyLogo, setCompanyLogo] = useState<{ id: string; name: string; dataUrl: string | null } | null>(null);
  const closedByPointerRef = useRef(false);

  useEffect(() => {
    const companyId = userData?.companyId;
    if (!hamburger || !companyId || !userData.authorized) return;
    return onSnapshot(doc(db, "companies", companyId), (snapshot) => {
      const company = snapshot.data();
      setCompanyLogo({
        id: companyId,
        name: typeof company?.name === "string" ? company.name : "",
        dataUrl: isCompanyLogoDataUrl(company?.logoDataUrl) ? company.logoDataUrl : null,
      });
    }, (error) => console.error("Erro ao buscar logo da empresa:", error));
  }, [hamburger, userData?.companyId, userData?.authorized]);

  const handleLogout = async () => {
    try {
      sessionStorage.clear();
      await signOut();
      router.push("/login");
    } catch (error) {
      console.error("Erro ao fazer logout:", error);
    }
  };

  if (!user || !userData) {
    return null;
  }

  const getInitials = () => {
    if (userData.displayName) {
      return userData.displayName
        .split(" ")
        .map((name) => name[0])
        .join("")
        .toUpperCase()
        .slice(0, 2);
    }
    return userData.email[0].toUpperCase();
  };

  const linkedCompany = userData.authorized && companyLogo?.id === userData.companyId ? companyLogo : null;
  const companyInitials = linkedCompany?.name.split(/\s+/).map((part) => part[0]).join("").toUpperCase().slice(0, 2);

  const getRoleDisplay = () => {
    switch (userData.role) {
      case "master_admin":
        return "Master Administrador";
      case "admin":
        return "Administrador";
      case "user":
        return "Usuário";
      default:
        return "Usuário";
    }
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          aria-label={hamburger ? "Abrir menu do usuário" : "Abrir menu da conta"}
          className={branded ? `relative ${compact ? "size-8" : "size-10"} rounded-full border border-transparent bg-transparent p-0 text-[#f1e8d9] hover:bg-white/5 hover:text-[#ffb03f] hover:ring-2 hover:ring-[#ffb03f]/50` : "relative h-8 w-8 rounded-full"}
        >
          <Avatar className={branded ? `${compact ? "size-8" : "size-10"} border-0` : "h-8 w-8 shadow-md"}>
            {(hamburger ? linkedCompany?.dataUrl || user.photoURL : user.photoURL) && (
              <AvatarImage
                src={hamburger ? linkedCompany?.dataUrl || user.photoURL || undefined : user.photoURL || undefined}
                alt={hamburger && linkedCompany?.dataUrl ? `Logo de ${linkedCompany.name}` : userData.displayName || userData.email}
                className="object-cover"
              />
            )}
            <AvatarFallback>{hamburger && companyInitials ? companyInitials : getInitials()}</AvatarFallback>
          </Avatar>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        className={branded ? "w-60 border-white/10 bg-[#242326] text-[#f5f0e7]" : "w-56"}
        align="end"
        onPointerDownOutside={() => { closedByPointerRef.current = true; }}
        onCloseAutoFocus={(event) => {
          if (closedByPointerRef.current) event.preventDefault();
          closedByPointerRef.current = false;
        }}
      >
        <DropdownMenuLabel className="font-normal">
          <div className="flex flex-col space-y-1">
            <p className="text-sm font-medium leading-none">
              {userData.displayName || "Usuário"}
            </p>
            <p className="text-xs leading-none text-muted-foreground">
              {userData.email}
            </p>
            <p className="text-xs leading-none text-muted-foreground">
              {getRoleDisplay()}
            </p>
          </div>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        {!branded && <DropdownMenuGroup>
          {hasAdminAccess && (
            <DropdownMenuItem asChild>
              <Link href="/admin">Painel Administrativo</Link>
            </DropdownMenuItem>
          )}
          <DropdownMenuItem asChild>
            <Link href="/dashboard">Dashboard</Link>
          </DropdownMenuItem>
          {isMasterAdmin && (
            <DropdownMenuItem asChild>
              <Link href="/sql-workbench">SQL Workbench</Link>
            </DropdownMenuItem>
          )}
          {hasResourceAccess && (
            <DropdownMenuItem asChild>
              <Link href="/resources">Recursos</Link>
            </DropdownMenuItem>
          )}
        </DropdownMenuGroup>}
        {!branded && <DropdownMenuSeparator />}
        <DropdownMenuItem onClick={handleLogout}>Sair</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

