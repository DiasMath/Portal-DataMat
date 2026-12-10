import { NextRequest } from 'next/server';
import { createHash } from 'crypto';
import { effectiveAccessProfile } from '@/lib/access-transition';

// A verificação de revogação do cookie é custosa. O perfil e as permissões
// não entram neste cache: cada requisição protegida lê a versão atual no Firestore.
const SESSION_CACHE_TTL_MS = 60 * 1000;
const sessionCache = new Map<string, { uid: string; email: string; expiresAt: number }>();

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
      const decodedToken = await adminAuth.verifySessionCookie(session, true);
      verified = {
        uid: decodedToken.uid,
        email: decodedToken.email || '',
        expiresAt: Date.now() + SESSION_CACHE_TTL_MS,
      };
      sessionCache.set(cacheKey, verified);
    }
    const userDoc = await adminDb.collection('users').doc(verified.uid).get();
    
    if (!userDoc.exists) {
      return null;
    }
    
    const storedProfile = userDoc.data();
    const userData = storedProfile ? effectiveAccessProfile(storedProfile) : undefined;
    
    const user: SessionUser = {
      uid: verified.uid,
      email: verified.email,
      role: userData?.role || 'user',
      authorized: userData?.authorized || false,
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
