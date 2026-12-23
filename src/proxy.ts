import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

// Rotas que não exigem estar logado
const PUBLIC_PATHS = [
  "/", // página inicial (faz o roteamento conforme auth no client)
  "/login",
  "/forgot-password",
  "/auth/action",
  "/unauthorized",
  "/api/auth/session", // criação/remoção de sessão
];

function isPublicPath(pathname: string): boolean {
  // A ponte local não possui sessão de usuário; este endpoint valida sua própria
  // credencial de agente e allowlist no Route Handler.
  if (pathname === "/api/pipelines/agent/snapshot") return true;
  if (pathname === "/api/pipelines/agent/reconciliation") return true;
  if (pathname === "/api/pipelines/agent/inventory") return true;
  if (pathname === "/api/pipelines/agent/schema") return true;
  if (pathname === "/api/pipelines/agent/commands") return true;
  if (/^\/api\/pipelines\/agent\/commands\/cmd-[a-f0-9]{40}\/(?:claim|events)$/.test(pathname)) return true;
  return PUBLIC_PATHS.some((path) => pathname === path || pathname.startsWith(`${path}/`));
}

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Ignora assets estáticos e arquivos públicos
  if (
    pathname.startsWith("/_next") ||
    pathname.startsWith("/favicon.ico") ||
    pathname.startsWith("/assets") ||
    pathname.startsWith("/public") ||
    pathname.match(/\.(png|svg|ico|jpg|jpeg)$/i)
  ) {
    return NextResponse.next();
  }

  // Rejeita requisições de escrita iniciadas por outra origem, inclusive na rota pública de sessão.
  if (pathname.startsWith("/api/") && !["GET", "HEAD", "OPTIONS"].includes(request.method)) {
    const origin = request.headers.get("origin");
    const fetchSite = request.headers.get("sec-fetch-site");
    const host = request.headers.get("host");
    const localOrigin = process.env.NODE_ENV !== "production" &&
      host !== null && /^(?:localhost|127\.0\.0\.1)(?::\d+)?$/.test(host) &&
      origin === `http://${host}`;
    if ((origin && origin !== request.nextUrl.origin && !localOrigin) || fetchSite === "cross-site") {
      return NextResponse.json({ error: "Origem não permitida" }, { status: 403 });
    }
  }

  // Permitir rotas públicas
  if (isPublicPath(pathname)) {
    return NextResponse.next();
  }

  // Verifica se existe cookie de sessão
  const session = request.cookies.get("session")?.value;

  if (!session) {
    // Para APIs, devolve 401
    if (pathname.startsWith("/api/")) {
      return NextResponse.json(
        { error: "Não autenticado. Session cookie é obrigatório." },
        { status: 401 },
      );
    }

    // Para páginas, redireciona para login
    const loginUrl = new URL("/login", request.url);
    return NextResponse.redirect(loginUrl);
  }

  // Cookie existe, deixa seguir.
  // A validação de autorização e roles continua sendo feita nas rotas/API específicas.
  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|public).*)"],
};

