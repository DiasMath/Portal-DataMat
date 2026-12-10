"use client";

import { useEffect, useState } from "react";
import { ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";

interface AccessChangeNoticeProps {
  kind: "updated" | "revoked";
  effectiveAt: number;
  onReturnToLogin: () => Promise<void>;
}

export function AccessChangeNotice({ kind, effectiveAt, onReturnToLogin }: AccessChangeNoticeProps) {
  const [remainingMs, setRemainingMs] = useState(() => Math.max(0, effectiveAt - Date.now()));

  useEffect(() => {
    const tick = () => {
      const remaining = Math.max(0, effectiveAt - Date.now());
      setRemainingMs(remaining);
      if (remaining === 0) {
        window.clearInterval(interval);
        void onReturnToLogin();
      }
    };
    const interval = window.setInterval(tick, 200);
    tick();
    return () => window.clearInterval(interval);
  }, [effectiveAt, onReturnToLogin]);

  const secondsLeft = Math.ceil(remainingMs / 1000);
  return (
    <aside
      role="region"
      aria-label="Mudança de acesso agendada"
      className="fixed right-4 top-20 z-[100] w-[min(26rem,calc(100vw-2rem))] overflow-hidden rounded-xl border border-primary/40 bg-card text-card-foreground shadow-[0_24px_70px_rgba(0,0,0,.45)]"
    >
      <div className="flex gap-3 p-4">
        <div className="flex size-10 shrink-0 items-center justify-center rounded-lg border border-primary/25 bg-primary/10 text-primary">
          <ShieldAlert className="size-5" aria-hidden="true" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="font-semibold" role="alert">
            {kind === "revoked" ? "Seu acesso será encerrado" : "Suas permissões vão mudar"}
          </p>
          <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
            Salve o que estiver fazendo. Você será levado ao login em {secondsLeft} {secondsLeft === 1 ? "segundo" : "segundos"}.
          </p>
          <Button type="button" size="sm" variant="outline" className="mt-3" onClick={() => void onReturnToLogin()}>
            Voltar ao login agora
          </Button>
        </div>
      </div>
      <div className="h-1 bg-primary/15" aria-hidden="true">
        <div className="h-full bg-primary transition-[width] duration-200 ease-linear"
          style={{ width: `${Math.min(100, remainingMs / 100)}%` }} />
      </div>
    </aside>
  );
}
