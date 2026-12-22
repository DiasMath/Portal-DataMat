"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { collection, doc, getCountFromServer, getDoc, query, where } from "firebase/firestore";
import { ProtectedRoute } from "@/components/auth/ProtectedRoute";
import { AdminOverview, type AdminStats, type AuditLog } from "@/components/admin/AdminOverview";
import { useAuth } from "@/contexts/AuthContext";
import { db } from "@/lib/firebase";
import { fetchAdminRecords } from "@/lib/admin-records-client";

export default function AdminPage() {
  const { user, userData, isAdmin, isMasterAdmin, loading: authLoading, sessionReady } = useAuth();
  const router = useRouter();
  const [companyName, setCompanyName] = useState("");
  const [stats, setStats] = useState<AdminStats>({
    totalUsers: 0,
    totalCompanies: 0,
    totalDashboards: 0,
    activeDashboards: 0,
  });
  const [recentActivity, setRecentActivity] = useState<AuditLog[]>([]);
  const [loadingStats, setLoadingStats] = useState(true);
  const [loadingActivity, setLoadingActivity] = useState(true);
  const [activityError, setActivityError] = useState<string | null>(null);
  const userId = user?.uid;
  const userRole = userData?.role;
  const assignedAdmin = userRole === "admin" && userData?.permissions?.adminCompanyAccess === "assigned";
  const statsSessionReady = !assignedAdmin || sessionReady;

  useEffect(() => {
    if (!userData?.companyId) return;
    let active = true;
    getDoc(doc(db, "companies", userData.companyId))
      .then((snapshot) => {
        if (active && snapshot.exists()) setCompanyName(snapshot.data().name);
      })
      .catch((error) => console.error("Erro ao buscar empresa:", error));
    return () => { active = false; };
  }, [userData?.companyId]);

  useEffect(() => {
    if (!userId || !userRole || !isAdmin) return;
    // As contagens globais usam a sessão Firebase do navegador. Apenas a lista
    // do Admin limitado depende do cookie usado pela API do servidor.
    if (!statsSessionReady) return;
    let active = true;
    const fetchStats = async () => {
      try {
        if (assignedAdmin) {
          const [companies, dashboards] = await Promise.all([
            fetchAdminRecords<{ id: string }>("companies"),
            fetchAdminRecords<{ id: string; active?: boolean }>("dashboards"),
          ]);
          if (active) setStats({
            totalUsers: 0,
            totalCompanies: companies.length,
            totalDashboards: dashboards.length,
            activeDashboards: dashboards.filter((dashboard) => dashboard.active !== false).length,
          });
          return;
        }
        const [users, companies, dashboards, activeDashboards] = await Promise.all([
          getCountFromServer(collection(db, "users")),
          getCountFromServer(collection(db, "companies")),
          getCountFromServer(collection(db, "dashboards")),
          getCountFromServer(query(collection(db, "dashboards"), where("active", "==", true))),
        ]);
        if (!active) return;
        setStats({
          totalUsers: users.data().count,
          totalCompanies: companies.data().count,
          totalDashboards: dashboards.data().count,
          activeDashboards: activeDashboards.data().count,
        });
      } catch (error) {
        console.error("Erro ao buscar estatísticas:", error);
      } finally {
        if (active) setLoadingStats(false);
      }
    };
    void fetchStats();
    return () => { active = false; };
  }, [userId, userRole, statsSessionReady, isAdmin, assignedAdmin]);

  useEffect(() => {
    if (authLoading || !sessionReady || !isMasterAdmin) return;
    const controller = new AbortController();
    const fetchActivity = async () => {
      setLoadingActivity(true);
      setActivityError(null);
      try {
        const response = await fetch("/api/admin/activity", { signal: controller.signal });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = await response.json() as { logs?: AuditLog[] };
        if (!controller.signal.aborted) setRecentActivity(data.logs ?? []);
      } catch (error) {
        if (controller.signal.aborted) return;
        console.error("Erro ao buscar atividade recente:", error);
        setActivityError("Não foi possível carregar a atividade recente.");
      } finally {
        if (!controller.signal.aborted) setLoadingActivity(false);
      }
    };
    void fetchActivity();
    return () => controller.abort();
  }, [authLoading, sessionReady, isMasterAdmin]);

  useEffect(() => {
    if (userData && !isAdmin) router.replace("/unauthorized");
  }, [userData, isAdmin, router]);

  if (userData && !isAdmin) return null;

  const role = userData?.role === "master_admin"
    ? "Master Administrador"
    : userData?.role === "admin" ? "Administrador" : "Usuário";

  return (
    <ProtectedRoute requireAdmin>
      <AdminOverview
        displayName={userData?.displayName || userData?.email || "bem-vindo"}
        email={userData?.email}
        role={role}
        lastLogin={userData?.lastLogin?.seconds}
        companyName={companyName}
        isAdmin={isAdmin}
        isMasterAdmin={isMasterAdmin}
        canViewUserDirectory={isMasterAdmin || (userData?.role === "admin" && userData.permissions?.adminCompanyAccess !== "assigned")}
        hasEditPermission={Boolean(isMasterAdmin || userData?.permissions?.canEdit)}
        stats={stats}
        loadingStats={loadingStats}
        recentActivity={recentActivity}
        loadingActivity={loadingActivity}
        activityError={activityError}
      />
    </ProtectedRoute>
  );
}
