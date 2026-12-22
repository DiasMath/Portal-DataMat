'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/contexts/AuthContext';
import { BrandLoadingGate } from '@/components/brand/BrandLoadingGate';
import { canAccessPortalModule, type PortalModule } from '@/lib/portal-access';

interface ProtectedRouteProps {
  children: ReactNode;
  requireAuth?: boolean;
  requireAdmin?: boolean;
  requireMasterAdmin?: boolean;
  requireModule?: PortalModule;
}

// 8 horas exatas em milissegundos
const EIGHT_HOURS_MS = 8 * 60 * 60 * 1000;

export const ProtectedRoute = ({
  children,
  requireAuth = true,
  requireAdmin = false,
  requireMasterAdmin = false,
  requireModule,
}: ProtectedRouteProps) => {
  const { user, userData, loading, isAdmin, isMasterAdmin, isAuthorized, signOut } = useAuth();
  const router = useRouter();
  const navigationStarted = useRef(false);

  // ==========================================
  // LÓGICA DE EXPIRAÇÃO ABSOLUTA DE 8 HORAS
  // ==========================================
  useEffect(() => {
    // Se a rota não exige auth, ou o usuário não está logado, ignoramos
    if (!requireAuth || !user || !user.metadata.lastSignInTime) return;

    // Converte a string de data do último login para milissegundos
    const lastSignInTime = new Date(user.metadata.lastSignInTime).getTime();
    const now = Date.now();
    const timeElapsed = now - lastSignInTime;
    const timeLeft = EIGHT_HOURS_MS - timeElapsed;

    const forceLogout = async () => {
      await signOut();
      router.push('/login');
    };

    if (timeLeft <= 0) {
      // Já se passaram 8 horas desde o login: derruba na mesma hora
      forceLogout();
    } else {
      // Ainda não deu 8 horas: programa a queda EXATAMENTE para quando o tempo acabar
      const timer = setTimeout(forceLogout, timeLeft);
      
      // Limpa o cronômetro da memória se o usuário mudar de página
      return () => clearTimeout(timer);
    }
  }, [user, requireAuth, signOut, router]);

  const redirectPath = !requireAuth || loading ? null
    : !user ? '/login'
      : !isAuthorized ? '/unauthorized'
        : requireMasterAdmin && !isMasterAdmin ? '/unauthorized'
          : requireAdmin && !isAdmin ? '/unauthorized'
            : requireModule && !canAccessPortalModule(userData, requireModule) ? '/unauthorized'
            : null;

  useEffect(() => {
    navigationStarted.current = false;
  }, [redirectPath]);

  const handleLoadingFilled = () => {
    if (!redirectPath || navigationStarted.current) return;
    navigationStarted.current = true;
    router.push(redirectPath);
  };

  return (
    <BrandLoadingGate pending={loading || Boolean(redirectPath)} label="Verificando seu acesso" onFilled={handleLoadingFilled} shortCycle>
      {children}
    </BrandLoadingGate>
  );
};
