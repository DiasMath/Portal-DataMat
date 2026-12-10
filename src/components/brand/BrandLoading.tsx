import { useId } from "react";
import { SYMBOL_BARS } from "@/components/login/symbolBars";

type BrandLoadingProps = {
  label?: string;
};

export function BrandLoading({ label = "Carregando o Portal" }: BrandLoadingProps) {
  const id = useId().replaceAll(":", "");

  return (
    <div className="brand-loading-screen" role="status" aria-label={label}>
      <svg className="brand-loading-symbol" viewBox="0 0 837 1076" aria-hidden="true" focusable="false">
        <defs>
          {SYMBOL_BARS.map((_, index) => (
            <clipPath key={index} id={`${id}-loading-bar-${index}`}>
              <rect className={`brand-loading-level brand-loading-level-${index + 1}`} x="-10" y="0" width="860" height="1100" />
            </clipPath>
          ))}
        </defs>
        {SYMBOL_BARS.map((path, index) => (
          <path key={`track-${index}`} className="brand-loading-track" d={path} />
        ))}
        {SYMBOL_BARS.map((path, index) => (
          <path key={`fill-${index}`} className="brand-loading-fill" d={path} clipPath={`url(#${id}-loading-bar-${index})`} />
        ))}
      </svg>
    </div>
  );
}
