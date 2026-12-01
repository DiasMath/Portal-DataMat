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

const isDev = process.env.NODE_ENV !== "production";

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

  if (authLoading) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <div className="animate-spin rounded-full h-16 w-16 border-b-2 border-yellow-text"></div>
      </div>
    );
  }

  if (user && isAuthorized) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <div className="animate-spin rounded-full h-16 w-16 border-b-2 border-yellow-text"></div>
      </div>
    );
  }

  return (
    <div className="brand-login">
      <div className="grid w-full max-w-6xl overflow-hidden rounded-[28px] border border-white/10 bg-[#242326] shadow-[0_32px_100px_rgba(0,0,0,0.35)] md:min-h-[680px] md:grid-cols-[1.05fr_0.95fr]">
        <section className="brand-login-story flex min-h-[330px] flex-col justify-between gap-12 p-7 sm:p-10 md:p-12">
          <Image
            src="/brand/datamat-horizontal.svg"
            alt="DATAMAT"
            width={225}
            height={45}
            priority
            className="relative z-10 h-auto w-[190px] sm:w-[225px]"
          />
          <Image
            src="/brand/datamat-symbol.svg"
            alt=""
            width={170}
            height={170}
            aria-hidden="true"
            className="pointer-events-none absolute right-2 bottom-6 z-0 w-36 opacity-20 sm:w-44"
          />
          <div className="relative z-10 max-w-lg">
            <p className="mb-4 flex items-center gap-2 text-xs font-bold tracking-[0.2em] text-primary uppercase">
              <span className="h-0.5 w-5 bg-primary" />
              Área do cliente
            </p>
            <h1 className="text-4xl leading-[1.06] font-semibold tracking-[-0.055em] text-foreground sm:text-5xl lg:text-6xl">
              Clareza para <span className="text-primary">decidir.</span>
            </h1>
            <p className="mt-5 max-w-md text-sm leading-7 text-muted-foreground sm:text-base">
              Seus relatórios, recursos e ferramentas de gestão em um só lugar.
            </p>
          </div>
          <p className="relative z-10 text-xs tracking-[0.14em] text-muted-foreground uppercase">
            DATAMAT · Inteligência para negócios
          </p>
        </section>

        <section className="flex flex-col justify-center px-7 py-12 sm:px-12 md:px-14">
          <div className="mx-auto w-full max-w-sm">
            <p className="mb-2 text-xs font-bold tracking-[0.18em] text-primary uppercase">
              Acesso seguro
            </p>
            <h2 className="text-3xl font-semibold tracking-tight text-foreground">Entrar no Portal</h2>
            <p className="mt-2 text-sm text-muted-foreground">
              Use seu e-mail e sua senha para continuar.
            </p>

            <form onSubmit={handleEmailPasswordLogin} className="mt-9 space-y-5">
              <div className="space-y-2">
                <Label htmlFor="email" className="text-sm font-medium text-foreground">E-mail</Label>
                <div className="relative">
                  <Mail className="absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                  <Input
                    id="email"
                    type="email"
                    autoComplete="email"
                    placeholder="seu@email.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                    disabled={loading}
                    className="h-12 border-white/15 bg-[#15161b] pl-10 text-foreground placeholder:text-muted-foreground/60 focus-visible:border-primary focus-visible:ring-primary/30"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="password" className="text-sm font-medium text-foreground">Senha</Label>
                <div className="relative">
                  <Lock className="absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                  <Input
                    id="password"
                    type={showPassword ? "text" : "password"}
                    autoComplete="current-password"
                    placeholder="Sua senha"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    disabled={loading}
                    className="h-12 border-white/15 bg-[#15161b] pr-11 pl-10 text-foreground placeholder:text-muted-foreground/60 focus-visible:border-primary focus-visible:ring-primary/30"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    className="absolute inset-y-0 right-0 flex items-center px-3.5 text-muted-foreground transition-colors hover:text-foreground"
                    aria-label={showPassword ? "Ocultar senha" : "Mostrar senha"}
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <Button
                type="submit"
                className="h-12 w-full bg-primary text-sm font-bold text-primary-foreground hover:bg-[#ffc36d]"
                disabled={loading || !email || !password}
              >
                {loading ? <>Entrando{dots}</> : "Entrar"}
              </Button>
              <div className="text-center">
                <Link href="/forgot-password" className="text-sm text-muted-foreground underline-offset-4 transition-colors hover:text-primary hover:underline">
                  Esqueceu a senha?
                </Link>
              </div>
            </form>
            {error && (
              <div role="alert" className="mt-6 rounded-lg border border-red-400/25 bg-red-400/10 px-4 py-3 text-sm text-red-300">
                {error}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
