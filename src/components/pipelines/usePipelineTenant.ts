"use client";

import { useSyncExternalStore } from "react";

const storageKey = "datamat:pipelines:selected-tenant";
const eventName = "datamat:pipelines:tenant-changed";

function readTenant(): string {
  try { return window.localStorage.getItem(storageKey) ?? ""; }
  catch { return ""; }
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener(eventName, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(eventName, onChange);
    window.removeEventListener("storage", onChange);
  };
}

function selectTenant(next: string): void {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(next) || readTenant() === next) return;
  try { window.localStorage.setItem(storageKey, next); }
  catch { return; }
  window.dispatchEvent(new Event(eventName));
}

export function usePipelineTenant(): [string, (tenantId: string) => void] {
  return [useSyncExternalStore(subscribe, readTenant, () => ""), selectTenant];
}
