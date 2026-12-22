"use client";

import {
  createContext,
  useContext,
  useEffect,
  useState,
  useRef,
  useCallback,
  useMemo,
  ReactNode,
} from "react";
import {
  onAuthStateChanged,
  signOut as firebaseSignOut,
  signInWithEmailAndPassword,
  User,
} from "firebase/auth";
import { doc, getDoc, onSnapshot, updateDoc, serverTimestamp } from "firebase/firestore";
import { auth, db } from "../lib/firebase";
import { AccessChangeNotice } from "@/components/auth/AccessChangeNotice";
import { accessSignature, effectiveAccessProfile, pendingAccess } from "@/lib/access-transition";

const isDev = process.env.NODE_ENV !== "production";

export interface UserPermissions {
  adminCompanyAccess?: "all" | "assigned";
  canViewDashboardList: boolean;
  canViewResourceList: boolean;
  canEdit: boolean;
  canAccessCrm?: boolean;
  allowedDashboards: {
    [companyId: string]: "all" | string[];
  };
  allowedResources: {
    [companyId: string]: "all" | string[];
  };
}

interface UserData {
  uid: string;
  email: string;
  displayName?: string;
  role: "user" | "admin" | "master_admin";
  authorized: boolean;
  photoURL?: string;
  provider?: string;
  createdAt?: { seconds: number };
  updatedAt?: { seconds: number };
  lastLogin?: { seconds: number };
  companyId?: string;
  defaultDashboardId?: string;
  permissions?: UserPermissions;
}

interface AuthContextType {
  user: User | null;
  userData: UserData | null;
  setUserData: React.Dispatch<React.SetStateAction<UserData | null>>;
  loading: boolean;
  sessionReady: boolean;
  sessionError: string | null;
  signInWithEmailPassword: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  isAdmin: boolean;
  isMasterAdmin: boolean;
  isAuthorized: boolean;
  companyId?: string;
}

const AuthContext = createContext<AuthContextType>({} as AuthContextType);

export const useAuth = () => useContext(AuthContext);

interface AuthProviderProps {
  children: ReactNode;
}

