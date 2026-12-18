"use client";

import { BrandTableSkeleton } from "@/components/brand/BrandTableSkeleton";
import { AdminTablePagination } from "@/components/admin/AdminTablePagination";
import { RlsGuidedTour } from "@/components/admin/RlsGuidedTour";
import { usePaginatedItems } from "@/hooks/usePaginatedItems";
import { useFirestorePagedCollection } from "@/hooks/useFirestorePagedCollection";

import { useEffect, useState, useMemo, useRef } from "react";
import { useRouter } from "next/navigation";
import { ProtectedRoute } from "@/components/auth/ProtectedRoute";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { ConfirmationDialog } from "@/components/ui/confirmation-dialog";
import { fetchAdminRecords, mutateAdminRecord } from "@/lib/admin-records-client";
import { Plus, Edit, Trash2, CircleHelp } from "lucide-react";
import { toast } from "sonner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useAuth } from "@/contexts/AuthContext";
import { DEFAULT_DASHBOARD_DISPLAY_MODE, resolveDashboardDisplayMode, type DashboardDisplayMode } from "@/lib/powerbi-display-mode";
import { DEFAULT_FRAME_COLOR, DEFAULT_FRAME_WIDTH, resolveFrameColor, resolveFrameWidth } from "@/lib/powerbi-frame";
import { validPowerBiRlsRoles } from "@/lib/powerbi-rls";

const parseRlsRoles = (value: string) => value.split(",").map((role) => role.trim()).filter(Boolean);
type RlsMode = "none" | "static" | "dynamic";

interface Company {
  id: string;
  name: string;
}

interface Dashboard {
  id: string;
  name: string;
  description?: string;
  companyId: string;
  pbiReportId: string;
  active: boolean;
  isDefault: boolean;
  displayMode: DashboardDisplayMode;
  frameColor: string;
  frameWidth: number;
  rlsRoles: string[];
  rlsMode: RlsMode;
}

