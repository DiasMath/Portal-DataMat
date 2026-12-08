"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  collection,
  getCountFromServer,
  getDocs,
  limit,
  orderBy,
  query,
  startAfter,
  type DocumentData,
  type QueryDocumentSnapshot,
} from "firebase/firestore";
import { db } from "@/lib/firebase";

const PAGE_SIZE = 20;
type CollectionDocument = { id: string; data: () => DocumentData };

export function useFirestorePagedCollection(
  collectionName: string,
  sortField: string,
  direction: "asc" | "desc",
  loadAllForSearch: boolean,
  options: { enabled?: boolean; remoteWhen?: boolean } = {}
) {
  const { enabled = true, remoteWhen = false } = options;
  const [documents, setDocuments] = useState<CollectionDocument[]>([]);
  const [totalItems, setTotalItems] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [loadingPage, setLoadingPage] = useState(false);
  const generation = useRef(0);
  const fetchingNext = useRef(false);

  const baseQuery = useCallback(
    () => query(collection(db, collectionName), orderBy(sortField, direction)),
    [collectionName, sortField, direction]
  );

  const refresh = useCallback(async () => {
    const request = ++generation.current;
    setLoading(true);
    setDocuments([]);
    setPage(1);
    if (!enabled) {
      setTotalItems(0);
      setLoading(false);
      return;
    }
    try {
      if (remoteWhen) {
        const response = await fetch(`/api/admin/list?collection=${encodeURIComponent(collectionName)}`, { cache: "no-store" });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const payload = await response.json() as { records: Array<{ id: string; [key: string]: unknown }> };
        if (request !== generation.current) return;
        const records = payload.records.map(({ id, ...data }) => ({ id, data: () => data }));
        records.sort((a, b) => {
          const left = a.data()[sortField];
          const right = b.data()[sortField];
          const leftValue = typeof left === "object" && left !== null && "seconds" in left ? Number(left.seconds) : String(left ?? "");
          const rightValue = typeof right === "object" && right !== null && "seconds" in right ? Number(right.seconds) : String(right ?? "");
          const result = typeof leftValue === "number" && typeof rightValue === "number"
            ? leftValue - rightValue : String(leftValue).localeCompare(String(rightValue), "pt-BR");
          return direction === "asc" ? result : -result;
        });
        setDocuments(records);
        setTotalItems(records.length);
        return;
      }
      const base = baseQuery();
      if (loadAllForSearch) {
        const result = await getDocs(base);
        if (request !== generation.current) return;
        setDocuments(result.docs);
        setTotalItems(result.size);
      } else {
        const [result, count] = await Promise.all([
          getDocs(query(base, limit(PAGE_SIZE))),
          getCountFromServer(base),
        ]);
        if (request !== generation.current) return;
        setDocuments(result.docs);
        setTotalItems(count.data().count);
      }
    } catch (error) {
      if (request === generation.current) {
        console.error(`Erro ao buscar ${collectionName}:`, error);
        setTotalItems(0);
      }
    } finally {
      if (request === generation.current) setLoading(false);
    }
  }, [baseQuery, collectionName, direction, enabled, loadAllForSearch, remoteWhen, sortField]);

  useEffect(() => {
    void refresh();
    return () => { generation.current += 1; };
  }, [refresh]);

  const totalPages = Math.max(1, Math.ceil(totalItems / PAGE_SIZE));

  const goToPage = async (targetPage: number) => {
    if (targetPage < 1 || targetPage > totalPages || fetchingNext.current) return;
    const loadedPages = Math.ceil(documents.length / PAGE_SIZE);
    if (loadAllForSearch || remoteWhen || targetPage <= loadedPages) {
      setPage(targetPage);
      return;
    }
    if (targetPage !== loadedPages + 1 || documents.length === 0) return;

    fetchingNext.current = true;
    setLoadingPage(true);
    const request = generation.current;
    try {
      const result = await getDocs(query(
        baseQuery(),
        startAfter(documents[documents.length - 1] as QueryDocumentSnapshot<DocumentData>),
        limit(PAGE_SIZE)
      ));
      if (request !== generation.current) return;
      setDocuments((current) => [...current, ...result.docs]);
      setPage(targetPage);
    } catch (error) {
      console.error(`Erro ao carregar página de ${collectionName}:`, error);
    } finally {
      fetchingNext.current = false;
      setLoadingPage(false);
    }
  };

  return { documents, totalItems, page, pageSize: PAGE_SIZE, totalPages, loading, loadingPage, goToPage, refresh };
}
