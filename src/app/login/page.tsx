"use client";

import Image from "next/image";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/contexts/AuthContext";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import Link from "next/link";
import { Eye, EyeOff, Mail, Lock } from "lucide-react";
import { LoginHero } from "@/components/login/LoginHero";

const isDev = process.env.NODE_ENV !== "production";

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
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [dots, setDots] = useState("");
  const router = useRouter();

  useEffect(() => {
    if (authLoading) return;

    if (user && isAuthorized) {
      const redirectPath = (isAdmin || isMasterAdmin) ? '/admin' : '/dashboard';
      const timeoutId = setTimeout(() => {
        window.location.href = redirectPath;
      }, 2000);
      router.push(redirectPath);
      return () => clearTimeout(timeoutId);
    } else if (user && !isAuthorized) {
      router.push('/unauthorized');
    }
  }, [user, isAuthorized, router, isAdmin, isMasterAdmin, authLoading]);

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
    setError("");

    try {
      const checkResponse = await fetch('/api/users/check-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email })
      });

      const checkData = await checkResponse.json();
      if (isDev) {
        console.log('[Login] Resposta da verificação:', checkResponse.status, checkData);
      }

      if (checkResponse.status === 404 && checkData.exists === false) {
        setError('Este email não está cadastrado no sistema. Entre em contato com a Datamat para solicitar acesso.');
        setLoading(false);
        return;
      }

      await signInWithEmailPassword(email, password);
    } catch (error: unknown) {
      console.error('[Login] Erro no login:', error);
      const errorMessage = error instanceof Error ? error.message : "Falha no login com email/senha.";
      setError(errorMessage);
    } finally {
      setLoading(false);
    }
  };

  const isTransitioning = authLoading || Boolean(user);
  const transitionTitle = authLoading
    ? "Verificando sua sessão"
    : isAuthorized ? "Abrindo o Portal" : "Verificando seu acesso";
  const transitionDescription = authLoading
    ? "Só um instante enquanto confirmamos seu acesso."
    : isAuthorized ? "Estamos preparando sua área de trabalho." : "Estamos conferindo suas permissões.";

  return (
    <div className="brand-login">
      <main className="brand-login-shell">
        <LoginHero />

        <section className="brand-login-panel" aria-labelledby={isTransitioning ? "login-transition-title" : "login-form-title"}>
          <div className="brand-login-form">
            <Image
              src="/brand/datamat-horizontal.svg"
              alt="DATAMAT"
              width={300}
              height={59}
              priority
              className="brand-login-form-logo"
            />
            {isTransitioning ? (
              <div className="brand-login-transition" role="status" aria-live="polite">
                <span className="brand-login-transition-spinner" aria-hidden="true" />
                <h1 id="login-transition-title" className="brand-login-form-title">{transitionTitle}</h1>
                <p className="brand-login-form-description">{transitionDescription}</p>
              </div>
            ) : (
              <>
                <h1 id="login-form-title" className="brand-login-form-title">Entrar no Portal</h1>
                <p className="brand-login-form-description">
                  Use seu e-mail e sua senha para continuar.
                </p>

                <form onSubmit={handleEmailPasswordLogin} className="brand-login-fields space-y-5">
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

                  <div className="space-y-2">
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
                  </div>

                  <Button
                    type="submit"
                    className="brand-login-submit h-12 w-full text-sm font-bold"
                    disabled={loading || !email || !password}
                  >
                    {loading ? <>Entrando{dots}</> : "Entrar"}
                  </Button>
                  <div className="text-center">
                    <Link href="/forgot-password" className="brand-login-forgot text-sm underline-offset-4 transition-colors hover:underline">
                      Esqueceu a senha?
                    </Link>
                  </div>
                </form>
                {error && (
                  <div id="login-error" role="alert" className="brand-login-error mt-6 rounded-lg border px-4 py-3 text-sm">
                    {error}
                  </div>
                )}
              </>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}