export const AuthProvider = ({ children }: AuthProviderProps) => {
  const [user, setUser] = useState<User | null>(null);
  const [userData, setUserData] = useState<UserData | null>(null);
  const [loading, setLoading] = useState(true);
  const [sessionReady, setSessionReady] = useState(false);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [accessChange, setAccessChange] = useState<{ kind: "updated" | "revoked"; effectiveAt: number } | null>(null);
  
  // useRef para não causar re-renderizações (loops) invisíveis
  const sessionCookieCreated = useRef(false);
  const returningToLogin = useRef(false);

  const fetchUserData = async (user: User): Promise<UserData | null> => {
    try {
      const userDoc = await getDoc(doc(db, "users", user.uid));
      if (userDoc.exists()) {
        const data = userDoc.data() as UserData;
        const effective = effectiveAccessProfile(data);
        setUserData(effective);
        const pending = pendingAccess(data);
        if (pending) {
          setAccessChange({ kind: data.authorized ? "updated" : "revoked", effectiveAt: pending.effectiveAt });
        }

        // O registro de acesso não precisa bloquear a criação da sessão.
        if (effective.authorized) {
          void updateDoc(doc(db, "users", user.uid), {
            lastLogin: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }).catch((error) => {
            console.warn("[AuthContext] Falha ao registrar último login:", error);
          });
        }
        return data;
      } else {
        // Usuário não existe no Firestore - não autorizado
        setUserData(null);
        return null;
      }
    } catch (error) {
      console.error("Erro ao buscar dados do usuário:", error);
      setUserData(null);
      return null;
    }
  };

  useEffect(() => {
    if (!auth) return;

    let active = true;
    let unsubscribeProfile: (() => void) | undefined;
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      unsubscribeProfile?.();
      unsubscribeProfile = undefined;
      // Ativar o loading IMEDIATAMENTE antes de processar qualquer coisa 
      // para evitar o "piscar" da tela de não autorizado
      setLoading(true);

      if (isDev) {
        console.log("[AuthContext] Auth state changed:", {
          user: !!user,
          sessionCookieCreated: sessionCookieCreated.current,
        });
      }

      setUser(user);
      
      if (user) {
        setAccessChange(null);
        setSessionReady(false);
        setSessionError(null);
        // Espera puxar as regras do Firestore (role, authorized, etc)
        const initialProfile = await fetchUserData(user);
        if (!active || auth.currentUser?.uid !== user.uid) return;

        // Criar session cookie no servidor APENAS UMA VEZ
        if (!sessionCookieCreated.current) {
          try {
            if (isDev) {
              console.log("[AuthContext] Criando session cookie...");
            }
            const idToken = await user.getIdToken();
            const response = await fetch("/api/auth/session", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ idToken }),
            });

            if (!response.ok) {
              throw new Error(`Falha ao criar session cookie (HTTP ${response.status})`);
            }
            if (isDev) console.log("[AuthContext] Session cookie criado com sucesso");
            sessionCookieCreated.current = true;
          } catch (error) {
            console.error("[AuthContext] Erro ao criar session cookie:", error);
            setSessionError("Não foi possível iniciar sua sessão. Tente entrar novamente.");
            setSessionReady(false);
            try {
              await firebaseSignOut(auth);
            } catch (signOutError) {
              console.error("[AuthContext] Erro ao encerrar login incompleto:", signOutError);
            }
            setUser(null);
            setUserData(null);
            setLoading(false);
            return;
          }
        }
        setSessionReady(true);
        const baseline = accessSignature(initialProfile && effectiveAccessProfile(initialProfile));
        unsubscribeProfile = onSnapshot(
          doc(db, "users", user.uid),
          { includeMetadataChanges: true },
          (snapshot) => {
            // O primeiro evento pode vir do cache local. Só uma leitura confirmada
            // pelo servidor pode encerrar a sessão por mudança de permissões.
            if (snapshot.metadata.fromCache) return;
            const currentProfile = snapshot.exists() ? snapshot.data() as UserData : null;
            const pending = pendingAccess(currentProfile);
            if (currentProfile && pending) {
              setAccessChange({
                kind: currentProfile.authorized ? "updated" : "revoked",
                effectiveAt: pending.effectiveAt,
              });
              setUserData(effectiveAccessProfile(currentProfile));
              return;
            }
            if (accessSignature(currentProfile) !== baseline) {
              setAccessChange({
                kind: currentProfile?.authorized === false || !currentProfile ? "revoked" : "updated",
                effectiveAt: Date.now(),
              });
              setSessionReady(false);
              unsubscribeProfile?.();
              unsubscribeProfile = undefined;
              return;
            }
            setAccessChange(null);
            setUserData(currentProfile);
          },
          (error) => console.error("[AuthContext] Falha ao acompanhar permissões:", error)
        );
      } else {
        if (!returningToLogin.current) setAccessChange(null);
        setSessionReady(false);
        setUserData(null);

        // Remover session cookie no logout
        if (sessionCookieCreated.current) {
          try {
            if (isDev) {
              console.log("[AuthContext] Removendo session cookie...");
            }
            await fetch("/api/auth/session", { method: "DELETE" });
            if (isDev) {
              console.log("[AuthContext] Session cookie removido");
            }
            sessionCookieCreated.current = false;
          } catch (error) {
            console.error(
              "[AuthContext] Erro ao remover session cookie:",
              error
            );
          }
        }
      }
      
      // Só desativa o loading DEPOIS que tudo (Firebase e Cookie) já resolveu
      setLoading(false);
    });

    // Array de dependências vazio para o hook rodar apenas na montagem
    return () => {
      active = false;
      unsubscribeProfile?.();
      unsubscribe();
    };
  }, []); 

  const signInWithEmailPassword = useCallback(async (email: string, password: string) => {
    setSessionError(null);
    try {
      await signInWithEmailAndPassword(auth, email, password);
    } catch (error: unknown) {
      console.error("Erro no login com email/senha:", error);

      let errorMessage = "Erro no login com email/senha.";

      if (error && typeof error === "object" && "code" in error) {
        const firebaseError = error as { code: string; message?: string };
        switch (firebaseError.code) {
          case "auth/invalid-credential":
            errorMessage =
              "Email ou senha incorretos. Verifique suas credenciais.";
            break;
          case "auth/user-not-found":
          case "auth/wrong-password":
            errorMessage = "Email ou senha incorretos. Verifique suas credenciais.";
            break;
          case "auth/invalid-email":
            errorMessage = "Email inválido. Verifique o formato do email.";
            break;
          case "auth/user-disabled":
            errorMessage =
              "Esta conta foi desabilitada. Entre em contato com o administrador.";
            break;
          case "auth/too-many-requests":
            errorMessage =
              "Muitas tentativas de login. Tente novamente mais tarde.";
            break;
          default:
            errorMessage =
              firebaseError.message || "Erro desconhecido no login.";
        }
      }

      const customError = new Error(errorMessage);
      throw customError;
    }
  }, []);

  const signOut = useCallback(async () => {
    try {
      setSessionError(null);
      setSessionReady(false);
      try {
        const [{ cancelBrowserLive }, { clearLiveCache }, { clearCatalogCache }] = await Promise.all([
          import('@/lib/sql/browser-live'), import('@/lib/sql/live-page-cache'), import('@/lib/catalog-client-cache'),
        ]);
        cancelBrowserLive();
        clearCatalogCache();
        await clearLiveCache();
      } catch (cacheError) {
        console.warn('Não foi possível limpar o cache local da API:', cacheError);
      }
      sessionStorage.clear();
      await firebaseSignOut(auth);
      setUser(null);
      setUserData(null);
    } catch (error) {
      console.error("Erro no logout:", error);
      throw error;
    }
  }, []);

  const returnToLogin = useCallback(async () => {
    if (returningToLogin.current) return;
    returningToLogin.current = true;
    try {
      await signOut();
    } catch (error) {
      console.error("[AuthContext] Falha ao encerrar sessão alterada:", error);
    }
    try {
      await fetch("/api/auth/session", { method: "DELETE" });
    } catch (error) {
      console.error("[AuthContext] Falha ao remover cookie da sessão alterada:", error);
    }
    window.location.replace("/login");
  }, [signOut]);

  const isAdmin =
    userData?.role === "admin" || userData?.role === "master_admin";
  const isMasterAdmin = userData?.role === "master_admin";
  const isAuthorized = userData?.authorized === true;

  const value = useMemo<AuthContextType>(() => ({
    user,
    userData,
    setUserData,
    loading,
    sessionReady,
    sessionError,
    signInWithEmailPassword,
    signOut,
    isAdmin,
    isMasterAdmin,
    isAuthorized,
    companyId: userData?.companyId,
  }), [user, userData, loading, sessionReady, sessionError, signInWithEmailPassword, signOut, isAdmin, isMasterAdmin, isAuthorized]);

  return (
    <AuthContext.Provider value={value}>
      {children}
      {accessChange && <AccessChangeNotice {...accessChange} onReturnToLogin={returnToLogin} />}
    </AuthContext.Provider>
  );
};
