"use client";

import Image from "next/image";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/contexts/AuthContext";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { sendPasswordResetEmail } from "firebase/auth";
import { auth } from "@/lib/firebase";
import { CircleAlert, Eye, EyeOff, Mail, Lock } from "lucide-react";
import { toast } from "sonner";
import { LoginHero } from "@/components/login/LoginHero";
import { BrandLoadingGate } from "@/components/brand/BrandLoadingGate";
import { LoginExitTransition, type LoginIconOrigin } from "@/components/login/LoginExitTransition";

const isDev = process.env.NODE_ENV !== "production";

function showLoginError(message: string) {
  toast.error(message, {
    id: "login-error",
    position: "top-right",
    duration: 8000,
    closeButton: true,
    className: "brand-login-toast",
    richColors: false,
    icon: <CircleAlert className="h-5 w-5 text-[#ffb03f]" aria-hidden="true" />,
    style: {
      background: "#292528",
      color: "#f1e8d9",
      border: "1px solid rgba(255, 176, 63, .26)",
      boxShadow: "0 18px 44px rgba(0, 0, 0, .36)",
      fontFamily: "var(--font-dm-sans), Arial, sans-serif",
    },
  });
}

type EmailCheckData = { exists?: boolean; error?: string };
type LoginMode = "login" | "reset" | "sent";
type ModePhase = "idle" | "exit" | "enter";

async function checkEmailRegistration(email: string) {
  const response = await fetch('/api/users/check-email', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  });
  const contentType = response.headers.get('content-type') ?? '';
  let data: EmailCheckData | null = null;

  if (contentType.includes('json')) {
    try {
      data = await response.json() as EmailCheckData;
    } catch {
      // Uma resposta inválida não deve interromper a autenticação do Firebase.
    }
  }

  if (isDev && !data) {
    console.warn('[Login] Verificação de e-mail sem JSON válido:', response.status, contentType);
  }

  if (response.status >= 500) {
    throw new Error("Não foi possível verificar seu acesso agora. Tente novamente em instantes.");
  }

  return { status: response.status, data };
}

function LoginFocusOutline() {
  return (
    <svg className="brand-login-focus-outline" aria-hidden="true" focusable="false">
      <rect className="brand-login-outline-enter" x="1" y="1" rx="11" ry="11" pathLength="100" />
      <rect className="brand-login-outline-exit" x="1" y="1" rx="11" ry="11" pathLength="100" />
    </svg>
  );
}