export default function DashboardsManagementPage() {
  const { isMasterAdmin, isAdmin, userData, sessionReady } = useAuth();
  const router = useRouter();
  const canWriteDashboards = isMasterAdmin || (isAdmin && userData?.permissions?.canEdit);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [rlsTourStep, setRlsTourStep] = useState<number | null>(null);
  const originalTourMode = useRef<RlsMode>("none");
  const [editingDashboard, setEditingDashboard] = useState<Dashboard | null>(null);
  const [showEditModal, setShowEditModal] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmMode, setConfirmMode] = useState<"toggleActive" | "delete" | null>(null);
  const [targetDashboard, setTargetDashboard] = useState<Dashboard | null>(null);

  // Filter state
  const [companyFilter, setCompanyFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [searchQuery, setSearchQuery] = useState("");
  const filtersActive = companyFilter !== "all" || statusFilter !== "all" || searchQuery.trim() !== "";
  const dashboardsSource = useFirestorePagedCollection("dashboards", "name", "asc", filtersActive, {
    enabled: isAdmin && sessionReady, remoteWhen: userData?.role === "admin" && userData.permissions?.adminCompanyAccess === "assigned",
  });
  const dashboards = useMemo(() => dashboardsSource.documents.map((entry) => {
    const data = entry.data() as Partial<Dashboard>;
    return {
      id: entry.id,
      name: data.name ?? entry.id,
      description: data.description,
      companyId: data.companyId ?? "",
      pbiReportId: data.pbiReportId ?? "",
      active: data.active ?? true,
      isDefault: data.isDefault ?? false,
      displayMode: resolveDashboardDisplayMode(data.displayMode),
      frameColor: resolveFrameColor(data.frameColor),
      frameWidth: resolveFrameWidth(data.frameWidth),
      rlsRoles: Array.isArray(data.rlsRoles) ? data.rlsRoles : [],
      rlsMode: data.rlsMode ?? (Array.isArray(data.rlsRoles) && data.rlsRoles.length ? "static" : "none"),
    } as Dashboard;
  }), [dashboardsSource.documents]);
  const loading = dashboardsSource.loading;

  const [formData, setFormData] = useState({
    name: "",
    companyId: "",
    pbiReportId: "",
    description: "",
    active: true,
    isDefault: false,
    displayMode: DEFAULT_DASHBOARD_DISPLAY_MODE,
    frameColor: DEFAULT_FRAME_COLOR,
    frameWidth: DEFAULT_FRAME_WIDTH,
    rlsRolesText: "",
    rlsMode: "none" as RlsMode,
  });

  // TRAVA DE SEGURANÇA COM REDIRECIONAMENTO: 
  // Se os dados do usuário já carregaram e ele é apenas "user", manda para o dashboard
  useEffect(() => {
    if (userData && !isAdmin && !isMasterAdmin) {
      router.replace("/unauthorized");
    }
  }, [userData, isAdmin, isMasterAdmin, router]);

  useEffect(() => {
    if (!sessionReady || !isMasterAdmin) return;
    const params = new URLSearchParams(window.location.search);
    const step = Number(params.get("rlsTour"));
    if (!params.has("rlsTour") || !Number.isInteger(step) || step < 0 || step > 3) return;
    const timer = window.setTimeout(() => {
      setShowEditModal(false);
      setShowCreateModal(step > 0);
      setFormData((previous) => ({ ...previous, rlsMode: step === 2 ? "static" : step === 3 ? "dynamic" : "none" }));
      setRlsTourStep(step);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [sessionReady, isMasterAdmin]);

  const changeRlsTourStep = (step: number) => {
    setShowEditModal(false);
    setShowCreateModal(step > 0);
    setFormData((previous) => ({ ...previous, rlsMode: step === 2 ? "static" : step === 3 ? "dynamic" : originalTourMode.current }));
    setRlsTourStep(step);
  };

  const closeRlsTour = () => {
    setRlsTourStep(null);
    setShowCreateModal(false);
    setFormData((previous) => ({ ...previous, rlsMode: originalTourMode.current }));
    const url = new URL(window.location.href);
    url.searchParams.delete("rlsTour");
    window.history.replaceState(null, "", url.pathname + url.search + url.hash);
  };

  async function readCompanies(): Promise<Company[]> {
    return fetchAdminRecords<Company>("companies", "dashboard");
  }

  async function fetchCompanies() {
    try {
      setCompanies(await readCompanies());
    } catch (error) {
      console.error("Erro ao buscar empresas:", error);
      toast.error("Erro ao buscar empresas.");
    }
  }

  useEffect(() => {
    if (!sessionReady || !isAdmin) return;
    void readCompanies().then(setCompanies).catch((error) => {
      console.error("Erro ao buscar empresas:", error);
      toast.error("Erro ao buscar empresas.");
    });
  }, [sessionReady, isAdmin]);

  const fetchCompaniesAndDashboards = async () => {
    await Promise.all([fetchCompanies(), dashboardsSource.refresh()]);
  };

  const handleCreateDashboard = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!formData.name || !formData.companyId || !formData.pbiReportId) {
      toast.error("Nome, empresa e ReportId são obrigatórios.");
      return;
    }
    const rlsRoles = formData.rlsMode === "static" ? parseRlsRoles(formData.rlsRolesText) : [];
    if (!validPowerBiRlsRoles(rlsRoles) || (formData.rlsMode === "static" && !rlsRoles.length)) {
      toast.error("Revise os nomes das funções RLS; use nomes únicos separados por vírgula.");
      return;
    }

    try {
      const companyExists = companies.some(
        (c) => c.id === formData.companyId
      );
      if (!companyExists) {
        toast.error("Empresa selecionada não existe.");
        return;
      }

      await mutateAdminRecord("dashboards", "POST", { data: {
        name: formData.name,
        companyId: formData.companyId,
        pbiReportId: formData.pbiReportId,
        description: formData.description || null,
        active: formData.active,
        isDefault: formData.isDefault,
        displayMode: formData.displayMode,
        frameColor: formData.frameColor,
        frameWidth: formData.frameWidth,
        ...(isMasterAdmin ? { rlsMode: formData.rlsMode, rlsRoles } : {}),
      } });

      toast.success("Dashboard criado com sucesso.");
      setShowCreateModal(false);
      setFormData({
        name: "",
        companyId: "",
        pbiReportId: "",
        description: "",
        active: true,
        isDefault: false,
        displayMode: DEFAULT_DASHBOARD_DISPLAY_MODE,
        frameColor: DEFAULT_FRAME_COLOR,
        frameWidth: DEFAULT_FRAME_WIDTH,
        rlsRolesText: "",
        rlsMode: "none" as RlsMode,
      });
      await fetchCompaniesAndDashboards();
    } catch (error) {
      console.error("Erro ao criar dashboard:", error);
      toast.error("Erro ao criar dashboard.");
    }
  };

  const [editFormData, setEditFormData] = useState({
    name: "",
    companyId: "",
    pbiReportId: "",
    description: "",
    active: true,
    isDefault: false,
    displayMode: DEFAULT_DASHBOARD_DISPLAY_MODE,
    frameColor: DEFAULT_FRAME_COLOR,
    frameWidth: DEFAULT_FRAME_WIDTH,
    rlsRolesText: "",
    rlsMode: "none" as RlsMode,
  });

  const handleOpenEdit = (dashboard: Dashboard) => {
    setEditingDashboard(dashboard);
    setEditFormData({
      name: dashboard.name,
      companyId: dashboard.companyId,
      pbiReportId: dashboard.pbiReportId,
      description: dashboard.description ?? "",
      active: dashboard.active,
      isDefault: dashboard.isDefault,
      displayMode: dashboard.displayMode,
      frameColor: dashboard.frameColor,
      frameWidth: dashboard.frameWidth,
      rlsRolesText: dashboard.rlsRoles.join(", "),
      rlsMode: dashboard.rlsMode,
    });
    setShowEditModal(true);
  };

  const handleUpdateDashboard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingDashboard) return;
    const rlsRoles = editFormData.rlsMode === "static" ? parseRlsRoles(editFormData.rlsRolesText) : [];
    if (!validPowerBiRlsRoles(rlsRoles) || (editFormData.rlsMode === "static" && !rlsRoles.length)) {
      toast.error("Revise os nomes das funções RLS; use nomes únicos separados por vírgula.");
      return;
    }

    try {
      await mutateAdminRecord("dashboards", "PATCH", { id: editingDashboard.id, data: {
        name: editFormData.name,
        companyId: editFormData.companyId,
        pbiReportId: editFormData.pbiReportId,
        description: editFormData.description || null,
        active: editFormData.active,
        isDefault: editFormData.isDefault,
        displayMode: editFormData.displayMode,
        frameColor: editFormData.frameColor,
        frameWidth: editFormData.frameWidth,
        ...(isMasterAdmin ? { rlsMode: editFormData.rlsMode, rlsRoles } : {}),
      } });
      toast.success("Dashboard atualizado com sucesso.");
      setShowEditModal(false);
      setEditingDashboard(null);
      await fetchCompaniesAndDashboards();
    } catch (error) {
      console.error("Erro ao atualizar dashboard:", error);
      toast.error("Erro ao atualizar dashboard.");
    }
  };

  const handleToggleActive = async (dashboard: Dashboard) => {
    try {
      await mutateAdminRecord("dashboards", "PATCH", { id: dashboard.id, data: {
        active: !dashboard.active,
      } });
      await fetchCompaniesAndDashboards();
    } catch (error) {
      console.error("Erro ao atualizar status do dashboard:", error);
      toast.error("Erro ao atualizar status do dashboard.");
    }
  };

  const handleDeleteDashboard = async (dashboard: Dashboard) => {
    try {
      await mutateAdminRecord("dashboards", "DELETE", { id: dashboard.id });
      toast.success("Dashboard excluído com sucesso.");
      await fetchCompaniesAndDashboards();
    } catch (error) {
      console.error("Erro ao excluir dashboard:", error);
      toast.error("Erro ao excluir dashboard.");
    }
  };

  const openConfirm = (dashboard: Dashboard, mode: "toggleActive" | "delete") => {
    setTargetDashboard(dashboard);
    setConfirmMode(mode);
    setConfirmOpen(true);
  };

  const handleConfirmAction = async () => {
    if (!targetDashboard || !confirmMode) return;
    if (confirmMode === "toggleActive") {
      await handleToggleActive(targetDashboard);
    } else if (confirmMode === "delete") {
      await handleDeleteDashboard(targetDashboard);
    }
    setConfirmOpen(false);
    setConfirmMode(null);
    setTargetDashboard(null);
  };

  const filteredDashboards = useMemo(() => {
    return dashboards.filter((dashboard) => {
      if (companyFilter !== "all" && dashboard.companyId !== companyFilter) return false;
      if (statusFilter === "active" && !dashboard.active) return false;
      if (statusFilter === "inactive" && dashboard.active) return false;
      if (searchQuery) {
        const q = searchQuery.toLowerCase();
        const matchName = dashboard.name?.toLowerCase().includes(q);
        const matchDesc = dashboard.description?.toLowerCase().includes(q);
        const company = companies.find((c) => c.id === dashboard.companyId);
        const matchCompany = company?.name?.toLowerCase().includes(q);
        if (!matchName && !matchDesc && !matchCompany) return false;
      }
      return true;
    });
  }, [dashboards, companyFilter, statusFilter, searchQuery, companies]);
  const dashboardsPagination = usePaginatedItems(filteredDashboards);
  const visibleDashboards = filtersActive
    ? dashboardsPagination.pageItems
    : dashboards.slice((dashboardsSource.page - 1) * dashboardsSource.pageSize, dashboardsSource.page * dashboardsSource.pageSize);
  const dashboardsTotal = filtersActive ? filteredDashboards.length : dashboardsSource.totalItems;
  const dashboardsPage = filtersActive ? dashboardsPagination.page : dashboardsSource.page;
  const dashboardsPages = filtersActive ? dashboardsPagination.totalPages : dashboardsSource.totalPages;
  const changeDashboardsPage = filtersActive ? dashboardsPagination.setPage : dashboardsSource.goToPage;

  if (loading && dashboards.length === 0) {
    return (
      <ProtectedRoute requireAdmin>
        <BrandTableSkeleton label="Carregando dashboards" />
      </ProtectedRoute>
    );
  }

  // Enquanto avalia e redireciona, não renderiza a página administrativa
  if (userData && !isAdmin && !isMasterAdmin) {
    return null; 
  }

  return (
    <ProtectedRoute requireAdmin>
      <main className="brand-page brand-management-page w-full px-4 pt-24 pb-12 md:px-8 md:pt-28">
        <div className="w-full space-y-6">
          <Card className="brand-management-header" data-rls-tour="dashboard-header">
            <CardHeader>
              <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="brand-admin-section-kicker">ADMINISTRAÇÃO</p>
                  <h1 className="brand-management-title">Dashboards</h1>
                  <CardDescription className="text-muted-foreground">
                    Cadastre e gerencie dashboards associados aos workspaces das empresas.
                  </CardDescription>
                </div>

                {/* Modal - Criação Dashboard */}
                {/* Só Master Admin ou Admin com permissão podem criar dashboards */}
                <div className="flex flex-wrap items-center gap-2">
                {isMasterAdmin && <Button type="button" variant="outline" onClick={() => { originalTourMode.current = formData.rlsMode; changeRlsTourStep(0); }} aria-haspopup="dialog">
                  <CircleHelp className="mr-2 size-4" /> Guia de RLS
                </Button>}
                {canWriteDashboards && (
                <Dialog modal={rlsTourStep === null} open={showCreateModal} onOpenChange={(open) => { setShowCreateModal(open); if (!open && rlsTourStep !== null) closeRlsTour(); }}>
                  <DialogTrigger asChild>
                    <Button className="bg-primary text-primary-foreground hover:bg-primary/90">
                      <Plus className="w-4 h-4 mr-2" />
                      Novo Dashboard
                    </Button>
                  </DialogTrigger>
                  <DialogContent
                    className="max-h-[90dvh] overflow-y-auto sm:max-w-md bg-card border border-primary/20"
                    onInteractOutside={(event) => { if (rlsTourStep !== null) event.preventDefault(); }}
                  >
                    <DialogHeader>
                      <DialogTitle>Criar Novo Dashboard</DialogTitle>
                      <DialogDescription>
                        Preencha os dados para adicionar um novo dashboard ao portal.
                      </DialogDescription>
                    </DialogHeader>
                    <form onSubmit={handleCreateDashboard} className="space-y-4">
                      <div className="space-y-2">
                        <Label htmlFor="name">Nome do Dashboard *</Label>
                        <Input
                          id="name"
                          value={formData.name}
                          onChange={(e) =>
                            setFormData({ ...formData, name: e.target.value })
                          }
                          required
                          placeholder="Vendas Mensais"
                        />
                      </div>

                      <div className="space-y-2">
                        <Label htmlFor="companyId">Empresa (companyId) *</Label>
                        <Input
                          id="companyId"
                          list="companies-list"
                          value={formData.companyId}
                          onChange={(e) =>
                            setFormData({ ...formData, companyId: e.target.value })
                          }
                          placeholder="ID da empresa (companies)"
                          required
                        />
                        <datalist id="companies-list">
                          {companies.map((company) => (
                            <option key={company.id} value={company.id}>
                              {company.name}
                            </option>
                          ))}
                        </datalist>
                      </div>

                      <div className="space-y-2" data-rls-tour="dashboard-report">
                        <Label htmlFor="pbiReportId">ReportId *</Label>
                        <Input
                          id="pbiReportId"
                          value={formData.pbiReportId}
                          onChange={(e) =>
                            setFormData({ ...formData, pbiReportId: e.target.value })
                          }
                          required
                          placeholder="GUID do report no Power BI"
                        />
                      </div>

                      <div className="space-y-2">
                        <Label htmlFor="description">Descrição</Label>
                        <Input
                          id="description"
                          value={formData.description}
                          onChange={(e) =>
                            setFormData({ ...formData, description: e.target.value })
                          }
                          placeholder="Descrição opcional do dashboard"
                        />
                      </div>

                      <div className="space-y-2">
                        <Label htmlFor="displayMode">Exibição do relatório</Label>
                        <Select value={formData.displayMode} onValueChange={(value: DashboardDisplayMode) => setFormData({ ...formData, displayMode: value })}>
                          <SelectTrigger id="displayMode"><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="fillViewport">Preencher a tela (padrão)</SelectItem>
                            <SelectItem value="fitWidth">Tamanho original do Power BI</SelectItem>
                          </SelectContent>
                        </Select>
                        <p className="text-xs text-muted-foreground">Vale para todas as páginas. Páginas altas mantêm a rolagem do Power BI.</p>
                      </div>

                      {isMasterAdmin && <div className="space-y-2" data-rls-tour="dashboard-mode">
                        <Label htmlFor="rlsMode">Acesso aos dados do Power BI</Label>
                        <Select value={formData.rlsMode} onValueChange={(value: RlsMode) => setFormData({ ...formData, rlsMode: value })}>
                          <SelectTrigger id="rlsMode"><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="none">Sem RLS</SelectItem>
                            <SelectItem value="dynamic">Filtros por usuário (Turno e CD)</SelectItem>
                            <SelectItem value="static">Funções fixas do modelo</SelectItem>
                          </SelectContent>
                        </Select>
                        {formData.rlsMode === "dynamic" && <p className="text-xs text-muted-foreground">
                          Prepare no modelo Power BI a função PortalAcesso. Turnos e CDs permitidos serão escolhidos apenas no cadastro de cada usuário.
                        </p>}
                        {formData.rlsMode === "static" && <>
                          <Input aria-label="Funções RLS" value={formData.rlsRolesText}
                            onChange={(e) => setFormData({ ...formData, rlsRolesText: e.target.value })}
                            placeholder="TodosOsDados, SomenteCDSudeste" />
                          <p className="text-xs text-muted-foreground">Use os nomes exatos das funções do modelo, separados por vírgula.</p>
                        </>}
                      </div>}

                      <div className="grid grid-cols-[minmax(0,1fr)_7rem] gap-3">
                        <div className="space-y-2">
                          <Label htmlFor="frameColor">Cor do fundo e das laterais</Label>
                          <div className="flex gap-2">
                            <Input type="color" aria-label="Escolher cor" value={resolveFrameColor(formData.frameColor)} onChange={(e) => setFormData({ ...formData, frameColor: e.target.value })} className="w-12 shrink-0 p-1" />
                            <Input id="frameColor" value={formData.frameColor} maxLength={7} pattern="#[0-9a-fA-F]{6}" onChange={(e) => setFormData({ ...formData, frameColor: e.target.value })} />
                          </div>
                        </div>
                        <div className="space-y-2">
                          <Label htmlFor="frameWidth">Largura (px)</Label>
                          <Input id="frameWidth" type="number" min={0} max={48} step={1} value={formData.frameWidth} onChange={(e) => setFormData({ ...formData, frameWidth: Number(e.target.value) })} />
                        </div>
                      </div>

                      <div className="flex items-center space-x-2">
                        <Checkbox
                          id="active"
                          checked={formData.active}
                          onCheckedChange={(checked) =>
                            setFormData({ ...formData, active: !!checked })
                          }
                        />
                        <Label
                          htmlFor="active"
                          className="cursor-pointer text-sm font-medium"
                        >
                          Dashboard ativo
                        </Label>
                      </div>

                      <div className="flex items-center space-x-2">
                        <Checkbox
                          id="isDefault"
                          checked={formData.isDefault}
                          onCheckedChange={(checked) =>
                            setFormData({ ...formData, isDefault: !!checked })
                          }
                        />
                        <Label
                          htmlFor="isDefault"
                          className="cursor-pointer text-sm font-medium"
                        >
                          Dashboard padrão da empresa
                        </Label>
                      </div>

                      <DialogFooter className="gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => setShowCreateModal(false)}
                        >
                          Cancelar
                        </Button>
                        <Button type="submit" disabled={rlsTourStep !== null}>Criar Dashboard</Button>
                      </DialogFooter>
                    </form>
                  </DialogContent>
                </Dialog>
                )}
                </div>
                {/* Fim */}

              </div>
            </CardHeader>
          </Card>

          <Card className="bg-card border border-border">
            <CardHeader>
              <CardTitle className="text-foreground">Dashboards Cadastrados</CardTitle>
            </CardHeader>
            <CardContent className="p-4">
              <div className="flex flex-wrap gap-3 items-center">
                <Input
                  placeholder="Buscar por nome, descrição ou empresa..."
                  value={searchQuery}
                  onChange={(e) => { setSearchQuery(e.target.value); dashboardsPagination.setPage(1); }}
                  className="max-w-xs"
                />
                <Select value={companyFilter} onValueChange={(value) => { setCompanyFilter(value); dashboardsPagination.setPage(1); }}>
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
                <Select value={statusFilter} onValueChange={(value) => { setStatusFilter(value); dashboardsPagination.setPage(1); }}>
                  <SelectTrigger className="w-[160px]">
                    <SelectValue placeholder="Todos os status" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Todos os status</SelectItem>
                    <SelectItem value="active">Ativo</SelectItem>
                    <SelectItem value="inactive">Inativo</SelectItem>
                  </SelectContent>
                </Select>
                {(companyFilter !== "all" || statusFilter !== "all" || searchQuery) && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => { setCompanyFilter("all"); setStatusFilter("all"); setSearchQuery(""); dashboardsPagination.setPage(1); }}
                    className="text-muted-foreground hover:text-foreground"
                  >
                    Limpar filtros
                  </Button>
                )}
              </div>
            </CardContent>
            <CardContent className="p-0">
              {dashboardsTotal === 0 && !loading ? (
                <p className="p-4 text-sm text-muted-foreground">
                  Nenhum dashboard cadastrado até o momento.
                </p>
              ) : (
                <Table containerClassName="max-h-[min(65vh,680px)] overflow-auto" containerAriaLabel="Lista de dashboards">
                  <TableHeader className="[&_th]:sticky [&_th]:top-0 [&_th]:z-10 [&_th]:bg-card">
                    <TableRow>
                      <TableHead className="text-foreground/80 text-left">Dashboard</TableHead>
                      <TableHead className="text-foreground/80 text-center">Empresa</TableHead>
                      <TableHead className="text-foreground/80 text-center">CompanyId</TableHead>
                      <TableHead className="text-foreground/80 text-center">ReportId</TableHead>
                      <TableHead className="text-foreground/80 text-center">Status</TableHead>
                      {canWriteDashboards && <TableHead className="text-foreground/80 text-center w-[160px]">Ações</TableHead>}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {visibleDashboards.map((dashboard) => {
                      const company = companies.find(
                        (c) => c.id === dashboard.companyId
                      );
                      return (
                        <TableRow key={dashboard.id}>
                          <TableCell className="text-left">
                            <div>
                              <p className="font-medium">{dashboard.name}</p>
                              {dashboard.description && (
                                <p className="text-xs text-muted-foreground">
                                  {dashboard.description}
                                </p>
                              )}
                            </div>
                          </TableCell>
                          <TableCell className="text-center">
                            <span className="text-sm">
                              {company ? company.name : "—"}
                            </span>
                          </TableCell>
                          <TableCell className="text-center">
                            <span className="text-xs font-mono">
                              {dashboard.companyId}
                            </span>
                          </TableCell>
                          <TableCell className="text-center">
                            <span className="text-xs font-mono">
                              {dashboard.pbiReportId}
                            </span>
                          </TableCell>
                          <TableCell className="text-center">
                            <div className="flex flex-col text-xs text-muted-foreground items-center">
                              <span>{dashboard.active ? "Ativo" : "Inativo"}</span>
                              {dashboard.isDefault && (
                                <span className="mt-1 rounded-full bg-primary/10 px-2 py-0.5 text-[10px] text-primary w-fit">
                                  Padrão
                                </span>
                              )}
                            </div>
                          </TableCell>

                          {/* Botões */}
                          {/* Botões visíveis apenas para quem tem permissão de escrita */}
                          {canWriteDashboards && (
                          <TableCell className="text-center">
                            <div className="flex gap-2 justify-center">
                              <Button
                                size="sm"
                                variant="outline"
                                type="button"
                                onClick={() => handleOpenEdit(dashboard)}
                              >
                                <Edit className="h-4 w-4" />
                              </Button>
                              <Button
                                size="sm"
                                variant="destructive"
                                type="button"
                                onClick={() => openConfirm(dashboard, "delete")}
                              >
                                <Trash2 className="h-4 w-4" />
                              </Button>
                            </div>
                          </TableCell>
                          )}
                          {/* Fim */}

                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              )}
            </CardContent>
            {dashboardsTotal > 0 && <AdminTablePagination label="dashboards" page={dashboardsPage} pageSize={dashboardsSource.pageSize} totalItems={dashboardsTotal} totalPages={dashboardsPages} onPageChange={changeDashboardsPage} pending={dashboardsSource.loadingPage} />}
          </Card>
        </div>
      </main>

      {/* Modal de edição de dashboard */}
      <Dialog open={showEditModal} onOpenChange={setShowEditModal}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md bg-card border border-primary/20">
          <DialogHeader>
            <DialogTitle>Editar Dashboard</DialogTitle>
            <DialogDescription>
              Atualize as informações do dashboard.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleUpdateDashboard} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="edit-name">Nome do Dashboard *</Label>
              <Input
                id="edit-name"
                value={editFormData.name}
                onChange={(e) =>
                  setEditFormData({ ...editFormData, name: e.target.value })
                }
                required
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="edit-companyId">Empresa (companyId) *</Label>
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
                required
              />
              <datalist id="companies-list-edit">
                {companies.map((company) => (
                  <option key={company.id} value={company.id}>
                    {company.name}
                  </option>
                ))}
              </datalist>
            </div>

            <div className="space-y-2">
              <Label htmlFor="edit-pbiReportId">ReportId *</Label>
              <Input
                id="edit-pbiReportId"
                value={editFormData.pbiReportId}
                onChange={(e) =>
                  setEditFormData({
                    ...editFormData,
                    pbiReportId: e.target.value,
                  })
                }
                required
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="edit-description">Descrição</Label>
              <Input
                id="edit-description"
                value={editFormData.description}
                onChange={(e) =>
                  setEditFormData({
                    ...editFormData,
                    description: e.target.value,
                  })
                }
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="edit-displayMode">Exibição do relatório</Label>
              <Select value={editFormData.displayMode} onValueChange={(value: DashboardDisplayMode) => setEditFormData({ ...editFormData, displayMode: value })}>
                <SelectTrigger id="edit-displayMode"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="fillViewport">Preencher a tela (padrão)</SelectItem>
                  <SelectItem value="fitWidth">Tamanho original do Power BI</SelectItem>
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">Vale para todas as páginas deste dashboard. Páginas altas conservam a rolagem do Power BI.</p>
            </div>

            {isMasterAdmin && <div className="space-y-2">
              <Label htmlFor="edit-rlsMode">Acesso aos dados do Power BI</Label>
              <Select value={editFormData.rlsMode} onValueChange={(value: RlsMode) => setEditFormData({ ...editFormData, rlsMode: value })}>
                <SelectTrigger id="edit-rlsMode"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Sem RLS</SelectItem>
                  <SelectItem value="dynamic">Filtros por usuário (Turno e CD)</SelectItem>
                  <SelectItem value="static">Funções fixas do modelo</SelectItem>
                </SelectContent>
              </Select>
              {editFormData.rlsMode === "dynamic" && <p className="text-xs text-muted-foreground">
                O modelo deve conter a função PortalAcesso. Configure os valores de cada usuário no cadastro dele; sem valores o acesso será negado.
              </p>}
              {editFormData.rlsMode === "static" && <>
                <Input aria-label="Funções RLS" value={editFormData.rlsRolesText}
                  onChange={(e) => setEditFormData({ ...editFormData, rlsRolesText: e.target.value })}
                  placeholder="TodosOsDados, SomenteCDSudeste" />
                <p className="text-xs text-muted-foreground">Use os nomes exatos das funções do modelo, separados por vírgula.</p>
              </>}
            </div>}

            <div className="grid grid-cols-[minmax(0,1fr)_7rem] gap-3">
              <div className="space-y-2">
                <Label htmlFor="edit-frameColor">Cor do fundo e das laterais</Label>
                <div className="flex gap-2">
                  <Input type="color" aria-label="Escolher cor" value={resolveFrameColor(editFormData.frameColor)} onChange={(e) => setEditFormData({ ...editFormData, frameColor: e.target.value })} className="w-12 shrink-0 p-1" />
                  <Input id="edit-frameColor" value={editFormData.frameColor} maxLength={7} pattern="#[0-9a-fA-F]{6}" onChange={(e) => setEditFormData({ ...editFormData, frameColor: e.target.value })} />
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="edit-frameWidth">Largura (px)</Label>
                <Input id="edit-frameWidth" type="number" min={0} max={48} step={1} value={editFormData.frameWidth} onChange={(e) => setEditFormData({ ...editFormData, frameWidth: Number(e.target.value) })} />
              </div>
            </div>

            <div className="flex items-center space-x-2">
              <Checkbox
                id="edit-active"
                checked={editFormData.active}
                onCheckedChange={(checked) =>
                  setEditFormData({ ...editFormData, active: !!checked })
                }
              />
              <Label
                htmlFor="edit-active"
                className="cursor-pointer text-sm font-medium"
              >
                Dashboard ativo
              </Label>
            </div>

            <div className="flex items-center space-x-2">
              <Checkbox
                id="edit-isDefault"
                checked={editFormData.isDefault}
                onCheckedChange={(checked) =>
                  setEditFormData({ ...editFormData, isDefault: !!checked })
                }
              />
              <Label
                htmlFor="edit-isDefault"
                className="cursor-pointer text-sm font-medium"
              >
                Dashboard padrão da empresa
              </Label>
            </div>

            <DialogFooter className="gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setShowEditModal(false)}
              >
                Cancelar
              </Button>
              <Button type="submit">Salvar Alterações</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {isMasterAdmin && <RlsGuidedTour page="dashboards" step={rlsTourStep} onStepChange={changeRlsTourStep} onClose={closeRlsTour} />}

      {confirmMode === "delete" && (
        <ConfirmationDialog
          open={confirmOpen}
          onOpenChange={setConfirmOpen}
          title="Confirmar exclusão"
          description="Esta ação é irreversível."
          itemName={targetDashboard?.name || ""}
          confirmLabel="Excluir"
          onConfirm={() => handleConfirmAction()}
        />
      )}

      {confirmMode !== "delete" && (
        <ConfirmationDialog
          open={confirmOpen}
          onOpenChange={setConfirmOpen}
          title="Confirmar alteração de status"
          description={`Tem certeza que deseja ${targetDashboard?.active ? "desativar" : "ativar"} o dashboard "${targetDashboard?.name}"?`}
          itemName=""
          confirmLabel="Confirmar"
          onConfirm={handleConfirmAction}
          requireTyping={false}
          cancelLabel="Cancelar"
        />
      )}
    </ProtectedRoute>
  );
}

