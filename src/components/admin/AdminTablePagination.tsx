"use client";

import { Button } from "@/components/ui/button";

interface AdminTablePaginationProps {
  label: string;
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
  onPageChange: (page: number) => void;
  pending?: boolean;
}

export function AdminTablePagination({
  label,
  page,
  pageSize,
  totalItems,
  totalPages,
  onPageChange,
  pending = false,
}: AdminTablePaginationProps) {
  const first = totalItems === 0 ? 0 : (page - 1) * pageSize + 1;
  const last = Math.min(page * pageSize, totalItems);

  return (
    <div className="flex flex-col gap-3 border-t border-border/70 px-4 py-3 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
      <span aria-live="polite">{first}–{last} de {totalItems} {label}</span>
      <nav aria-label={`Paginação de ${label}`} aria-busy={pending} className="flex items-center gap-2">
        <Button type="button" variant="outline" size="sm" disabled={pending || page <= 1} onClick={() => onPageChange(page - 1)}>
          Anterior
        </Button>
        <span className="min-w-16 text-center">{pending ? "Carregando..." : `${page} de ${totalPages}`}</span>
        <Button type="button" variant="outline" size="sm" disabled={pending || page >= totalPages} onClick={() => onPageChange(page + 1)}>
          Próxima
        </Button>
      </nav>
    </div>
  );
}
