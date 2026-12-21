"use client";

import { BrandTableSkeleton } from "@/components/brand/BrandTableSkeleton";
import { AdminTablePagination } from "@/components/admin/AdminTablePagination";
import { RlsGuidedTour } from "@/components/admin/RlsGuidedTour";
import { usePaginatedItems } from "@/hooks/usePaginatedItems";
import { useFirestorePagedCollection } from "@/hooks/useFirestorePagedCollection";

import { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { useRouter } from "next/navigation";
import { ProtectedRoute } from "@/components/auth/ProtectedRoute";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmationDialog } from "@/components/ui/confirmation-dialog";
import { sendPasswordResetEmail } from "firebase/auth";
import { auth } from "@/lib/firebase";
import { fetchAdminRecords, mutateAdminRecord } from "@/lib/admin-records-client";
import { Plus, Edit, Trash2, Check, X, Mail, CircleHelp, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/contexts/AuthContext";
import { validDynamicRlsFilters, validDynamicRlsAssignments } from "@/lib/powerbi-dynamic-rls";

interface UserPermissions {
  adminCompanyAccess?: "all" | "assigned";
  canViewDashboardList: boolean;
  canViewResourceList: boolean;
  canEdit: boolean;
  canAccessCrm: boolean;
  allowedDashboards: Record<string, "all" | string[]>;
  allowedResources: Record<string, "all" | string[]>;
  powerBiRlsRoles: Record<string, string>;
  powerBiDynamicFilters: Record<string, { turnos: string[]; unidades: string[] }>;
}

interface User {
  id: string;
  uid: string;
  email: string;
  displayName?: string;
  companyId?: string | null;
  role: "user" | "admin" | "master_admin";
  authorized: boolean;
  provider?: string;
  createdAt?: { seconds: number };
  lastLogin?: { seconds: number };
  permissions?: UserPermissions;
  defaultDashboardId?: string | null;
}

interface Company {
  id: string;
  name: string;
}

interface Dashboard {
  id: string;
  name: string;
  companyId: string;
  rlsRoles?: string[];
  rlsMode?: "none" | "static" | "dynamic";
}

interface Resource {
  id: string;
  name: string;
  companyId: string;
}

export default function UsersManagementPage() {
  const { isMasterAdmin, isAdmin, userData, sessionReady } = useAuth();
  const canViewUserDirectory = isMasterAdmin || (userData?.role === "admin" && userData.permissions?.adminCompanyAccess !== "assigned");
  const router = useRouter();
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [rlsTourStep, setRlsTourStep] = useState<number | null>(null);
  const [dynamicDrafts, setDynamicDrafts] = useState<Record<string, { turnos: string; unidades: string }>>({});
  const [companies, setCompanies] = useState<Company[]>([]);
  const [dashboards, setDashboards] = useState<Dashboard[]>([]);
  const [rlsSyncing, setRlsSyncing] = useState(false);
  const [rlsSyncMessage, setRlsSyncMessage] = useState<string | null>(null);
  const rlsSyncInFlight = useRef(false);
  const initialRlsSync = useRef(false);
  const [resources, setResources] = useState<Resource[]>([]);

  // State for the edit modal
  const [editingUser, setEditingUser] = useState<User | null>(null);
  const [showEditModal, setShowEditModal] = useState(false);
  const [currentUserUid, setCurrentUserUid] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmMode, setConfirmMode] = useState<"delete" | "passwordReset" | null>(null);
  const [targetUser, setTargetUser] = useState<User | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!sessionReady || !isMasterAdmin) return;
    const params = new URLSearchParams(window.location.search);
    const step = Number(params.get("rlsTour"));
    if (!params.has("rlsTour") || !Number.isInteger(step) || step < 0 || step > 2) return;
    const timer = window.setTimeout(() => {
      setShowEditModal(false);
      setShowCreateModal(step > 0);
      setRlsTourStep(step);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [sessionReady, isMasterAdmin]);

  const changeRlsTourStep = (step: number) => {
    setShowEditModal(false);
    setShowCreateModal(step > 0);
    setRlsTourStep(step);
  };

  const closeRlsTour = () => {
    setRlsTourStep(null);
    setShowCreateModal(false);
    const url = new URL(window.location.href);
    url.searchParams.delete("rlsTour");
    window.history.replaceState(null, "", url.pathname + url.search + url.hash);
  };

  // Filter state
  const [companyFilter, setCompanyFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [searchQuery, setSearchQuery] = useState("");
  const filtersActive = companyFilter !== "all" || statusFilter !== "all" || searchQuery.trim() !== "";
  const usersSource = useFirestorePagedCollection("users", "createdAt", "desc", filtersActive, {
    enabled: isAdmin && sessionReady && canViewUserDirectory,
  });
  const users = useMemo(
    () => usersSource.documents.map((entry) => ({ id: entry.id, ...entry.data() })) as User[],
    [usersSource.documents]
  );
  const loading = usersSource.loading;

  const defaultPerms: UserPermissions = {
    adminCompanyAccess: "assigned",
    canViewDashboardList: false,
    canViewResourceList: false,
    canEdit: false,
    canAccessCrm: false,
    allowedDashboards: {} as Record<string, "all" | string[]>,
    allowedResources: {} as Record<string, "all" | string[]>,
    powerBiRlsRoles: {} as Record<string, string>,
    powerBiDynamicFilters: {} as Record<string, { turnos: string[]; unidades: string[] }>,
  };

  const [editFormData, setEditFormData] = useState({
    displayName: "",
    companyId: "",
    role: "user" as User["role"],
    authorized: true,
    defaultDashboardId: "",
    permissions: defaultPerms,
  });

  // Form state for new user
  const [formData, setFormData] = useState({
    email: "",
    displayName: "",
    companyId: "",
    role: "user",
    authorized: true,
    defaultDashboardId: "",
    permissions: defaultPerms,
  });

  // TRAVA DE SEGURANÇA COM REDIRECIONAMENTO: 
  // Se os dados do usuário já carregaram e ele é apenas "user", manda para o dashboard
  useEffect(() => {
    if (userData && !canViewUserDirectory) {
      router.replace("/unauthorized");
    }
  }, [userData, canViewUserDirectory, router]);

  useEffect(() => {
    const unsubscribe = auth.onAuthStateChanged((user) => {
      if (user) {
        setCurrentUserUid(user.uid);
      } else {
        setCurrentUserUid(null);
      }
    });

    return () => unsubscribe();
  }, []);

  useEffect(() => {
    if (!sessionReady || !canViewUserDirectory) return;
    void fetchCompanies();
    void fetchResources();
  }, [sessionReady, canViewUserDirectory]);

  const fetchUsers = usersSource.refresh;

  const fetchCompanies = async () => {
    try {
      setCompanies(await fetchAdminRecords<Company>("companies"));
    } catch (error) {
      console.error("Erro ao buscar empresas para seleção:", error);
    }
  };

  const fetchDashboards = useCallback(async () => {
    try {
      setDashboards(await fetchAdminRecords<Dashboard>("dashboards"));
    } catch (error) {
      console.error("Erro ao buscar dashboards", error);
    }
  }, []);

  useEffect(() => {
    if (sessionReady && canViewUserDirectory) void fetchDashboards();
  }, [sessionReady, canViewUserDirectory, fetchDashboards]);

  const syncRlsRoles = useCallback(async (showToast: boolean) => {
    if (rlsSyncInFlight.current) return;
    rlsSyncInFlight.current = true;
    setRlsSyncing(true);
    setRlsSyncMessage(null);
    try {
      const response = await fetch("/api/admin/powerbi/rls-sync", { method: "POST", cache: "no-store" });
      const result = await response.json().catch(() => ({})) as { updated?: number; warnings?: string[]; error?: string };
      if (!response.ok) throw new Error(result.error || "Não foi possível atualizar as funções RLS.");
      await fetchDashboards();
      if (result.warnings?.length) {
        const visible = result.warnings.slice(0, 5).join("; ");
        setRlsSyncMessage(`Alguns relatórios não puderam ser verificados: ${visible}${result.warnings.length > 5 ? `; e mais ${result.warnings.length - 5}` : ""}`);
      }
      if (showToast) {
        if (result.warnings?.length) toast.warning("Algumas funções não puderam ser verificadas. Confira o aviso na tela.");
        else toast.success(`Funções do Power BI atualizadas em ${result.updated ?? 0} dashboard(s).`);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "Não foi possível atualizar as funções RLS.";
      setRlsSyncMessage(message);
      if (showToast) toast.error(message);
    } finally {
      rlsSyncInFlight.current = false;
      setRlsSyncing(false);
    }
  }, [fetchDashboards]);

  useEffect(() => {
    if (!sessionReady || !isMasterAdmin || initialRlsSync.current) return;
    initialRlsSync.current = true;
    void syncRlsRoles(false);
  }, [sessionReady, isMasterAdmin, syncRlsRoles]);

  const fetchResources = async () => {
    try {
      setResources(await fetchAdminRecords<Resource>("resources"));
    } catch (error) {
      console.error("Erro ao buscar recursos", error);
    }
  };

  const buildDynamicAssignments = (permissions: UserPermissions) => {
    const assignments = { ...permissions.powerBiDynamicFilters };
    for (const dashboard of dashboards) {
      const usesDynamic = dashboard.rlsMode === "dynamic" || permissions.powerBiRlsRoles?.[dashboard.id] === "PortalAcesso";
      if (!usesDynamic) {
        delete assignments[dashboard.id];
        continue;
      }
      const draft = dynamicDrafts[dashboard.id];
      if (!draft) {
        if (dashboard.rlsMode !== "dynamic" && !assignments[dashboard.id]) {
          throw new Error(`Preencha Turnos e CDs de ${dashboard.name} para usar PortalAcesso.`);
        }
        continue;
      }
      const turnos = draft.turnos.split(",").map((value) => value.trim()).filter(Boolean);
      const unidades = draft.unidades.split(",").map((value) => value.trim()).filter(Boolean);
      if (!turnos.length && !unidades.length) {
        delete assignments[dashboard.id];
        if (dashboard.rlsMode !== "dynamic") {
          throw new Error(`Preencha Turnos e CDs de ${dashboard.name} para usar PortalAcesso.`);
        }
        continue;
      }
      const filters = { turnos, unidades };
      if (!validDynamicRlsFilters(filters)) {
        throw new Error(`Confira os Turnos e CDs de ${dashboard.name}. Preencha ambos, sem valores repetidos; use * para todos.`);
      }
      assignments[dashboard.id] = filters;
    }
    if (!validDynamicRlsAssignments(assignments)) throw new Error("Filtros de dados inválidos.");
    return assignments;
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    
    setSaving(true);
    try {
      const currentUser = auth.currentUser;
      if (!currentUser) {
        throw new Error("Usuário não autenticado");
      }

      const token = await currentUser.getIdToken();

      const response = await fetch("/api/users/create", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          email: formData.email,
          displayName: formData.displayName,
          role: formData.role,
          authorized: formData.authorized,
          companyId: formData.companyId || undefined,
          permissions: { ...formData.permissions, powerBiDynamicFilters: buildDynamicAssignments(formData.permissions) },
          defaultDashboardId: formData.defaultDashboardId || null,
        }),
      });

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.error || "Erro ao criar usuário");
      }

      // Mostrar mensagem de sucesso
      toast.success(`Usuário criado com sucesso! ${result.message}`);

      // já dispara email de redefinição de senha para o novo usuário
      try {
        await sendPasswordResetEmail(auth, formData.email);
        toast.success(`Email de redefinição enviado para ${formData.email}`);
      } catch (error) {
        console.error(
          "Erro ao enviar email de redefinição após criação de usuário:",
          error
        );
        toast.error(
          "Usuário criado, mas houve falha ao enviar o email de redefinição."
        );
      }

      setShowCreateModal(false);
      setSaving(false);
      setFormData({
        email: "",
        displayName: "",
        companyId: "",
        role: "user",
        authorized: true,
        defaultDashboardId: "",
        permissions: defaultPerms,
      });
      setDynamicDrafts({});

      await fetchUsers();
    } catch (error: unknown) {
      console.error("Erro ao criar usuário:", error);
      const errorMessage =
        error instanceof Error ? error.message : "Erro desconhecido";
      toast.error(`Erro ao criar usuário: ${errorMessage}`);
    } finally {
      setSaving(false);
    }
  };

  const handleUpdateUser = async (
    userId: string,
    updates: Partial<User>
  ): Promise<boolean> => {
    try {
      await mutateAdminRecord("users", "PATCH", { id: userId, data: updates });

      await fetchUsers();
      return true;
    } catch (error) {
      console.error("Erro ao atualizar usuário:", error);
      return false;
    }
  };

  const handleDeleteUser = async (userId: string) => {
    try {
      const response = await fetch("/api/users/delete", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ uid: userId }),
      });

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.error || "Falha ao excluir usuário.");
      }

      toast.success("Usuário excluído com sucesso!");
      await fetchUsers(); // Refresh the user list
    } catch (error: unknown) {
      console.error("Erro ao excluir usuário:", error);
      const errorMessage =
        error instanceof Error
          ? error.message
          : "Falha ao excluir usuário do banco de dados.";
      toast.error(errorMessage);
    }
  };

  const handleSendPasswordReset = async (email: string) => {
    try {
      await sendPasswordResetEmail(auth, email);
      toast.success(`Email de redefinição enviado para ${email}`);
    } catch (error) {
      console.error("Erro ao enviar email de redefinição:", error);
      toast.error("Falha ao enviar email.");
    }
  };

  const handleOpenEdit = (user: User) => {
    setEditingUser(user);
    setEditFormData({
      displayName: user.displayName ?? "",
      companyId: user.companyId ?? "",
      role: user.role,
      authorized: user.authorized,
      defaultDashboardId: user.defaultDashboardId ?? "",
      permissions: {
        ...defaultPerms,
        ...user.permissions,
        adminCompanyAccess: user.role === "admin"
          ? user.permissions?.adminCompanyAccess ?? "all"
          : "assigned",
        allowedDashboards: user.permissions?.allowedDashboards
          ?? (user.companyId ? { [user.companyId]: "all" } : {}),
        allowedResources: user.permissions?.allowedResources ?? {},
        powerBiRlsRoles: user.permissions?.powerBiRlsRoles ?? {},
        powerBiDynamicFilters: user.permissions?.powerBiDynamicFilters ?? {},
      },
    });
    setDynamicDrafts(Object.fromEntries(Object.entries(user.permissions?.powerBiDynamicFilters ?? {})
      .map(([id, filters]) => [id, { turnos: filters.turnos.join(", "), unidades: filters.unidades.join(", ") }])));
    setShowEditModal(true);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUser) return;

    setSaving(true);
    let powerBiDynamicFilters: UserPermissions["powerBiDynamicFilters"];
    try {
      powerBiDynamicFilters = buildDynamicAssignments(editFormData.permissions);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Filtros de dados inválidos.");
      setSaving(false);
      return;
    }
    const success = await handleUpdateUser(editingUser.id, {
      displayName: editFormData.displayName,
      companyId: editFormData.companyId || null,
      role: editFormData.role,
      authorized: editFormData.authorized,
      defaultDashboardId: editFormData.defaultDashboardId || null,
      permissions: {
        ...editFormData.permissions,
        canEdit: editFormData.role === "admin" ? editFormData.permissions.canEdit : false,
        canAccessCrm: editFormData.permissions.canAccessCrm === true,
        powerBiDynamicFilters,
      },
    });
    if (success) {
      toast.success("Usuário atualizado com sucesso!");
      setShowEditModal(false);
      setEditingUser(null);
    } else {
      toast.error("Falha ao atualizar usuário.");
    }
    setSaving(false);
  };

  const openConfirm = (user: User, mode: "delete" | "passwordReset") => {
    setTargetUser(user);
    setConfirmMode(mode);
    setConfirmOpen(true);
  };

  const handleConfirmAction = async () => {
    if (!targetUser || !confirmMode) return;
    if (confirmMode === "delete") {
      await handleDeleteUser(targetUser.id);
    } else if (confirmMode === "passwordReset") {
      await handleSendPasswordReset(targetUser.email);
    }
    setConfirmOpen(false);
    setConfirmMode(null);
    setTargetUser(null);
  };

  // --- INÍCIO: Funções Auxiliares para o Bloco de Permissões ---
  const handlePermChange = <K extends keyof UserPermissions>(isEditing: boolean, field: K, value: UserPermissions[K]) => {
    if (isEditing) {
      setEditFormData((prev) => ({ ...prev, permissions: { ...prev.permissions, [field]: value } }));
    } else {
      setFormData((prev) => ({ ...prev, permissions: { ...prev.permissions, [field]: value } }));
    }
  };

  const handleRlsRoleChange = (isEditing: boolean, dashboardId: string, role: string) => {
    const update = <T extends { permissions: UserPermissions },>(prev: T): T => {
      const powerBiRlsRoles = { ...prev.permissions.powerBiRlsRoles };
      if (role === "__none__") delete powerBiRlsRoles[dashboardId];
      else powerBiRlsRoles[dashboardId] = role;
      return { ...prev, permissions: { ...prev.permissions, powerBiRlsRoles } };
    };
    if (isEditing) setEditFormData(update);
    else setFormData(update);
  };

  const renderRlsBlock = (isEditing: boolean) => {
    const state = isEditing ? editFormData : formData;
    const securedDashboards = dashboards.filter((dashboard) => dashboard.rlsMode === "dynamic" ||
      (dashboard.rlsMode !== "none" && Array.isArray(dashboard.rlsRoles) && dashboard.rlsRoles.length > 0));
    if (!securedDashboards.length) {
      return (
        <div className="space-y-3 rounded-md border p-4" data-rls-tour="user-rls">
          <div>
            <h4 className="font-sans font-semibold">Acesso aos dados do Power BI</h4>
            <p className="text-xs text-muted-foreground">
              {rlsSyncing ? "Lendo as funções publicadas..." : "Nenhuma função RLS foi encontrada nos modelos dos dashboards cadastrados. Publique as funções no Power BI e atualize a lista."}
            </p>
          </div>
          {rlsSyncMessage && <p role="alert" className="text-xs text-amber-500">{rlsSyncMessage}</p>}
          {isMasterAdmin && <Button type="button" variant="outline" size="sm" disabled={rlsSyncing} onClick={() => void syncRlsRoles(true)}>
            <RefreshCw className={`mr-2 size-4 ${rlsSyncing ? "animate-spin" : ""}`} /> Atualizar funções
          </Button>}
        </div>
      );
    }
    return (
      <div className="space-y-4 rounded-md border p-4" data-rls-tour="user-rls">
        <div>
          <h4 className="font-sans font-semibold">Acesso aos dados do Power BI</h4>
          <p className="text-xs text-muted-foreground">Escolha uma função publicada no Power BI para cada relatório. Sem atribuição, o usuário não abre um relatório protegido.</p>
        </div>
        {securedDashboards.map((dashboard) => (
          <div key={dashboard.id} className="space-y-2">
            <Label htmlFor={`rls-${isEditing ? "edit" : "create"}-${dashboard.id}`}>{dashboard.name}</Label>
            {dashboard.rlsMode !== "dynamic" && <Select value={state.permissions.powerBiRlsRoles?.[dashboard.id] ?? "__none__"}
              onValueChange={(role) => handleRlsRoleChange(isEditing, dashboard.id, role)}>
              <SelectTrigger id={`rls-${isEditing ? "edit" : "create"}-${dashboard.id}`}><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="__none__">Sem acesso aos dados</SelectItem>
                {dashboard.rlsRoles?.map((role) => <SelectItem key={role} value={role}>{role}</SelectItem>)}
              </SelectContent>
            </Select>}
            {(dashboard.rlsMode === "dynamic" || state.permissions.powerBiRlsRoles?.[dashboard.id] === "PortalAcesso") && (
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label htmlFor={`turnos-${isEditing ? "edit" : "create"}-${dashboard.id}`}>Turnos</Label>
                  <Input id={`turnos-${isEditing ? "edit" : "create"}-${dashboard.id}`}
                    value={dynamicDrafts[dashboard.id]?.turnos ?? ""}
                    onChange={(event) => setDynamicDrafts((previous) => ({ ...previous,
                      [dashboard.id]: { turnos: event.target.value, unidades: previous[dashboard.id]?.unidades ?? "" },
                    }))}
                    placeholder="Manhã, Tarde ou *" />
                </div>
                <div className="space-y-1">
                  <Label htmlFor={`unidades-${isEditing ? "edit" : "create"}-${dashboard.id}`}>CDs</Label>
                  <Input id={`unidades-${isEditing ? "edit" : "create"}-${dashboard.id}`}
                    value={dynamicDrafts[dashboard.id]?.unidades ?? ""}
                    onChange={(event) => setDynamicDrafts((previous) => ({ ...previous,
                      [dashboard.id]: { turnos: previous[dashboard.id]?.turnos ?? "", unidades: event.target.value },
                    }))}
                    placeholder="CD Sudeste, CD Sul ou *" />
                </div>
                <p className="text-xs text-muted-foreground sm:col-span-2">Separe valores por vírgula. Valores do mesmo campo se somam; Turno e CD se cruzam. Use * para liberar todos os valores de um campo. Para bloquear o relatório, escolha Sem acesso aos dados.</p>
              </div>
            )}
          </div>
        ))}
      </div>
    );
  };

  const handleAllowedDashboardsType = (isEditing: boolean, companyId: string, type: "none" | "all" | "specific") => {
    const updateLogic = <T extends { permissions: UserPermissions },>(prev: T): T => {
      const newAllowed = { ...(prev.permissions.allowedDashboards || {}) };
      if (type === "none") delete newAllowed[companyId];
      else if (type === "all") newAllowed[companyId] = "all";
      else newAllowed[companyId] = [];
      return { ...prev, permissions: { ...prev.permissions, allowedDashboards: newAllowed } };
    };

    if (isEditing) setEditFormData(updateLogic);
    else setFormData(updateLogic);
  };

  const handleToggleSpecificDash = (isEditing: boolean, companyId: string, dashId: string) => {
    const updateLogic = <T extends { permissions: UserPermissions },>(prev: T): T => {
      const newAllowed = { ...(prev.permissions.allowedDashboards || {}) };
      const current = newAllowed[companyId];
      if (Array.isArray(current)) {
        newAllowed[companyId] = current.includes(dashId) ? current.filter((id: string) => id !== dashId) : [...current, dashId];
      }
      return { ...prev, permissions: { ...prev.permissions, allowedDashboards: newAllowed } };
    };

    if (isEditing) setEditFormData(updateLogic);
    else setFormData(updateLogic);
  };

  const handleAllowedResourcesType = (isEditing: boolean, companyId: string, type: "none" | "all" | "specific") => {
    const updateLogic = <T extends { permissions: UserPermissions },>(prev: T): T => {
      const newAllowed = { ...(prev.permissions.allowedResources || {}) };
      if (type === "none") delete newAllowed[companyId];
      else if (type === "all") newAllowed[companyId] = "all";
      else newAllowed[companyId] = [];
      return { ...prev, permissions: { ...prev.permissions, allowedResources: newAllowed } };
    };

    if (isEditing) setEditFormData(updateLogic);
    else setFormData(updateLogic);
  };

  const handleToggleSpecificResource = (isEditing: boolean, companyId: string, resId: string) => {
    const updateLogic = <T extends { permissions: UserPermissions },>(prev: T): T => {
      const newAllowed = { ...(prev.permissions.allowedResources || {}) };
      const current = newAllowed[companyId];
      if (Array.isArray(current)) {
        newAllowed[companyId] = current.includes(resId) ? current.filter((id: string) => id !== resId) : [...current, resId];
      }
      return { ...prev, permissions: { ...prev.permissions, allowedResources: newAllowed } };
    };

    if (isEditing) setEditFormData(updateLogic);
    else setFormData(updateLogic);
  };

