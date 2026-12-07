'use client';

import { ChartNoAxesCombined } from 'lucide-react';
import { ProtectedRoute } from '@/components/auth/ProtectedRoute';

export default function CrmPage() {
  return (
    <ProtectedRoute requireModule="crm">
      <main className="brand-page min-h-screen w-full px-4 pb-12 pt-24 md:px-8 md:pt-28">
        <div className="w-full rounded-3xl border border-white/10 bg-[#202023] p-6 md:p-10">
          <span className="mb-6 inline-flex size-12 items-center justify-center rounded-2xl border border-[#ffb03f]/25 bg-[#ffb03f]/10 text-[#ffb03f]">
            <ChartNoAxesCombined className="size-6" aria-hidden="true" />
          </span>
          <p className="mb-2 text-xs font-semibold uppercase tracking-[0.2em] text-[#ffb03f]">DATAMAT PORTAL</p>
          <h1 className="text-3xl font-semibold text-[#f1e8d9] md:text-4xl">CRM</h1>
          <p className="mt-3 max-w-2xl text-sm leading-6 text-[#b9b6b1]">
            O CRM está em desenvolvimento. Esta área já pode ser liberada por usuário nas permissões do Portal.
          </p>
        </div>
      </main>
    </ProtectedRoute>
  );
}
