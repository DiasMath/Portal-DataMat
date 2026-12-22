"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { BrandLoading } from "./BrandLoading";

type BrandLoadingGateProps = {
  pending: boolean;
  label: string;
  children: ReactNode;
  onFilled?: () => void;
  shortCycle?: boolean;
};

export function BrandLoadingGate({ pending, label, children, onFilled, shortCycle = false }: BrandLoadingGateProps) {
  const [holding, setHolding] = useState(pending);
  const loaderRef = useRef<HTMLDivElement>(null);
  const onFilledRef = useRef(onFilled);
  const visible = pending || holding;

  useEffect(() => {
    onFilledRef.current = onFilled;
  }, [onFilled]);

  useEffect(() => {
    if (pending) setHolding(true);
  }, [pending]);

  useEffect(() => {
    if (!visible) return;

    let frame = 0;
    let filledSince: number | null = null;
    // Abas em segundo plano podem pausar o requestAnimationFrame e nunca observar
    // os três níveis preenchidos. Um ciclo completo garante a saída nesse caso.
    const fallback = window.setTimeout(() => {
      onFilledRef.current?.();
      if (!pending) setHolding(false);
    }, shortCycle ? 1800 : 3000);
    const checkFill = (now: number) => {
      const bars = loaderRef.current?.querySelectorAll<SVGRectElement>(".brand-loading-level");
      const filled = bars?.length === 3 && Array.from(bars).every((bar) => {
        const transform = getComputedStyle(bar).transform;
        if (transform === "none") return true;

        const is3d = transform.startsWith("matrix3d(");
        if (!is3d && !transform.startsWith("matrix(")) return false;
        const values = transform.slice(transform.indexOf("(") + 1, -1).split(",").map(Number);
        const offset = is3d ? values[13] : values[5];
        return Number.isFinite(offset) && Math.abs(offset) < 0.5;
      });

      if (filled) {
        filledSince ??= now;
        if (now - filledSince >= 120) {
          onFilledRef.current?.();
          if (!pending) {
            setHolding(false);
            return;
          }
        }
      } else {
        filledSince = null;
      }

      frame = requestAnimationFrame(checkFill);
    };

    frame = requestAnimationFrame(checkFill);
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(fallback);
    };
  }, [pending, visible, shortCycle]);

  return visible ? <div ref={loaderRef} className={shortCycle ? "brand-loading-short-cycle" : undefined}><BrandLoading label={label} /></div> : <>{children}</>;
}
