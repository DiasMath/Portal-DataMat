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
  const { user, signInWithEmailPassword, isAuthorized, isAdmin, isMasterAdmin, loading: authLoading } = useAuth();
  const [loading, setLoading] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [mode, setMode] = useState<"login" | "reset" | "sent">("login");
  const [dots, setDots] = useState("");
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

  const handleEmailPasswordLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    toast.dismiss("login-error");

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
    } catch (error: unknown) {
      console.error('[Login] Erro no login:', error);
      const errorMessage = error instanceof Error ? error.message : "Falha no login com email/senha.";
      showLoginError(errorMessage);
    } finally {
      setLoading(false);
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
      setMode("sent");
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

  const changeMode = (nextMode: "login" | "reset") => {
    toast.dismiss("login-error");
    setMode(nextMode);
  };

  const isTransitioning = authLoading || Boolean(user);
  const transitionTitle = authLoading
    ? "Verificando sua sessão"
    : isAuthorized ? "Abrindo o Portal" : "Verificando seu acesso";

  const handleLoadingFilled = () => {
    if (authLoading || !user || navigationStarted.current) return;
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
    <BrandLoadingGate pending={isTransitioning} label={transitionTitle} onFilled={handleLoadingFilled}>
    <div className="brand-login">
      <span className="brand-login-cursor" aria-hidden="true" />
      <main className="brand-login-shell">
        <LoginHero />

        <section className="brand-login-panel" aria-labelledby="login-form-title">
          <div className="brand-login-form">
            <Image
              src="/brand/datamat-horizontal.svg"
              alt="DATAMAT"
              width={300}
              height={59}
              priority
              className="brand-login-form-logo"
            />
              <>
                <h1 id="login-form-title" className="brand-login-form-title">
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
              </>
          </div>
        </section>
      </main>
    </div>
    </BrandLoadingGate>
  );
}
