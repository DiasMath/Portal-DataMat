"use client";

import { BrandTableSkeleton } from "@/components/brand/BrandTableSkeleton";
import { AdminTablePagination } from "@/components/admin/AdminTablePagination";
import { usePaginatedItems } from "@/hooks/usePaginatedItems";

import { useEffect, useState } from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { ProtectedRoute } from "@/components/auth/ProtectedRoute";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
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
import { collection, getDocs, addDoc, serverTimestamp, query, orderBy, doc, updateDoc, deleteDoc } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { Plus, Edit, Trash2 } from "lucide-react";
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
import { isCompanyLogoDataUrl, prepareCompanyLogo } from "@/lib/company-logo";

interface Company {
  id: string;
  name: string;
  pbiGroupId: string;
  description?: string;
  logoDataUrl?: string | null;
  active: boolean;
}

function CompanyLogoField({ id, value, processing, onFileChange, onRemove }: {
  id: string;
  value: string;
  processing: boolean;
  onFileChange: (file: File | undefined) => void;
  onRemove: () => void;
}) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>Logo da empresa</Label>
      <div className="flex items-center gap-4 rounded-xl border border-border p-3">
        <div className="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-muted text-xs text-muted-foreground">
          {value ? <Image src={value} alt="Prévia da logo da empresa" width={64} height={64} unoptimized className="size-full object-contain" /> : "Sem logo"}
        </div>
        <div className="min-w-0 flex-1 space-y-2">
          <Input id={id} type="file" accept="image/png,image/jpeg,image/webp" disabled={processing} onChange={(event) => {
            onFileChange(event.currentTarget.files?.[0]);
            event.currentTarget.value = "";
          }} />
          <p className="text-xs text-muted-foreground">PNG, JPG ou WebP. A imagem será reduzida para caber na navbar.</p>
          {value && <Button type="button" variant="ghost" size="sm" onClick={onRemove}>Remover logo</Button>}
        </div>
      </div>
    </div>
  );
}

