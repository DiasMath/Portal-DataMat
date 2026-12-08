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

export function useFirestorePagedCollection(
  collectionName: string,
  sortField: string,
  direction: "asc" | "desc",
  loadAllForSearch: boolean
) {
  const [documents, setDocuments] = useState<QueryDocumentSnapshot<DocumentData>[]>([]);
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
    try {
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
  }, [baseQuery, collectionName, loadAllForSearch]);

  useEffect(() => {
    void refresh();
    return () => { generation.current += 1; };
  }, [refresh]);

  const totalPages = Math.max(1, Math.ceil(totalItems / PAGE_SIZE));

  const goToPage = async (targetPage: number) => {
    if (targetPage < 1 || targetPage > totalPages || fetchingNext.current) return;
    const loadedPages = Math.ceil(documents.length / PAGE_SIZE);
    if (loadAllForSearch || targetPage <= loadedPages) {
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
        startAfter(documents[documents.length - 1]),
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