export default function LoginPage() {
  const { user, signInWithEmailPassword, isAuthorized, isAdmin, isMasterAdmin, loading: authLoading, sessionReady, sessionError } = useAuth();
  const [loading, setLoading] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [mode, setMode] = useState<LoginMode>("login");
  const [modePhase, setModePhase] = useState<ModePhase>("idle");
  const [loginAttempted, setLoginAttempted] = useState(false);
  const [exitPhase, setExitPhase] = useState<"idle" | "running" | "done">("idle");
  const [iconOrigin, setIconOrigin] = useState<LoginIconOrigin | null>(null);
  const [dots, setDots] = useState("");
  const formLogo = useRef<HTMLImageElement>(null);
  const nextMode = useRef<LoginMode | null>(null);
  const emailInput = useRef<HTMLInputElement>(null);
  const modeTitle = useRef<HTMLHeadingElement>(null);
  const navigationStarted = useRef(false);
  const navigationFallback = useRef<ReturnType<typeof setTimeout> | null>(null);
  const router = useRouter();

  useEffect(() => {
    return () => {
      if (navigationFallback.current) clearTimeout(navigationFallback.current);
    };
  }, []);

  useEffect(() => {
    if (!loading) { setDots(""); return; }
    const frames = ["", ".", "..", "..."];
    let i = 0;
    const interval = setInterval(() => {
      setDots(frames[i % frames.length]);
      i++;
    }, 400);
    return () => clearInterval(interval);
  }, [loading]);

  useEffect(() => {
    if (exitPhase !== "running") return;
    const fallback = window.setTimeout(() => setExitPhase("done"), 1200);
    return () => window.clearTimeout(fallback);
  }, [exitPhase]);

  useEffect(() => {
    if (!sessionError || authLoading) return;
    setLoginAttempted(false);
    setExitPhase("idle");
    setIconOrigin(null);
    navigationStarted.current = false;
    showLoginError(sessionError);
  }, [sessionError, authLoading]);

  const changeMode = (next: LoginMode) => {
    if (modePhase !== "idle" || next === mode) return;
    toast.dismiss("login-error");
    nextMode.current = next;
    setModePhase("exit");
  };

  const handleModeAnimationEnd = (event: React.AnimationEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget) return;
    if (modePhase === "exit" && nextMode.current) {
      setMode(nextMode.current);
      nextMode.current = null;
      setModePhase("enter");
    } else if (modePhase === "enter") {
      setModePhase("idle");
      if (mode === "sent") modeTitle.current?.focus({ preventScroll: true });
      else emailInput.current?.focus({ preventScroll: true });
    }
  };

  const beginLoginExit = () => {
    const rect = formLogo.current?.getBoundingClientRect();
    if (!rect) {
      setExitPhase("done");
      return;
    }
    // No SVG horizontal, o símbolo ocupa apenas a primeira faixa da imagem.
    const iconWidth = rect.width * (327.7 / 2302);
    const iconHeight = iconWidth * (1076 / 837);
    const iconLeft = rect.left;
    const iconTop = rect.top + rect.height * (27.7 / 453);
    const rem = Number.parseFloat(window.getComputedStyle(document.documentElement).fontSize) || 16;
    const loaderWidth = Math.min(7.5 * rem, Math.max(5.5 * rem, window.innerWidth * .1));
    setIconOrigin({
      left: iconLeft,
      top: iconTop,
      width: iconWidth,
      height: iconHeight,
      dx: window.innerWidth / 2 - (iconLeft + iconWidth / 2),
      dy: window.innerHeight / 2 - (iconTop + iconHeight / 2),
      scale: loaderWidth / iconWidth,
    });
    setExitPhase("running");
  };

  const handleEmailPasswordLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setLoginAttempted(true);
    toast.dismiss("login-error");
    let signedIn = false;

    try {
      const check = await checkEmailRegistration(email);
      if (isDev) {
        console.log('[Login] Resposta da verificação:', check.status, check.data);
      }

      if (check.status === 429) {
        showLoginError(check.data?.error ?? 'Muitas tentativas. Aguarde um momento e tente novamente.');
        return;
      }

      if (check.status === 404 && check.data?.exists === false) {
        showLoginError('Este email não está cadastrado no sistema. Entre em contato com a Datamat para solicitar acesso.');
        setLoading(false);
        return;
      }

      await signInWithEmailPassword(email, password);
      signedIn = true;
      beginLoginExit();
    } catch (error: unknown) {
      console.error('[Login] Erro no login:', error);
      const errorMessage = error instanceof Error ? error.message : "Falha no login com email/senha.";
      showLoginError(errorMessage);
    } finally {
      setLoading(false);
      if (!signedIn) setLoginAttempted(false);
    }
  };

  const handlePasswordReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    toast.dismiss("login-error");

    try {
      const check = await checkEmailRegistration(email);
      if (check.status === 429) {
        showLoginError(check.data?.error ?? 'Muitas tentativas. Aguarde um momento e tente novamente.');
        return;
      }
      if (check.status === 404 && check.data?.exists === false) {
        showLoginError('Este email não está cadastrado no sistema. Entre em contato com a Datamat para solicitar acesso.');
        return;
      }

      await sendPasswordResetEmail(auth, email);
      changeMode("sent");
    } catch (resetError: unknown) {
      console.error('[Login] Erro ao enviar redefinição de senha:', resetError);
      const code = (resetError as { code?: string })?.code;
      showLoginError(code === 'auth/invalid-email'
        ? 'E-mail inválido. Confira o endereço e tente novamente.'
        : 'Não foi possível enviar o link. Tente novamente.');
    } finally {
      setLoading(false);
    }
  };

  const isTransitioning = (!loginAttempted && (authLoading || Boolean(user))) || exitPhase === "done";
  const transitionTitle = authLoading
    ? "Verificando sua sessão"
    : isAuthorized ? "Abrindo o Portal" : "Verificando seu acesso";

  const handleLoadingFilled = () => {
    if (authLoading || !user || !sessionReady || navigationStarted.current) return;
    navigationStarted.current = true;

    if (!isAuthorized) {
      router.push('/unauthorized');
      return;
    }

    const redirectPath = (isAdmin || isMasterAdmin) ? '/admin' : '/dashboard';
    router.push(redirectPath);
    navigationFallback.current = setTimeout(() => {
      window.location.href = redirectPath;
    }, 2000);
  };

  return (
    <>
    <BrandLoadingGate pending={isTransitioning} label={transitionTitle} onFilled={handleLoadingFilled}>
    <div className={`brand-login${exitPhase === "running" ? " is-leaving" : ""}`}>
      <span className="brand-login-cursor" aria-hidden="true" />
      <main className="brand-login-shell">
        <LoginHero />

        <section className="brand-login-panel" aria-labelledby="login-form-title">
          <div className="brand-login-form">
            <Image
              ref={formLogo}
              src="/brand/datamat-horizontal.svg"
              alt="DATAMAT"
              width={300}
              height={59}
              priority
              className="brand-login-form-logo"
            />
              <div
                className={`brand-login-mode${modePhase === "exit" ? " is-exiting" : modePhase === "enter" ? " is-entering" : ""}`}
                onAnimationEnd={handleModeAnimationEnd}
              >
                <h1 ref={modeTitle} tabIndex={-1} id="login-form-title" className="brand-login-form-title">
                  {mode === "login" ? "Entrar no Portal" : mode === "reset" ? "Redefinir senha" : "Verifique seu e-mail"}
                </h1>
                <p className="brand-login-form-description">
                  {mode === "login"
                    ? "Acesse o portal de dados da sua empresa."
                    : mode === "reset"
                      ? "Informe seu e-mail para receber um link de redefinição."
                      : <>Enviamos um link de redefinição para <strong>{email}</strong>.</>}
                </p>

                {mode === "sent" ? (
                  <div className="brand-login-fields space-y-5">
                    <p className="brand-login-reset-note" role="status">Confira também a pasta de spam.</p>
                    <Button type="button" onClick={() => changeMode("login")} className="brand-login-submit h-12 w-full text-sm font-bold">
                      Voltar ao login
                    </Button>
                    <div className="text-center">
                      <button type="button" onClick={() => changeMode("reset")} className="brand-login-forgot text-sm underline-offset-4 transition-colors hover:underline">
                        Não recebeu? Enviar novamente
                      </button>
                    </div>
                  </div>
                ) : (
                <form onSubmit={mode === "login" ? handleEmailPasswordLogin : handlePasswordReset} className="brand-login-fields space-y-5">
                  <div className="space-y-2">
                    <Label htmlFor="email" className="brand-login-label">E-mail</Label>
                    <div className="brand-login-field relative">
                      <Mail className="brand-login-field-icon absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2" aria-hidden="true" />
                      <Input
                        ref={emailInput}
                        id="email"
                        type="email"
                        autoComplete="email"
                        placeholder="seu@email.com"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        required
                        disabled={loading}
                        className="brand-login-input h-12 pl-10 focus-visible:ring-0 focus-visible:shadow-none focus-visible:outline-none"
                      />
                      <LoginFocusOutline />
                    </div>
                  </div>

                  {mode === "login" && <div className="space-y-2">
                    <Label htmlFor="password" className="brand-login-label">Senha</Label>
                    <div className="brand-login-field relative">
                      <Lock className="brand-login-field-icon absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2" aria-hidden="true" />
                      <Input
                        id="password"
                        type={showPassword ? "text" : "password"}
                        autoComplete="current-password"
                        placeholder="Sua senha"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        required
                        disabled={loading}
                        className="brand-login-input h-12 pr-11 pl-10 focus-visible:ring-0 focus-visible:shadow-none focus-visible:outline-none"
                      />
                      <LoginFocusOutline />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        className="brand-login-show-password absolute inset-y-0 right-0 flex items-center px-3.5 transition-colors"
                        aria-label={showPassword ? "Ocultar senha" : "Mostrar senha"}
                      >
                        {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                  </div>}

                  <Button
                    type="submit"
                    className="brand-login-submit h-12 w-full text-sm font-bold"
                    disabled={loading || !email || (mode === "login" && !password)}
                  >
                    {loading ? <>{mode === "login" ? "Entrando" : "Enviando"}{dots}</> : mode === "login" ? "Entrar" : "Enviar link"}
                  </Button>
                  <div className="text-center">
                    <button type="button" disabled={loading} onClick={() => changeMode(mode === "login" ? "reset" : "login")} className="brand-login-forgot text-sm underline-offset-4 transition-colors hover:underline">
                      {mode === "login" ? "Esqueceu a senha?" : "Voltar ao login"}
                    </button>
                  </div>
                </form>
                )}
              </div>
          </div>
        </section>
      </main>
    </div>
    </BrandLoadingGate>
    {exitPhase === "running" && iconOrigin && (
      <LoginExitTransition origin={iconOrigin} onComplete={() => setExitPhase("done")} />
    )}
    </>
  );
}