export default function CompaniesManagementPage() {
  const { isMasterAdmin, isAdmin, userData } = useAuth(); 
  const router = useRouter();
  const [companies, setCompanies] = useState<Company[]>([]);
  const [loading, setLoading] = useState(true);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [editingCompany, setEditingCompany] = useState<Company | null>(null);
  const [showEditModal, setShowEditModal] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmMode, setConfirmMode] = useState<"toggleActive" | "delete" | null>(null);
  const [targetCompany, setTargetCompany] = useState<Company | null>(null);
  const [logoProcessing, setLogoProcessing] = useState(false);

  const [formData, setFormData] = useState({
    name: "",
    pbiGroupId: "",
    description: "",
    logoDataUrl: "",
    active: true,
  });

  // TRAVA DE SEGURANÇA COM REDIRECIONAMENTO: 
  // Se os dados do usuário já carregaram e ele é apenas "user", manda para o dashboard
  useEffect(() => {
    if (userData && !isAdmin && !isMasterAdmin) {
      router.replace("/unauthorized");
    }
  }, [userData, isAdmin, isMasterAdmin, router]);

  useEffect(() => {
    fetchCompanies();
  }, []);

  const fetchCompanies = async () => {
    setLoading(true);
    try {
      const companiesQuery = query(
        collection(db, "companies"),
        orderBy("name", "asc")
      );
      const snapshot = await getDocs(companiesQuery);
      const data = snapshot.docs.map((doc) => {
        const d = doc.data() as Partial<Company>;
        return {
          id: doc.id,
          name: d.name ?? doc.id,
          pbiGroupId: d.pbiGroupId ?? "",
          description: d.description,
          logoDataUrl: isCompanyLogoDataUrl(d.logoDataUrl) ? d.logoDataUrl : null,
          active: d.active ?? true,
        } as Company;
      });
      setCompanies(data);
    } catch (error) {
      console.error("Erro ao buscar empresas:", error);
      toast.error("Erro ao buscar empresas.");
    } finally {
      setLoading(false);
    }
  };

  const handleLogoFile = async (file: File | undefined, isEditing: boolean) => {
    if (!file) return;
    setLogoProcessing(true);
    try {
      const logoDataUrl = await prepareCompanyLogo(file);
      if (isEditing) setEditFormData((previous) => ({ ...previous, logoDataUrl }));
      else setFormData((previous) => ({ ...previous, logoDataUrl }));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível processar a logo.");
    } finally {
      setLogoProcessing(false);
    }
  };

  const handleCreateCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.name || !formData.pbiGroupId) {
      toast.error("Nome e pbiGroupId são obrigatórios.");
      return;
    }

    try {
      await addDoc(collection(db, "companies"), {
        name: formData.name,
        pbiGroupId: formData.pbiGroupId,
        description: formData.description || null,
        logoDataUrl: formData.logoDataUrl || null,
        active: formData.active,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      toast.success("Empresa criada com sucesso.");
      setShowCreateModal(false);
      setFormData({
        name: "",
        pbiGroupId: "",
        description: "",
        logoDataUrl: "",
        active: true,
      });
      await fetchCompanies();
    } catch (error) {
      console.error("Erro ao criar empresa:", error);
      toast.error("Erro ao criar empresa.");
    }
  };

  const [editFormData, setEditFormData] = useState({
    name: "",
    pbiGroupId: "",
    description: "",
    logoDataUrl: "",
    active: true,
  });

  const handleOpenEdit = (company: Company) => {
    setEditingCompany(company);
    setEditFormData({
      name: company.name,
      pbiGroupId: company.pbiGroupId,
      description: company.description ?? "",
      logoDataUrl: company.logoDataUrl ?? "",
      active: company.active,
    });
    setShowEditModal(true);
  };

  const handleUpdateCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCompany) return;

    try {
      await updateDoc(doc(db, "companies", editingCompany.id), {
        name: editFormData.name,
        pbiGroupId: editFormData.pbiGroupId,
        description: editFormData.description || null,
        logoDataUrl: editFormData.logoDataUrl || null,
        active: editFormData.active,
        updatedAt: serverTimestamp(),
      });
      toast.success("Empresa atualizada com sucesso.");
      setShowEditModal(false);
      setEditingCompany(null);
      await fetchCompanies();
    } catch (error) {
      console.error("Erro ao atualizar empresa:", error);
      toast.error("Erro ao atualizar empresa.");
    }
  };

  const handleToggleActive = async (company: Company) => {
    try {
      await updateDoc(doc(db, "companies", company.id), {
        active: !company.active,
        updatedAt: serverTimestamp(),
      });
      await fetchCompanies();
    } catch (error) {
      console.error("Erro ao atualizar status da empresa:", error);
      toast.error("Erro ao atualizar status da empresa.");
    }
  };

  const handleDeleteCompany = async (company: Company) => {
    try {
      await deleteDoc(doc(db, "companies", company.id));
      toast.success("Empresa excluída com sucesso.");
      await fetchCompanies();
    } catch (error) {
      console.error("Erro ao excluir empresa:", error);
      toast.error("Erro ao excluir empresa.");
    }
  };

  const openConfirm = (company: Company, mode: "toggleActive" | "delete") => {
    setTargetCompany(company);
    setConfirmMode(mode);
    setConfirmOpen(true);
  };

  const handleConfirmAction = async () => {
    if (!targetCompany || !confirmMode) return;
    if (confirmMode === "toggleActive") {
      await handleToggleActive(targetCompany);
    } else if (confirmMode === "delete") {
      await handleDeleteCompany(targetCompany);
    }
    setConfirmOpen(false);
    setConfirmMode(null);
    setTargetCompany(null);
  };

  const companiesPagination = usePaginatedItems(companies);

  if (loading && companies.length === 0) {
    return (
      <ProtectedRoute requireAdmin>
        <BrandTableSkeleton label="Carregando empresas" />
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
          <Card className="brand-management-header">
            <CardHeader>
              <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="brand-admin-section-kicker">ADMINISTRAÇÃO</p>
                  <h1 className="brand-management-title">Empresas</h1>
                  <CardDescription className="text-muted-foreground">
                    Cadastre e gerencie os clientes (empresas) que possuem workspaces no Power BI.
                  </CardDescription>
                </div>

                {/* Modal - Criação Empresa */}
                {isMasterAdmin && (
                <Dialog open={showCreateModal} onOpenChange={setShowCreateModal}>
                  <DialogTrigger asChild>
                    <Button className="bg-primary text-primary-foreground hover:bg-primary/90">
                      <Plus className="w-4 h-4 mr-2" />
                      Nova Empresa
                    </Button>
                  </DialogTrigger>
                  <DialogContent className="sm:max-w-md bg-card border border-primary/20">
                    <DialogHeader>
                      <DialogTitle>Criar Nova Empresa</DialogTitle>
                      <DialogDescription>
                        Preencha os dados para adicionar uma nova empresa (cliente) ao portal.
                      </DialogDescription>
                    </DialogHeader>
                    <form onSubmit={handleCreateCompany} className="space-y-4">
                      <div className="space-y-2">
                        <Label htmlFor="name">Nome da Empresa *</Label>
                        <Input
                          id="name"
                          value={formData.name}
                          onChange={(e) =>
                            setFormData({ ...formData, name: e.target.value })
                          }
                          required
                          placeholder="Loja Juntos"
                        />
                      </div>

                      <div className="space-y-2">
                        <Label htmlFor="pbiGroupId">GroupId *</Label>
                        <Input
                          id="pbiGroupId"
                          value={formData.pbiGroupId}
                          onChange={(e) =>
                            setFormData({ ...formData, pbiGroupId: e.target.value })
                          }
                          required
                          placeholder="GUID do workspace no Power BI"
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
                          placeholder="Descrição opcional da empresa"
                        />
                      </div>

                      <CompanyLogoField
                        id="company-logo"
                        value={formData.logoDataUrl}
                        processing={logoProcessing}
                        onFileChange={(file) => void handleLogoFile(file, false)}
                        onRemove={() => setFormData((previous) => ({ ...previous, logoDataUrl: "" }))}
                      />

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
                          Empresa ativa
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
                        <Button type="submit" disabled={logoProcessing}>Criar Empresa</Button>
                      </DialogFooter>
                    </form>
                  </DialogContent>
                </Dialog>
                )}
                {/* Fim */}

              </div>
            </CardHeader>
          </Card>

          <Card className="bg-card border border-primary/20 shadow-lg shadow-primary/5">
            <CardHeader>
              <CardTitle className="text-foreground">Empresas Cadastradas</CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              {companies.length === 0 ? (
                <p className="p-4 text-sm text-muted-foreground">
                  Nenhuma empresa cadastrada até o momento.
                </p>
              ) : (
                <Table containerClassName="max-h-[min(65vh,680px)] overflow-auto" containerAriaLabel="Lista de empresas">
                  <TableHeader className="[&_th]:sticky [&_th]:top-0 [&_th]:z-10 [&_th]:bg-card">
                    <TableRow>
                      <TableHead className="text-foreground/80 text-left">Empresa</TableHead>
                      <TableHead className="text-foreground/80 text-center">ID</TableHead>
                      <TableHead className="text-foreground/80 text-center">GroupId</TableHead>
                      <TableHead className="text-foreground/80 text-center">Status</TableHead>
                      {isMasterAdmin && <TableHead className="text-foreground/80 text-center w-[160px]">Ações</TableHead>}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {companiesPagination.pageItems.map((company) => (
                      <TableRow key={company.id}>
                        <TableCell className="font-medium text-left">
                          <div className="flex items-center gap-3">
                            {company.logoDataUrl && <Image src={company.logoDataUrl} alt="" width={32} height={32} unoptimized className="size-8 rounded-md object-contain" />}
                            {company.name}
                          </div>
                        </TableCell>
                        <TableCell className="text-center">
                          <span className="text-xs font-mono">{company.id}</span>
                        </TableCell>
                        <TableCell className="text-center">
                          <span className="text-xs font-mono">
                            {company.pbiGroupId}
                          </span>
                        </TableCell>
                        <TableCell className="text-center">
                          <span className="text-xs text-muted-foreground">
                            {company.active ? "Ativa" : "Inativa"}
                          </span>
                        </TableCell>

                        {/* Botões */}
                        {/* Só o Master Admin vê os botões de Editar/Excluir */}
                        {isMasterAdmin && (
                          <TableCell className="text-center">
                            <div className="flex gap-2 justify-center">
                            <Button
                              size="sm"
                              variant="outline"
                              type="button"
                              onClick={() => handleOpenEdit(company)}
                            >
                              <Edit className="h-4 w-4" />
                            </Button>
                            <Button
                              size="sm"
                              variant="destructive"
                              type="button"
                              onClick={() => openConfirm(company, "delete")}
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          </div>
                        </TableCell>
                        )}
                        {/* Fim */}
                        
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
            {companies.length > 0 && <AdminTablePagination label="empresas" page={companiesPagination.page} pageSize={companiesPagination.pageSize} totalItems={companies.length} totalPages={companiesPagination.totalPages} onPageChange={companiesPagination.setPage} />}
          </Card>
        </div>
      </main>

      {/* Modal de edição de empresa */}
      <Dialog open={showEditModal} onOpenChange={setShowEditModal}>
        <DialogContent className="sm:max-w-md bg-card border border-primary/20">
          <DialogHeader>
            <DialogTitle>Editar Empresa</DialogTitle>
            <DialogDescription>
              Atualize as informações da empresa.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleUpdateCompany} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="edit-name">Nome da Empresa *</Label>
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
              <Label htmlFor="edit-pbiGroupId">
                GroupId *
              </Label>
              <Input
                id="edit-pbiGroupId"
                value={editFormData.pbiGroupId}
                onChange={(e) =>
                  setEditFormData({
                    ...editFormData,
                    pbiGroupId: e.target.value,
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

            <CompanyLogoField
              id="edit-company-logo"
              value={editFormData.logoDataUrl}
              processing={logoProcessing}
              onFileChange={(file) => void handleLogoFile(file, true)}
              onRemove={() => setEditFormData((previous) => ({ ...previous, logoDataUrl: "" }))}
            />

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
                Empresa ativa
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
              <Button type="submit" disabled={logoProcessing}>Salvar Alterações</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {confirmMode === "delete" && (
        <ConfirmationDialog
          open={confirmOpen}
          onOpenChange={setConfirmOpen}
          title="Confirmar exclusão"
          description="Esta ação é irreversível."
          itemName={targetCompany?.name || ""}
          confirmLabel="Excluir"
          onConfirm={() => handleConfirmAction()}
        />
      )}

      {confirmMode !== "delete" && (
        <ConfirmationDialog
          open={confirmOpen}
          onOpenChange={setConfirmOpen}
          title="Confirmar alteração de status"
          description={`Tem certeza que deseja ${targetCompany?.active ? "desativar" : "ativar"} a empresa "${targetCompany?.name}"?`}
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

