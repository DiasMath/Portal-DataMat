import { NextRequest } from 'next/server';
import { createHash } from 'crypto';
import { effectiveAccessProfile } from '@/lib/access-transition';

// A verificação de revogação do cookie é custosa. O perfil e as permissões
// não entram neste cache: cada requisição protegida lê a versão atual no Firestore.
const SESSION_CACHE_TTL_MS = 60 * 1000;
type VerifiedSession = { uid: string; email: string; expiresAt: number };
const sessionCache = new Map<string, VerifiedSession>();
const pendingSessionChecks = new Map<string, Promise<VerifiedSession>>();
// Only requests already in flight share a profile read. No profile is cached
// after the Firestore request settles, so permission changes remain immediate.
const pendingProfileReads = new Map<string, Promise<Record<string, unknown> | null>>();

interface SessionUser {
  uid: string;
  email: string;
  role: string;
  authorized: boolean;
  userData: Record<string, unknown> | undefined;
}

function hashSessionCookie(session: string): string {
  return createHash('sha256').update(session).digest('hex');
}

setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of sessionCache) {
    if (entry.expiresAt < now) sessionCache.delete(key);
  }
}, 5 * 60 * 1000);

/**
 * Valida a sessão de um usuário e retorna seus dados
 */
export async function validateSession(request: NextRequest) {
  const session = request.cookies.get('session')?.value;

  if (!session) {
    return null;
  }

  const cacheKey = hashSessionCookie(session);
  try {
    const { adminAuth, adminDb } = await import('@/lib/firebase-admin');

    if (!adminAuth || !adminDb) {
      return null;
    }

    let verified = sessionCache.get(cacheKey);
    if (!verified || verified.expiresAt <= Date.now()) {
      let pending = pendingSessionChecks.get(cacheKey);
      if (!pending) {
        pending = adminAuth.verifySessionCookie(session, true).then((decodedToken) => {
          const result = { uid: decodedToken.uid, email: decodedToken.email || '', expiresAt: Date.now() + SESSION_CACHE_TTL_MS };
          sessionCache.set(cacheKey, result);
          return result;
        }).finally(() => { pendingSessionChecks.delete(cacheKey); });
        pendingSessionChecks.set(cacheKey, pending);
      }
      verified = await pending;
    }
    let profileRead = pendingProfileReads.get(verified.uid);
    if (!profileRead) {
      profileRead = adminDb.collection('users').doc(verified.uid).get()
        .then((doc) => doc.exists ? (doc.data() as Record<string, unknown> | undefined) ?? null : null)
        .finally(() => { pendingProfileReads.delete(verified.uid); });
      pendingProfileReads.set(verified.uid, profileRead);
    }
    const storedProfile = await profileRead;
    if (!storedProfile) {
      return null;
    }
    const userData = effectiveAccessProfile(storedProfile);

    const user: SessionUser = {
      uid: verified.uid,
      email: verified.email,
      role: typeof userData.role === 'string' ? userData.role : 'user',
      authorized: userData.authorized === true,
      userData: userData
    };

    return user;
  } catch (error) {
    console.error('Erro ao validar sessão:', error);
    return null;
  }
}

/**
 * Valida se o usuário é um master admin
 */
export async function validateMasterAdmin(request: NextRequest) {
  const user = await validateSession(request);

  if (!user || !user.authorized || user.role !== 'master_admin') {
    return null;
  }

  return user;
}

/**
 * Valida se o usuário é admin ou master admin
 */
export async function validateAdmin(request: NextRequest) {
  const user = await validateSession(request);

  if (!user || !user.authorized || (user.role !== 'admin' && user.role !== 'master_admin')) {
    return null;
  }

  return user;
}

/**
 * Valida se o usuário está autorizado
 */
export async function validateAuthorized(request: NextRequest) {
  const user = await validateSession(request);

  if (!user || !user.authorized) {
    return null;
  }

  return user;
}
