type BrandTableSkeletonProps = {
  label: string;
};

export function BrandTableSkeleton({ label }: BrandTableSkeletonProps) {
  return (
    <main className="brand-page brand-management-page min-h-screen w-full px-4 pt-24 pb-12 md:px-8 md:pt-28" role="status" aria-label={label}>
      <div className="w-full space-y-6" aria-hidden="true">
        <div className="rounded-xl border border-white/10 bg-[#242326] p-6">
          <div className="brand-skeleton mb-3 h-7 w-64 max-w-full rounded" />
          <div className="brand-skeleton h-4 w-96 max-w-full rounded" />
        </div>
        <div className="rounded-xl border border-white/10 bg-[#242326] p-6">
          <div className="brand-skeleton mb-6 h-5 w-48 rounded" />
          <div className="brand-skeleton mb-5 h-10 w-72 max-w-full rounded-lg" />
          <div className="space-y-4">
            {Array.from({ length: 5 }, (_, index) => (
              <div key={index} className="flex items-center gap-4 border-t border-white/10 pt-4">
                <div className="brand-skeleton h-4 w-1/3 rounded" />
                <div className="brand-skeleton h-4 w-1/4 rounded" />
                <div className="brand-skeleton h-4 w-1/5 rounded" />
              </div>
            ))}
          </div>
        </div>
      </div>
    </main>
  );
}
