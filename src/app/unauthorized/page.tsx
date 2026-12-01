'use client';

import { Button } from "@/components/ui/button";
import { useAuth } from "@/contexts/AuthContext";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { ShieldOff, LogOut, ArrowLeft, Mail } from "lucide-react";

export default function UnauthorizedPage() {
  const { userData, signOut, isAuthorized } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (userData && isAuthorized) {
      if (userData.role === 'user') {
        router.push('/dashboard');
      } else if (userData.role === 'admin' || userData.role === 'master_admin') {
        router.push('/admin');
      }
    }
  }, [userData, isAuthorized, router]);

  const handleSignOut = async () => {
    try {
      await signOut();
      router.push('/login');
    } catch (error) {
      console.error('Erro ao fazer logout:', error);
    }
  };

  const handleGoBack = () => {
    router.back();
  };

  return (
    <div className="min-h-screen brand-page flex flex-col items-center justify-center p-4">
      <div className="text-center space-y-6 max-w-lg">
        {/* Ícone principal com animação */}
        <div className="relative">
          <div className="w-40 h-40 mx-auto rounded-full bg-gradient-to-br from-primary/10 to-primary/5 border border-primary/20 flex items-center justify-center shadow-lg shadow-primary/10">
            <ShieldOff className="w-20 h-20 text-primary" />
          </div>
          <div className="absolute -top-2 -right-2 w-12 h-12 rounded-full bg-red-500/20 border border-red-500/30 flex items-center justify-center">
            <span className="text-red-400 text-lg font-bold">!</span>
          </div>
        </div>

        {/* Código de erro */}
        <div className="text-6xl font-sans font-bold text-primary/30">403</div>
        
        {/* Título e descrição */}
        <div className="space-y-3">
          <h1 className="text-3xl font-sans font-bold text-foreground">Acesso Restrito</h1>
          <p className="text-muted-foreground font-sans leading-relaxed">
            Você não tem permissão para acessar esta página. 
            Caso acredite que deveria ter acesso, entre em contato com o administrador.
          </p>
        </div>

        {/* Informações da conta */}
        {userData && (
          <div className="bg-card border border-primary/20 p-5 rounded-xl text-left space-y-3">
            <h3 className="font-sans font-semibold text-foreground flex items-center gap-2">
              <div className="w-2 h-2 rounded-full bg-primary" />
              Sua Conta
            </h3>
            <div className="space-y-2">
              <p className="text-sm text-muted-foreground font-sans">
                <strong className="text-foreground/80">Email:</strong> {userData.email}
              </p>
              {userData.displayName && (
                <p className="text-sm text-muted-foreground font-sans">
                  <strong className="text-foreground/80">Nome:</strong> {userData.displayName}
                </p>
              )}
              {userData.role && (
                <p className="text-sm text-muted-foreground font-sans">
                  <strong className="text-foreground/80">Papel:</strong>{' '}
                  <span className="capitalize">
                    {userData.role === 'master_admin' ? 'Master Admin' : 
                     userData.role === 'admin' ? 'Administrador' : 'Usuário'}
                  </span>
                </p>
              )}
            </div>
          </div>
        )}
        
        {/* Próximos passos */}
        <div className="bg-card border border-primary/20 p-5 rounded-xl text-left">
          <h3 className="font-sans font-semibold text-foreground mb-3 flex items-center gap-2">
            <div className="w-2 h-2 rounded-full bg-primary" />
            Como resolver
          </h3>
          <ul className="text-sm text-muted-foreground space-y-2 font-sans">
            <li className="flex items-start gap-2">
              <Mail className="w-4 h-4 text-primary mt-0.5 shrink-0" />
              <span>Entre em contato com o administrador do sistema</span>
            </li>
            <li className="flex items-start gap-2">
              <Mail className="w-4 h-4 text-primary mt-0.5 shrink-0" />
              <span>Solicite a liberação de acesso para esta área</span>
            </li>
            <li className="flex items-start gap-2">
              <Mail className="w-4 h-4 text-primary mt-0.5 shrink-0" />
              <span>Aguarde a confirmação por email</span>
            </li>
          </ul>
        </div>

        {/* Botões */}
        <div className="flex flex-col sm:flex-row gap-3 justify-center pt-2">
          <Button 
            onClick={handleGoBack}
            variant="outline"
            className="font-sans border-border text-foreground/80 hover:border-primary hover:text-primary"
          >
            <ArrowLeft className="w-4 h-4 mr-2" />
            Voltar
          </Button>
          <Button 
            onClick={handleSignOut}
            variant="outline"
            className="font-sans border-border text-foreground/80 hover:border-red-500 hover:text-red-400"
          >
            <LogOut className="w-4 h-4 mr-2" />
            Sair da Conta
          </Button>
        </div>

        {/* Footer com branding */}
        <div className="pt-6 text-sm text-gray-500 font-sans">
          <span className="text-foreground font-datamat">DATA</span><span className="text-primary font-datamat">MAT</span> Portal
        </div>
      </div>
    </div>
  );
}