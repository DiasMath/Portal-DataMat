"use client";

import { useEffect, useState } from "react";
import { ShieldAlert } from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

interface AccessChangedDialogProps {
  kind: "updated" | "revoked";
  onReturnToLogin: () => Promise<void>;
}

export function AccessChangedDialog({ kind, onReturnToLogin }: AccessChangedDialogProps) {
  const [secondsLeft, setSecondsLeft] = useState(10);

  useEffect(() => {
    const deadline = Date.now() + 10_000;
    const tick = () => {
      const remaining = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      setSecondsLeft(remaining);
      if (remaining === 0) void onReturnToLogin();
    };
    const interval = window.setInterval(tick, 250);
    return () => window.clearInterval(interval);
  }, [onReturnToLogin]);

  return (
    <AlertDialog open>
      <AlertDialogContent
        className="border-primary/30 bg-card text-card-foreground shadow-[0_28px_90px_rgba(0,0,0,.55)]"
        onEscapeKeyDown={(event) => event.preventDefault()}
      >
        <AlertDialogHeader>
          <div className="mb-2 flex size-11 items-center justify-center rounded-xl border border-primary/25 bg-primary/10 text-primary">
            <ShieldAlert className="size-5" aria-hidden="true" />
          </div>
          <AlertDialogTitle className="text-xl text-card-foreground">
            {kind === "revoked" ? "Seu acesso foi encerrado" : "Suas permissões foram atualizadas"}
          </AlertDialogTitle>
          <AlertDialogDescription className="leading-relaxed">
            {kind === "revoked"
              ? "Um administrador removeu seu acesso. Para continuar, entre em contato com ele."
              : "Um administrador alterou seu acesso. Entre novamente para usar as permissões atuais."}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <p className="text-sm text-muted-foreground" aria-live="polite">
          Você será levado ao login em {secondsLeft} {secondsLeft === 1 ? "segundo" : "segundos"}.
        </p>
        <AlertDialogFooter>
          <AlertDialogAction onClick={() => void onReturnToLogin()}>
            Voltar ao login agora
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
