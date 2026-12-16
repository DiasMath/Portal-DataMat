"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { RotateCw } from "lucide-react";

const portraitPhoneQuery = "(max-width: 640px) and (orientation: portrait)";

function subscribePortraitPhone(onChange: () => void) {
  const media = window.matchMedia(portraitPhoneQuery);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}

function getPortraitPhone() {
  return window.matchMedia(portraitPhoneQuery).matches;
}

export function MobileLandscapePrompt() {
  const phonePortrait = useSyncExternalStore(subscribePortraitPhone, getPortraitPhone, () => false);
  const [dismissed, setDismissed] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);
  const ownsFullscreen = useRef(false);
  const ownsOrientationLock = useRef(false);

  useEffect(() => {
    return () => {
      if (ownsOrientationLock.current) screen.orientation.unlock();
      if (ownsFullscreen.current && document.fullscreenElement) {
        void document.exitFullscreen().catch(() => undefined);
      }
    };
  }, []);

  const openLandscape = async () => {
    setPending(true);
    setError(false);
    try {
      const orientation = screen.orientation as ScreenOrientation & { lock?: (type: "landscape") => Promise<void> };
      if (!document.documentElement.requestFullscreen || !orientation?.lock) throw new Error("Orientação indisponível");
      await document.documentElement.requestFullscreen();
      ownsFullscreen.current = true;
      await orientation.lock("landscape");
      ownsOrientationLock.current = true;
    } catch {
      if (ownsFullscreen.current && document.fullscreenElement) await document.exitFullscreen().catch(() => undefined);
      ownsFullscreen.current = false;
      setError(true);
    } finally {
      setPending(false);
    }
  };

  if (!phonePortrait || dismissed) return null;

  return <div className="fixed inset-0 z-[60] flex items-center justify-center bg-[#171719]/95 px-5 text-[#f1e8d9] sm:hidden">
    <div className="w-full max-w-sm rounded-2xl border border-white/10 bg-[#242326] p-6 text-center shadow-2xl">
      <RotateCw className="mx-auto mb-4 size-10 text-[#ffb03f]" aria-hidden="true" />
      <h2 className="text-xl font-semibold">Veja o relatório na horizontal</h2>
      <p className="mt-3 text-sm leading-relaxed text-[#c9c1b5]">Este Power BI foi feito para telas largas. Gire o celular para ler os dados com mais conforto.</p>
      {error && <p className="mt-3 text-xs text-[#ffb03f]" role="status">O navegador não girou a tela automaticamente. Gire o aparelho manualmente.</p>}
      <button type="button" onClick={() => void openLandscape()} disabled={pending} className="mt-6 w-full rounded-lg bg-[#ffb03f] px-4 py-3 text-sm font-semibold text-[#171719] disabled:opacity-60">{pending ? "Abrindo..." : "Girar e abrir em tela cheia"}</button>
      <button type="button" onClick={() => setDismissed(true)} className="mt-3 w-full rounded-lg border border-white/20 px-4 py-3 text-sm text-[#f1e8d9]">Continuar na vertical</button>
      <button type="button" onClick={() => window.history.back()} className="mt-4 text-xs text-[#c9c1b5] underline underline-offset-4">Voltar aos dashboards</button>
    </div>
  </div>;
}
