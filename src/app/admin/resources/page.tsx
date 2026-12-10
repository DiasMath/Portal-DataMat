"use client";

import { BrandTableSkeleton } from "@/components/brand/BrandTableSkeleton";
import { AdminTablePagination } from "@/components/admin/AdminTablePagination";
import { usePaginatedItems } from "@/hooks/usePaginatedItems";
import { useFirestorePagedCollection } from "@/hooks/useFirestorePagedCollection";

import { useEffect, useState, useMemo } from "react";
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
import {
  collection,
  getDocs,
  query,
  orderBy,
  doc,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import { fetchAdminRecords, mutateAdminRecord } from "@/lib/admin-records-client";
import { canSeeCatalogItem } from "@/lib/catalog-access";
import { Plus, Edit, Trash2, ExternalLink, FileSpreadsheet, FileText } from "lucide-react";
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

interface Company {
  id: string;
  name: string;
}

interface Resource {
  id: string;
  name: string;
  description?: string;
  companyId: string;
  url: string;
  type: string;
  active: boolean;
}

export default function ResourcesManagementPage() {
  const { isMasterAdmin, isAdmin, userData, companyId, sessionReady } = useAuth();
  const router = useRouter();
  const canWriteResources = isMasterAdmin || userData?.permissions?.canEdit;
  const canReadResources = canWriteResources || companyId; // Pode ver se tem companyId ou é admin
  const [companies, setCompanies] = useState<Company[]>([]);
  const [extraResourceTypes, setExtraResourceTypes] = useState<string[]>([]);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [editingResource, setEditingResource] = useState<Resource | null>(null);
  const [showEditModal, setShowEditModal] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [deletingResource, setDeletingResource] = useState<Resource | null>(null);

  // Filter state
  const [companyFilter, setCompanyFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [searchQuery, setSearchQuery] = useState("");
  const filtersActive = companyFilter !== "all" || statusFilter !== "all" || searchQuery.trim() !== "";
  const loadAllResources = filtersActive || !isMasterAdmin;
  const resourcesSource = useFirestorePagedCollection("resources", "name", "asc", loadAllResources, {
    enabled: isAdmin && sessionReady, remoteWhen: userData?.role === "admin" && userData.permissions?.adminCompanyAccess === "assigned",
  });
  const resources = useMemo(() => resourcesSource.documents.map((entry) => {
    const data = entry.data() as Partial<Resource>;
    return {
      id: entry.id,
      name: data.name ?? entry.id,
      description: data.description,
      companyId: data.companyId ?? "",
      url: data.url ?? "",
      type: data.type ?? "",
      active: data.active ?? true,
    } as Resource;
  }).filter((resource) => userData && canSeeCatalogItem(userData, "resource", resource.companyId, resource.id)),
  [resourcesSource.documents, userData]);
  const resourceTypes = useMemo(() => [...new Set([
    "form", "spreadsheet", ...resources.map((resource) => resource.type), ...extraResourceTypes,
  ].filter(Boolean))], [resources, extraResourceTypes]);
  const loading = resourcesSource.loading;

  const [formData, setFormData] = useState({
    name: "",
    companyId: "",
    url: "",
    description: "",
    type: "",
    active: true,
  });

  useEffect(() => {
    if (userData && !isAdmin && !isMasterAdmin) {
      router.replace("/unauthorized");
    }
  }, [userData, isAdmin, isMasterAdmin, router]);

  async function readCompanies(): Promise<Company[]> {
    return fetchAdminRecords<Company>("companies", "resource");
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

  const fetchCompaniesAndResources = async () => {
    await Promise.all([fetchCompanies(), resourcesSource.refresh()]);
  };

  const loadResourceTypes = async () => {
    if (!isMasterAdmin) return;
    try {
      const result = await getDocs(collection(db, "resources"));
      setExtraResourceTypes(result.docs.map((entry) => entry.data().type).filter(Boolean));
    } catch (error) {
      console.error("Erro ao buscar tipos de recursos:", error);
    }
  };

  const handleCreateResource = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!formData.name || !formData.companyId || !formData.url) {
      toast.error("Nome, Empresa e URL são obrigatórios.");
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

      await mutateAdminRecord("resources", "POST", { data: {
        name: formData.name,
        companyId: formData.companyId,
        url: formData.url,
        description: formData.description || null,
        type: formData.type,
        active: formData.active,
      } });

      toast.success("Recurso criado com sucesso.");
      setShowCreateModal(false);
      setFormData({
        name: "",
        companyId: "",
        url: "",
        description: "",
        type: "",
        active: true,
      });
      await fetchCompaniesAndResources();
    } catch (error) {
      console.error("Erro ao criar recurso:", error);
      toast.error("Erro ao criar recurso.");
    }
  };

  const [editFormData, setEditFormData] = useState({
    name: "",
    companyId: "",
    url: "",
    description: "",
    type: "",
    active: true,
  });

  const handleOpenEdit = (resource: Resource) => {
    void loadResourceTypes();
    setEditingResource(resource);
    setEditFormData({
      name: resource.name,
      companyId: resource.companyId,
      url: resource.url,
      description: resource.description ?? "",
      type: resource.type ?? "",
      active: resource.active,
    });
    setShowEditModal(true);
  };

  const handleUpdateResource = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingResource) return;

    try {
      await mutateAdminRecord("resources", "PATCH", { id: editingResource.id, data: {
        name: editFormData.name,
        companyId: editFormData.companyId,
        url: editFormData.url,
        description: editFormData.description || null,
        type: editFormData.type,
        active: editFormData.active,
      } });
      toast.success("Recurso atualizado com sucesso.");
      setShowEditModal(false);
      setEditingResource(null);
      await fetchCompaniesAndResources();
    } catch (error) {
      console.error("Erro ao atualizar recurso:", error);
      toast.error("Erro ao atualizar recurso.");
    }
  };

  const handleToggleActive = async (resource: Resource) => {
    try {
      await mutateAdminRecord("resources", "PATCH", { id: resource.id, data: {
        active: !resource.active,
      } });
      await fetchCompaniesAndResources();
    } catch (error) {
      console.error("Erro ao atualizar status do recurso:", error);
      toast.error("Erro ao atualizar status do recurso.");
    }
  };

  const handleDeleteResource = async (resource: Resource) => {
    setDeletingResource(resource);
    setShowDeleteModal(true);
  };

  const confirmDelete = async () => {
    if (!deletingResource) return;
    try {
      await mutateAdminRecord("resources", "DELETE", { id: deletingResource.id });
      toast.success("Recurso excluído com sucesso.");
      setShowDeleteModal(false);
      setDeletingResource(null);
      await fetchCompaniesAndResources();
    } catch (error) {
      console.error("Erro ao excluir recurso:", error);
      toast.error("Erro ao excluir recurso.");
    }
  };

  const getCompanyName = (companyId: string) => {
    const company = companies.find((c) => c.id === companyId);
    return company?.name ?? companyId;
  };

  const filteredResources = useMemo(() => {
    const base = isMasterAdmin || isAdmin
      ? resources
      : resources.filter((r) => r.companyId === userData?.companyId);

    return base.filter((resource) => {
      if (companyFilter !== "all" && resource.companyId !== companyFilter) return false;
      if (statusFilter === "active" && !resource.active) return false;
      if (statusFilter === "inactive" && resource.active) return false;
      if (searchQuery) {
        const q = searchQuery.toLowerCase();
        const matchName = resource.name?.toLowerCase().includes(q);
        const matchDesc = resource.description?.toLowerCase().includes(q);
        const matchType = resource.type?.toLowerCase().includes(q);
        const company = companies.find((c) => c.id === resource.companyId);
        const matchCompany = company?.name?.toLowerCase().includes(q);
        if (!matchName && !matchDesc && !matchType && !matchCompany) return false;
      }
      return true;
    });
  }, [resources, companyFilter, statusFilter, searchQuery, companies, isMasterAdmin, isAdmin, userData]);
  const resourcesPagination = usePaginatedItems(filteredResources);
  const visibleResources = loadAllResources
    ? resourcesPagination.pageItems
    : filteredResources.slice((resourcesSource.page - 1) * resourcesSource.pageSize, resourcesSource.page * resourcesSource.pageSize);
  const resourcePage = loadAllResources ? resourcesPagination.page : resourcesSource.page;
  const resourceTotalItems = loadAllResources ? filteredResources.length : resourcesSource.totalItems;
  const resourceTotalPages = loadAllResources ? resourcesPagination.totalPages : resourcesSource.totalPages;
  const changeResourcePage = loadAllResources ? resourcesPagination.setPage : resourcesSource.goToPage;

  if (loading && resources.length === 0) {
    return (
      <ProtectedRoute requireAdmin>
        <BrandTableSkeleton label="Carregando recursos" />
      </ProtectedRoute>
    );
  }

  if (userData && !isAdmin && !isMasterAdmin) {
    return null; 
  }

  return (
    <ProtectedRoute requireAdmin>
      <main className="brand-page brand-management-page w-full px-4 pt-24 pb-12 md:px-8 md:pt-28">
        <div className="w-full space-y-6">
          <Card className="brand-management-header">
            <CardHeader>
              <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="brand-admin-section-kicker">ADMINISTRAÇÃO</p>
                  <h1 className="brand-management-title">Recursos</h1>
                  <CardDescription className="text-muted-foreground font-sans">
                    Cadastre e gerencie formulários Google e planilhas das empresas.
                  </CardDescription>
                </div>

                {canWriteResources && (
                <Dialog open={showCreateModal} onOpenChange={(open) => { setShowCreateModal(open); if (open) void loadResourceTypes(); }}>
                  <DialogTrigger asChild>
                    <Button className="bg-primary text-primary-foreground hover:bg-primary/90">
                      <Plus className="w-4 h-4 mr-2" />
                      Novo Recurso
                    </Button>
                  </DialogTrigger>
                  <DialogContent className="sm:max-w-[500px]">
                    <form onSubmit={handleCreateResource} className="space-y-4">
                      <DialogHeader>
                        <DialogTitle className="font-sans">Criar Novo Recurso</DialogTitle>
                        <DialogDescription className="font-sans">
                          Adicione um novo formulário ou planilha.
                        </DialogDescription>
                      </DialogHeader>

                      <div className="space-y-2">
                        <Label htmlFor="name">Nome *</Label>
                        <Input
                          id="name"
                          value={formData.name}
                          onChange={(e) =>
                            setFormData({ ...formData, name: e.target.value })
                          }
                          required
                          placeholder="Nome do recurso"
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

                      <div className="space-y-2">
                        <Label htmlFor="type">Tipo *</Label>
                        <Input
                          id="type"
                          list="types-list"
                          value={formData.type}
                          onChange={(e) =>
                            setFormData({ ...formData, type: e.target.value })
                          }
                          required
                          placeholder="Digite ou selecione um tipo"
                        />
                        <datalist id="types-list">
                          {resourceTypes.map((type) => (
                            <option key={type} value={type} />
                          ))}
                        </datalist>
                      </div>

                      <div className="space-y-2">
                        <Label htmlFor="url">URL *</Label>
                        <Input
                          id="url"
                          value={formData.url}
                          onChange={(e) =>
                            setFormData({ ...formData, url: e.target.value })
                          }
                          required
                          placeholder="https://docs.google.com/..."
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
                          placeholder="Descrição opcional do recurso"
                        />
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
                          Recurso ativo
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
                        <Button type="submit">Criar Recurso</Button>
                      </DialogFooter>
                    </form>
                  </DialogContent>
                </Dialog>
                )}
              </div>
            </CardHeader>
          </Card>

          <Card className="bg-card border border-border">
            <CardHeader>
              <CardTitle className="text-foreground font-sans">Recursos Cadastrados</CardTitle>
            </CardHeader>
            <CardContent className="p-4">
              <div className="flex flex-wrap gap-3 items-center">
                <Input
                  placeholder="Buscar por nome, tipo ou empresa..."
                  value={searchQuery}
                  onChange={(e) => { setSearchQuery(e.target.value); resourcesPagination.setPage(1); }}
                  className="max-w-xs"
                />
                <Select value={companyFilter} onValueChange={(value) => { setCompanyFilter(value); resourcesPagination.setPage(1); }}>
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
                <Select value={statusFilter} onValueChange={(value) => { setStatusFilter(value); resourcesPagination.setPage(1); }}>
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
                    onClick={() => { setCompanyFilter("all"); setStatusFilter("all"); setSearchQuery(""); resourcesPagination.setPage(1); }}
                    className="text-muted-foreground hover:text-foreground"
                  >
                    Limpar filtros
                  </Button>
                )}
              </div>
            </CardContent>
            <CardContent className="p-0">
              {filteredResources.length === 0 ? (
                <p className="p-4 text-sm text-muted-foreground font-sans">
                  Nenhum recurso cadastrado até o momento.
                </p>
              ) : (
                <Table containerClassName="max-h-[min(65vh,680px)] overflow-auto" containerAriaLabel="Lista de recursos">
                  <TableHeader className="[&_th]:sticky [&_th]:top-0 [&_th]:z-10 [&_th]:bg-card">
                    <TableRow>
                      <TableHead className="text-foreground/80 text-left">Recurso</TableHead>
                      <TableHead className="text-foreground/80 text-center">Tipo</TableHead>
                      <TableHead className="text-foreground/80 text-center">Empresa</TableHead>
                      <TableHead className="text-foreground/80 text-center">Status</TableHead>
                      {canWriteResources && <TableHead className="text-foreground/80 text-center w-[160px]">Ações</TableHead>}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {visibleResources.map((resource) => (
                      <TableRow key={resource.id}>
                        <TableCell className="text-foreground">
                          <div className="flex items-center gap-2">
                            <FileText className="w-4 h-4 text-yellow-400" />
                            <a
                              href={resource.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="hover:text-primary transition-colors flex items-center gap-2"
                            >
                              {resource.name}
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          </div>
                          {resource.description && (
                            <p className="text-xs text-muted-foreground/80 mt-1 font-sans">
                              {resource.description}
                            </p>
                          )}
                        </TableCell>
                        <TableCell className="text-center">
                          <span className="inline-flex px-2 py-1 text-xs font-sans rounded-full bg-muted text-muted-foreground">
                            {resource.type}
                          </span>
                        </TableCell>
                        <TableCell className="text-center text-foreground/80 font-sans">
                          {getCompanyName(resource.companyId)}
                        </TableCell>
                        <TableCell className="text-center">
                          <button
                            onClick={() => handleToggleActive(resource)}
                            className={`inline-flex px-2 py-1 text-xs font-sans font-semibold rounded-full cursor-pointer transition-colors ${
                              resource.active
                                ? "bg-green-400/15 text-green-300 hover:bg-green-400/25"
                                : "bg-muted text-muted-foreground hover:bg-accent"
                            }`}
                          >
                            {resource.active ? "Ativo" : "Inativo"}
                          </button>
                        </TableCell>
                        {canWriteResources && (
                          <TableCell className="text-center">
                            <div className="flex space-x-2 justify-center">
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => handleOpenEdit(resource)}
                              >
                                <Edit className="h-4 w-4" />
                              </Button>
                              <Button
                                size="sm"
                                variant="destructive"
                                onClick={() => handleDeleteResource(resource)}
                              >
                                <Trash2 className="h-4 w-4" />
                              </Button>
                            </div>
                          </TableCell>
                        )}
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
            {resourceTotalItems > 0 && <AdminTablePagination label="recursos" page={resourcePage} pageSize={resourcesPagination.pageSize} totalItems={resourceTotalItems} totalPages={resourceTotalPages} onPageChange={changeResourcePage} pending={resourcesSource.loadingPage} />}
          </Card>

        {editingResource && (
          <Dialog open={showEditModal} onOpenChange={setShowEditModal}>
            <DialogContent className="sm:max-w-[500px]">
              <form onSubmit={handleUpdateResource} className="space-y-4">
                <DialogHeader>
                  <DialogTitle className="font-sans">Editar Recurso</DialogTitle>
                  <DialogDescription className="font-sans">
                    Atualize as informações do recurso.
                  </DialogDescription>
                </DialogHeader>

                <div className="space-y-2">
                  <Label htmlFor="edit-name">Nome *</Label>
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
                      setEditFormData({ ...editFormData, companyId: e.target.value })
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
                  <Label htmlFor="edit-type">Tipo *</Label>
                  <Input
                    id="edit-type"
                    list="types-list-edit"
                    value={editFormData.type}
                    onChange={(e) =>
                      setEditFormData({ ...editFormData, type: e.target.value })
                    }
                    required
                  />
                  <datalist id="types-list-edit">
                    {resourceTypes.map((type) => (
                      <option key={type} value={type} />
                    ))}
                  </datalist>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="edit-url">URL *</Label>
                  <Input
                    id="edit-url"
                    value={editFormData.url}
                    onChange={(e) =>
                      setEditFormData({ ...editFormData, url: e.target.value })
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
                      setEditFormData({ ...editFormData, description: e.target.value })
                    }
                  />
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
                    Recurso ativo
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
                  <Button type="submit">Salvar</Button>
                </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>
        )}

        <ConfirmationDialog
          open={showDeleteModal}
          onOpenChange={setShowDeleteModal}
          title="Excluir Recurso"
          description="Esta ação não pode ser desfeita."
          itemName={deletingResource?.name || ""}
          confirmLabel="Excluir"
          onConfirm={confirmDelete}
        />
        </div>
      </main>
    </ProtectedRoute>
  );
}
