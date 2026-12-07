import Image from "next/image";
import { Building2 } from "lucide-react";
import { isCompanyLogoDataUrl } from "@/lib/company-logo";

export function CompanyCatalogIcon({ logoDataUrl }: { logoDataUrl?: string | null }) {
  return (
    <span className="brand-catalog-icon overflow-hidden">
      {isCompanyLogoDataUrl(logoDataUrl) ? (
        <Image src={logoDataUrl} alt="" width={36} height={36} unoptimized className="size-9 object-contain" />
      ) : (
        <Building2 className="size-5" aria-hidden="true" />
      )}
    </span>
  );
}