const renderPermissionsBlock = (isEditing: boolean) => {
    const state = isEditing ? editFormData : formData;
    if (state.role === "master_admin") return null;

    // Verifica se tem acesso total
    const globalAdmin = state.role === "admin" && state.permissions.adminCompanyAccess !== "assigned";
    const hasFullDashboardAccess = state.role !== "admin" && state.permissions.canViewDashboardList && Object.keys(state.permissions.allowedDashboards || {}).length === 0;
    const hasFullResourceAccess = state.role !== "admin" && state.permissions.canViewResourceList && Object.keys(state.permissions.allowedResources || {}).length === 0;

    return (
      <div className="space-y-6 p-4 border rounded-md bg-muted/20" data-rls-tour="user-permissions">
        <h4 className="font-sans font-semibold border-b pb-2">Permissões de Acesso</h4>
        {state.role === "admin" && (
          <div className="space-y-2">
            <Label htmlFor={`adminCompanyAccess-${isEditing}`}>Alcance do administrador</Label>
            <Select value={state.permissions.adminCompanyAccess ?? "all"}
              onValueChange={(value) => handlePermChange(isEditing, "adminCompanyAccess", value as "all" | "assigned")}>
              <SelectTrigger id={`adminCompanyAccess-${isEditing}`}><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="assigned">Empresas e itens permitidos</SelectItem>
                <SelectItem value="all">Todas as empresas</SelectItem>
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">
              O acesso limitado inclui a empresa vinculada e os dashboards ou recursos escolhidos abaixo.
            </p>
          </div>
        )}
        {globalAdmin && <p className="text-sm text-muted-foreground">Este administrador pode consultar todas as empresas, dashboards e recursos.</p>}
        <div className={globalAdmin ? "hidden" : "space-y-6"}>
        
        {/* SEÇÃO DASHBOARDS */}
        <div className="space-y-3">
          <Label className="font-sans font-semibold text-primary">Dashboards</Label>
          
          {/* Checkbox acesso total */}
          {state.role !== "admin" && <div className="flex items-center space-x-2">
            <Checkbox 
              id={`dashFullAccess-${isEditing}`} 
              checked={hasFullDashboardAccess}
              onCheckedChange={(c) => {
                if (c) {
                  handlePermChange(isEditing, "canViewDashboardList", true);
                  // Limpa allowedDashboards para dar acesso total
                  const updateLogic = <T extends { permissions: UserPermissions },>(prev: T): T => ({
                    ...prev,
                    permissions: { ...prev.permissions, allowedDashboards: {} }
                  });
                  if (isEditing) setEditFormData(updateLogic);
                  else setFormData(updateLogic);
                } else {
                  handlePermChange(isEditing, "canViewDashboardList", false);
                }
              }}
            />
            <Label htmlFor={`dashFullAccess-${isEditing}`} className="font-sans">
              Pode ver todos os dashboards de todas as empresas
            </Label>
          </div>}

          {/* Se NÃO tem acesso total, mostrar seleção de empresas específicos */}
          {!hasFullDashboardAccess && (
            <div className="pt-2 pl-6 space-y-3 border-l-2 border-primary/30">
              <Label className="text-sm text-muted-foreground">Selecione quais dashboards este usuário pode ver:</Label>
              <div className="max-h-60 overflow-y-auto space-y-3 border p-3 rounded-md bg-background">
                {companies.map(company => {
                  const companyDashboards = dashboards.filter(d => d.companyId === company.id);

                  const access = state.permissions.allowedDashboards?.[company.id];
                  const hasAccess = access !== undefined;
                  const isAll = access === "all";
                  const specificList = Array.isArray(access) ? access : [];

                  return (
                    <div key={company.id} className="border p-3 rounded-md space-y-3">
                      <div className="flex items-center space-x-2">
                        <Checkbox 
                          id={`dashcomp-${company.id}-${isEditing}`}
                          checked={hasAccess} 
                          onCheckedChange={(c) => handleAllowedDashboardsType(isEditing, company.id, c ? "all" : "none")} 
                        />
                        <Label htmlFor={`dashcomp-${company.id}-${isEditing}`} className="font-sans font-semibold">{company.name}</Label>
                      </div>
                      
                      {hasAccess && (
                        <div className="pl-6 space-y-3">
                          <Select value={isAll ? "all" : "specific"} onValueChange={(v) => handleAllowedDashboardsType(isEditing, company.id, v === "all" ? "all" : "specific")}>
                            <SelectTrigger className="h-8 text-xs w-[220px]"><SelectValue /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value="all">Todos os Dashboards</SelectItem>
                              <SelectItem value="specific">Apenas Específicos</SelectItem>
                            </SelectContent>
                          </Select>

                          {!isAll && (
                            <div className="space-y-2 mt-2 pl-3 border-l-2 border-primary/40">
                              {companyDashboards.map(dash => (
                                <div key={dash.id} className="flex items-center space-x-2">
                                  <Checkbox 
                                    id={`dash-${dash.id}-${isEditing}`}
                                    checked={specificList.includes(dash.id)}
                                    onCheckedChange={() => handleToggleSpecificDash(isEditing, company.id, dash.id)}
                                  />
                                  <Label htmlFor={`dash-${dash.id}-${isEditing}`} className="text-xs font-normal">{dash.name}</Label>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* SEÇÃO RECURSOS */}
        <div className="space-y-3 pt-4 border-t">
          <Label className="font-sans font-semibold text-green-400">Recursos</Label>
          
          {/* Checkbox acesso total */}
          {state.role !== "admin" && <div className="flex items-center space-x-2">
            <Checkbox 
              id={`resFullAccess-${isEditing}`} 
              checked={hasFullResourceAccess}
              onCheckedChange={(c) => {
                if (c) {
                  handlePermChange(isEditing, "canViewResourceList", true);
                  const updateLogic = <T extends { permissions: UserPermissions },>(prev: T): T => ({
                    ...prev,
                    permissions: { ...prev.permissions, allowedResources: {} }
                  });
                  if (isEditing) setEditFormData(updateLogic);
                  else setFormData(updateLogic);
                } else {
                  handlePermChange(isEditing, "canViewResourceList", false);
                }
              }}
            />
            <Label htmlFor={`resFullAccess-${isEditing}`} className="font-sans">
              Pode ver todos os recursos de todas as empresas
            </Label>
          </div>}

          {/* Se NÃO tem acesso total, mostrar seleção de empresas específicos */}
          {!hasFullResourceAccess && (
            <div className="pt-2 pl-6 space-y-3 border-l-2 border-green-500/30">
              <Label className="text-sm text-muted-foreground">Selecione quais recursos este usuário pode ver:</Label>
              <div className="max-h-60 overflow-y-auto space-y-3 border p-3 rounded-md bg-background">
                {companies.map(company => {
                  const companyResources = resources.filter(r => r.companyId === company.id);

                  const access = state.permissions.allowedResources?.[company.id];
                  const hasAccess = access !== undefined;
                  const isAll = access === "all";
                  const specificList = Array.isArray(access) ? access : [];

                  return (
                    <div key={company.id} className="border p-3 rounded-md space-y-3">
                      <div className="flex items-center space-x-2">
                        <Checkbox 
                          id={`rescomp-${company.id}-${isEditing}`}
                          checked={hasAccess} 
                          onCheckedChange={(c) => handleAllowedResourcesType(isEditing, company.id, c ? "all" : "none")} 
                        />
                        <Label htmlFor={`rescomp-${company.id}-${isEditing}`} className="font-sans font-semibold">{company.name}</Label>
                      </div>
                      
                      {hasAccess && (
                        <div className="pl-6 space-y-3">
                          <Select value={isAll ? "all" : "specific"} onValueChange={(v) => handleAllowedResourcesType(isEditing, company.id, v === "all" ? "all" : "specific")}>
                            <SelectTrigger className="h-8 text-xs w-[220px]"><SelectValue /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value="all">Todos os Recursos</SelectItem>
                              <SelectItem value="specific">Apenas Específicos</SelectItem>
                            </SelectContent>
                          </Select>

                          {!isAll && (
                            <div className="space-y-2 mt-2 pl-3 border-l-2 border-green-500/40">
                              {companyResources.map(res => (
                                <div key={res.id} className="flex items-center space-x-2">
                                  <Checkbox 
                                    id={`res-${res.id}-${isEditing}`}
                                    checked={specificList.includes(res.id)}
                                    onCheckedChange={() => handleToggleSpecificResource(isEditing, company.id, res.id)}
                                  />
                                  <Label htmlFor={`res-${res.id}-${isEditing}`} className="text-xs font-normal">{res.name}</Label>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        </div>
        <div className="space-y-3 border-t pt-4">
          <Label className="font-sans font-semibold text-primary">Módulos</Label>
          <div className="flex items-center space-x-2">
            <Checkbox
              id={`canAccessCrm-${isEditing}`}
              checked={state.permissions.canAccessCrm}
              onCheckedChange={(checked) => handlePermChange(isEditing, "canAccessCrm", checked === true)}
            />
            <Label htmlFor={`canAccessCrm-${isEditing}`}>Mostrar e permitir acesso ao CRM</Label>
          </div>
          <p className="text-xs text-muted-foreground">Studio e SQL Workbench estão disponíveis apenas para Master Administrador.</p>
        </div>

        {/* PERMISSÃO DE EDIÇÃO - apenas para admins */}
        {state.role === "admin" && (
          <div className="space-y-2 pt-4 border-t">
            <Label className="font-sans font-semibold">Permissões de Administração</Label>
            <div className="flex items-center space-x-2">
              <Checkbox 
                id={`canEdit-${isEditing}`} 
                checked={state.permissions.canEdit}
                onCheckedChange={(c) => handlePermChange(isEditing, "canEdit", !!c)}
              />
              <Label htmlFor={`canEdit-${isEditing}`}>Pode Criar, Editar e Excluir (Dashboards e Recursos)</Label>
            </div>
          </div>
        )}
      </div>
    );
  };
  // --- FIM: Funções Auxiliares ---

  const filteredUsers = useMemo(() => {
    return users.filter((user) => {
      if (companyFilter !== "all" && user.companyId !== companyFilter) return false;
      if (statusFilter === "active" && !user.authorized) return false;
      if (statusFilter === "inactive" && user.authorized) return false;
      if (searchQuery) {
        const q = searchQuery.toLowerCase();
        const matchName = user.displayName?.toLowerCase().includes(q);
        const matchEmail = user.email?.toLowerCase().includes(q);
        const company = companies.find((c) => c.id === user.companyId);
        const matchCompany = company?.name?.toLowerCase().includes(q);
        if (!matchName && !matchEmail && !matchCompany) return false;
      }
      return true;
    });
  }, [users, companyFilter, statusFilter, searchQuery, companies]);
  const usersPagination = usePaginatedItems(filteredUsers);
  const visibleUsers = filtersActive
    ? usersPagination.pageItems
    : users.slice((usersSource.page - 1) * usersSource.pageSize, usersSource.page * usersSource.pageSize);
  const usersTotal = filtersActive ? filteredUsers.length : usersSource.totalItems;
  const usersPage = filtersActive ? usersPagination.page : usersSource.page;
  const usersPages = filtersActive ? usersPagination.totalPages : usersSource.totalPages;
  const changeUsersPage = filtersActive ? usersPagination.setPage : usersSource.goToPage;

  if (loading && users.length === 0) {
    return <BrandTableSkeleton label="Carregando usuários" />;
  }

  // Enquanto avalia e redireciona, não renderiza a página administrativa
  if (userData && !canViewUserDirectory) {
    return null; 
  }

  return (
    <ProtectedRoute requireAdmin>
      <main className="brand-page brand-management-page w-full px-4 pt-24 pb-12 md:px-8 md:pt-28">
        <div className="w-full space-y-6">
          {/* Header */}
          <Card className="brand-management-header" data-rls-tour="users-header">
            <CardHeader>
              <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="brand-admin-section-kicker">ADMINISTRAÇÃO</p>
                  <h1 className="brand-management-title">Usuários</h1>
                  <p className="text-muted-foreground mt-2">
                    Gerencie usuários, suas permissões e acesso aos dashboards
                  </p>
                  {rlsSyncing && <p role="status" className="mt-2 text-xs text-muted-foreground">Lendo funções publicadas no Power BI...</p>}
                  {rlsSyncMessage && <p role="alert" className="mt-2 max-w-2xl text-xs text-amber-500">{rlsSyncMessage}</p>}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                {isMasterAdmin && <Button type="button" variant="outline" onClick={() => changeRlsTourStep(0)} aria-haspopup="dialog">
                  <CircleHelp className="mr-2 size-4" /> Guia de RLS
                </Button>}
                {isMasterAdmin && <Button type="button" variant="outline" disabled={rlsSyncing} onClick={() => void syncRlsRoles(true)}>
                  <RefreshCw className={`mr-2 size-4 ${rlsSyncing ? "animate-spin" : ""}`} /> Atualizar funções do Power BI
                </Button>}
                {isMasterAdmin && (
                <Dialog
                  modal={rlsTourStep === null}
                  open={showCreateModal}
                  onOpenChange={(open) => { setShowCreateModal(open); if (open) setDynamicDrafts({}); else if (rlsTourStep !== null) closeRlsTour(); }}
                >
                  <DialogTrigger asChild>
                    <Button className="bg-primary text-primary-foreground hover:bg-primary/90">
                      <Plus className="w-4 h-4 mr-2" />
                      Novo Usuário
                    </Button>
                  </DialogTrigger>
                  <DialogContent
                    className="sm:max-w-2xl max-h-[90vh] overflow-y-auto bg-card border border-primary/20"
                    onInteractOutside={(event) => { if (rlsTourStep !== null) event.preventDefault(); }}
                  >
                    <DialogHeader>
                      <DialogTitle>Criar Novo Usuário</DialogTitle>
                      <DialogDescription>
                        Preencha os dados para adicionar um novo usuário ao
                        sistema
                      </DialogDescription>
                    </DialogHeader>
                    <form onSubmit={handleCreateUser} className="space-y-4">
                      <div className="space-y-2">
                        <Label htmlFor="email">Email *</Label>
                        <Input
                          id="email"
                          type="email"
                          value={formData.email}
                          onChange={(e) =>
                            setFormData({ ...formData, email: e.target.value })
                          }
                          required
                          placeholder="usuario@exemplo.com"
                        />
                      </div>

                      <div className="space-y-2">
                        <Label htmlFor="displayName">Nome de Exibição</Label>
                        <Input
                          id="displayName"
                          value={formData.displayName}
                          onChange={(e) =>
                            setFormData({
                              ...formData,
                              displayName: e.target.value,
                            })
                          }
                          placeholder="João Silva"
                        />
                      </div>

                      <div className="space-y-2">
                        <Label htmlFor="companyId">Empresa (companyId)</Label>
                        <Input
                          id="companyId"
                          list="companies-list"
                          value={formData.companyId}
                          onChange={(e) =>
                            setFormData({
                              ...formData,
                              companyId: e.target.value,
                            })
                          }
                          placeholder="ID da empresa (companies)"
                        />
                        <datalist id="companies-list">
                          {companies.map((company) => (
                            <option key={company.id} value={company.id}>
                              {company.name}
                            </option>
                          ))}
                        </datalist>
                      </div>

                      <div className="space-y-2">
                        <Label htmlFor="role">Papel *</Label>
                        <Select
                          value={formData.role}
                          onValueChange={(value: "user" | "admin") =>
                            setFormData({ ...formData, role: value })
                          }
                        >
                          <SelectTrigger>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="user">Usuário</SelectItem>
                            <SelectItem value="admin">Admin</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>

                      <div className="flex items-center space-x-2">
                        <Checkbox
                          id="authorized"
                          checked={formData.authorized}
                          onCheckedChange={(checked) =>
                            setFormData({ ...formData, authorized: !!checked })
                          }
                        />
                        <Label
                          htmlFor="authorized"
                          className="cursor-pointer text-sm font-medium"
                        >
                          Usuário autorizado
                        </Label>
                      </div>

                      {/* --- BLOCO DO DASHBOARD PADRÃO --- */}
                      {formData.role !== "master_admin" && formData.companyId && (
                        <div className="space-y-2 pt-2">
                          <Label>Dashboard Padrão</Label>
                          <Select
                            value={formData.defaultDashboardId || "__none__"}
                            onValueChange={(value) =>
                              setFormData({
                                ...formData,
                                defaultDashboardId: value === "__none__" ? "" : value,
                              })
                            }
                          >
                            <SelectTrigger>
                              <SelectValue placeholder="Selecione um dashboard padrão" />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="__none__">Sem dashboard padrão</SelectItem>
                              {dashboards
                                .filter((d) => d.companyId === formData.companyId)
                                .map((dash) => (
                                  <SelectItem key={dash.id} value={dash.id}>
                                    {dash.name}
                                  </SelectItem>
                                ))}
                            </SelectContent>
                          </Select>
                          <p className="text-xs text-muted-foreground">
                            Selecione o dashboard que o usuário verá ao fazer login.
                          </p>
                        </div>
                      )}
                      {/* ------------------------------------------------ */}

                      {renderPermissionsBlock(false)}
                      {renderRlsBlock(false)}
                      <DialogFooter className="gap-2" data-rls-tour="user-save">
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => {
                        setShowCreateModal(false);
                        setSaving(false);
                      }}
                        >
                          Cancelar
                        </Button>
                        <Button type="submit" disabled={saving || rlsSyncing || rlsTourStep !== null}>
                          {saving ? (
                            <>
                              <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-current mr-2" />
                              Criando...
                            </>
                          ) : "Criar Usuário"}
                        </Button>
                      </DialogFooter>
                    </form>
                  </DialogContent>
                </Dialog>
                )}
                </div>
              </div>
            </CardHeader>
          </Card>

          {/* Users List */}
          <Card className="bg-card border border-primary/20 shadow-lg shadow-primary/5">
            <CardContent className="p-4">
              <div className="flex flex-wrap gap-3 items-center">
                <Input
                  placeholder="Buscar por nome, email ou empresa..."
                  value={searchQuery}
                  onChange={(e) => { setSearchQuery(e.target.value); usersPagination.setPage(1); }}
                  className="max-w-xs"
                />
                <Select value={companyFilter} onValueChange={(value) => { setCompanyFilter(value); usersPagination.setPage(1); }}>
                  <SelectTrigger className="w-[200px]">
                    <SelectValue placeholder="Todas as empresas" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Todas as empresas</SelectItem>
                    {companies.map((company) => (
                      <SelectItem key={company.id} value={company.id}>
                        {company.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select value={statusFilter} onValueChange={(value) => { setStatusFilter(value); usersPagination.setPage(1); }}>
                  <SelectTrigger className="w-[160px]">
                    <SelectValue placeholder="Todos os status" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Todos os status</SelectItem>
                    <SelectItem value="active">Autorizado</SelectItem>
                    <SelectItem value="inactive">Não autorizado</SelectItem>
                  </SelectContent>
                </Select>
                {(companyFilter !== "all" || statusFilter !== "all" || searchQuery) && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => { setCompanyFilter("all"); setStatusFilter("all"); setSearchQuery(""); usersPagination.setPage(1); }}
                    className="text-muted-foreground hover:text-foreground"
                  >
                    Limpar filtros
                  </Button>
                )}
              </div>
            </CardContent>
            <CardContent className="p-0">
              <Table containerClassName="max-h-[min(65vh,680px)] overflow-auto" containerAriaLabel="Lista de usuários">
                  <TableHeader className="[&_th]:sticky [&_th]:top-0 [&_th]:z-10 [&_th]:bg-card">
                    <TableRow>
                    <TableHead className="text-foreground/80 text-left">Usuário</TableHead>
                    <TableHead className="text-foreground/80 text-center">Empresa</TableHead>
                    <TableHead className="text-foreground/80 text-center">Papel</TableHead>
                    <TableHead className="text-foreground/80 text-center">Status</TableHead>
                    <TableHead className="text-foreground/80 text-center">Último Acesso</TableHead>
                    {isMasterAdmin && <TableHead className="text-foreground/80 text-center">Ações</TableHead>}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {visibleUsers.map((user) => (
                    <TableRow key={user.id}>
                      <TableCell className="text-left">
                        <div>
                          <div className="text-sm font-medium">
                            {user.displayName || "N/A"}
                          </div>
                          <div className="text-sm text-muted-foreground">
                            {user.email}
                          </div>
                        </div>
                      </TableCell>
                      <TableCell className="text-center">
                        <div>
                          <div className="text-sm font-medium">
                            {(() => {
                              const company = companies.find(
                                (c) => c.id === user.companyId
                              );
                              return company?.name || user.companyId || "N/A";
                            })()}
                          </div>
                        </div>
                      </TableCell>
                      <TableCell className="text-center">
                        <span
                          className={`inline-flex px-2 py-1 text-xs font-sans font-semibold rounded-full ${
                            user.role === "master_admin"
                              ? "bg-purple-400/15 text-purple-200"
                              : user.role === "admin"
                              ? "bg-blue-400/15 text-blue-200"
                              : "bg-muted text-muted-foreground"
                          }`}
                        >
                          {user.role === "master_admin" && "Master Admin"}
                          {user.role === "admin" && "Admin"}
                          {user.role === "user" && "Usuário"}
                        </span>
                      </TableCell>
                      <TableCell className="text-center">
                        <div className="flex items-center justify-center">
                          {user.authorized ? (
                            <span className="inline-flex items-center px-2 py-1 text-xs font-sans font-semibold rounded-full bg-green-400/15 text-green-300">
                              <Check className="w-3 h-3 mr-1" />
                              Autorizado
                            </span>
                          ) : (
                            <span className="inline-flex items-center px-2 py-1 text-xs font-sans font-semibold rounded-full bg-red-400/15 text-red-300">
                              <X className="w-3 h-3 mr-1" />
                              Não Autorizado
                            </span>
                          )}
                        </div>
                      </TableCell>
                      <TableCell className="text-center text-sm text-muted-foreground">
                        {user.lastLogin
                          ? new Date(
                              user.lastLogin.seconds * 1000
                            ).toLocaleDateString("pt-BR")
                          : "Nunca"}
                      </TableCell>
                      
                      {/* Botões */}
                      {isMasterAdmin && (
                        <TableCell className="text-center">
                          <div className="flex space-x-2 justify-center">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => handleOpenEdit(user)}
                          >
                            <Edit className="w-4 h-4" />
                          </Button>
                          <Button
                            size="sm"
                            variant="destructive"
                            onClick={() => openConfirm(user, "delete")}
                            disabled={user.id === currentUserUid}
                          >
                            <Trash2 className="w-4 h-4" />
                          </Button>
                        </div>
                      </TableCell>
                      )}
                      {/* Fim */}

                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
            <AdminTablePagination label="usuários" page={usersPage} pageSize={usersSource.pageSize} totalItems={usersTotal} totalPages={usersPages} onPageChange={changeUsersPage} pending={usersSource.loadingPage} />
          </Card>
        </div>
      </main>

      {isMasterAdmin && <RlsGuidedTour page="users" step={rlsTourStep} onStepChange={changeRlsTourStep} onClose={closeRlsTour} />}

      {/* Edit User Modal */}
      <Dialog open={showEditModal} onOpenChange={setShowEditModal}>
        <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto bg-card border border-primary/20">
          <DialogHeader>
            <DialogTitle>Editar Usuário</DialogTitle>
            <DialogDescription>{editingUser?.email}</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveEdit} className="space-y-6 py-4">
            <div className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="edit-displayName">Nome de Exibição</Label>
                <Input
                  id="edit-displayName"
                  value={editFormData.displayName}
                  onChange={(e) =>
                    setEditFormData({
                      ...editFormData,
                      displayName: e.target.value,
                    })
                  }
                  placeholder="João Silva"
                  disabled={editingUser?.role === "master_admin"}
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="edit-companyId">Empresa (CompanyId)</Label>
                <Input
                  id="edit-companyId"
                  list="companies-list-edit"
                  value={editFormData.companyId}
                  onChange={(e) =>
                    setEditFormData({
                      ...editFormData,
                      companyId: e.target.value,
                    })
                  }
                  placeholder="ID da empresa (companies)"
                  disabled={editingUser?.role === "master_admin"}
                />
                <datalist id="companies-list-edit">
                  {companies.map((company) => (
                    <option key={company.id} value={company.id}>
                      {company.name}
                    </option>
                  ))}
                </datalist>
              </div>
              {/* Dashboard Padrão - Obrigatório para usuários normais */}
              {editingUser?.role !== "master_admin" && editFormData.companyId && (
                <div className="space-y-2">
                  <Label htmlFor="edit-defaultDashboardId">Dashboard Padrão</Label>
                  <Select
                    value={editFormData.defaultDashboardId || "__none__"}
                    onValueChange={(value) =>
                      setEditFormData({ ...editFormData, defaultDashboardId: value === "__none__" ? "" : value })
                    }
                  >
                    <SelectTrigger id="edit-defaultDashboardId">
                      <SelectValue placeholder="Selecione um dashboard padrão" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__none__">Sem dashboard padrão</SelectItem>
                      {dashboards
                        .filter((d) => d.companyId === editFormData.companyId)
                        .map((dash) => (
                          <SelectItem key={dash.id} value={dash.id}>
                            {dash.name}
                          </SelectItem>
                        ))}
                    </SelectContent>
                  </Select>
                  <p className="text-xs text-muted-foreground">
                    Dashboard que o usuário verá ao fazer login.
                  </p>
                </div>
              )}

              {editingUser?.role === "master_admin" ? (
                <div className="space-y-1">
                  <Label htmlFor="edit-role">Papel</Label>
                  <p className="text-sm font-medium">
                    Master Admin{" "}
                    <span className="text-xs text-muted-foreground">
                      (não editável pela interface)
                    </span>
                  </p>
                </div>
              ) : (
                <div className="space-y-2">
                  <Label htmlFor="edit-role">Papel</Label>
                  <Select
                    value={editFormData.role}
                    onValueChange={(value: "user" | "admin") =>
                      setEditFormData({ ...editFormData, role: value })
                    }
                  >
                    <SelectTrigger id="edit-role">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="user">Usuário</SelectItem>
                      <SelectItem value="admin">Admin</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              )}

              {editingUser?.role !== "master_admin" && (
                <div className="flex items-center space-x-2">
                  <Checkbox
                    id="edit-authorized"
                    checked={editFormData.authorized}
                    onCheckedChange={(checked) =>
                      setEditFormData({
                        ...editFormData,
                        authorized: !!checked,
                      })
                    }
                  />
                  <Label
                    htmlFor="edit-authorized"
                    className="cursor-pointer text-sm font-medium"
                  >
                    Usuário autorizado
                  </Label>
                </div>
                )}
              {renderPermissionsBlock(true)}
              {renderRlsBlock(true)}
              <div className="space-y-2 pt-2 border-t">
                <Label className="flex items-center">
                  <Mail className="w-4 h-4 mr-2" /> Ações de Email
                </Label>
                <Button
                  type="button"
                  variant="secondary"
                  className="w-full"
                  onClick={() =>
                    editingUser && openConfirm(editingUser, "passwordReset")
                  }
                >
                  Enviar Link para Redefinir Senha
                </Button>
              </div>
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setShowEditModal(false)}
              >
                Fechar
              </Button>
              <Button type="submit" disabled={saving || rlsSyncing}>
                {saving ? (
                  <>
                    <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-current mr-2" />
                    Salvando...
                  </>
                ) : "Salvar alterações"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {confirmMode === "delete" && (
        <ConfirmationDialog
          open={confirmOpen}
          onOpenChange={setConfirmOpen}
          title="Confirmar exclusão"
          description="Esta ação é irreversível e removerá o usuário da autenticação e do banco de dados."
          itemName={targetUser?.email || ""}
          confirmLabel="Excluir"
          onConfirm={() => handleConfirmAction()}
        />
      )}

      {confirmMode === "passwordReset" && (
        <ConfirmationDialog
          open={confirmOpen}
          onOpenChange={setConfirmOpen}
          title="Confirmar envio de email"
          description={`Tem certeza que deseja enviar um link de redefinição de senha para ${targetUser?.email}?`}
          itemName=""
          confirmLabel="Confirmar"
          onConfirm={handleConfirmAction}
          requireTyping={false}
        />
      )}
    </ProtectedRoute>
  );
}
