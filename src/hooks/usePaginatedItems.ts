"use client";

import { useMemo, useState } from "react";

export function usePaginatedItems<T>(items: T[], pageSize = 20) {
  const [requestedPage, setPage] = useState(1);
  const totalPages = Math.max(1, Math.ceil(items.length / pageSize));
  const page = Math.min(requestedPage, totalPages);

  const pageItems = useMemo(
    () => items.slice((page - 1) * pageSize, page * pageSize),
    [items, page, pageSize]
  );

  return { page, pageItems, pageSize, setPage, totalPages };
}
