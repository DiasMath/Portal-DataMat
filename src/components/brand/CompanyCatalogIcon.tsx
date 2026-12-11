import Image from "next/image";
import { Building2 } from "lucide-react";
import { isCompanyLogoDataUrl } from "@/lib/company-logo";

export function CompanyCatalogIcon({ logoDataUrl }: { logoDataUrl?: string | null }) {
  return (
    <span className="brand-catalog-icon overflow-hidden">
      {isCompanyLogoDataUrl(logoDataUrl) ? (
        <Image src={logoDataUrl} alt="" width={44} height={44} unoptimized className="size-full object-cover" />
      ) : (
        <Building2 className="size-5" aria-hidden="true" />
      )}
    </span>
  );
}
