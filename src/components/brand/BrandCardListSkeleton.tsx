type BrandCardListSkeletonProps = {
  label: string;
};

export function BrandCardListSkeleton({ label }: BrandCardListSkeletonProps) {
  return (
    <main className="brand-page min-h-screen px-4 pt-20 pb-10 md:px-8" role="status" aria-label={label}>
      <div className="mx-auto max-w-6xl space-y-8" aria-hidden="true">
        <div className="space-y-3 border-l-2 border-primary pl-5">
          <div className="brand-skeleton h-3 w-28 rounded" />
          <div className="brand-skeleton h-8 w-56 max-w-full rounded" />
          <div className="brand-skeleton h-4 w-72 max-w-full rounded" />
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 3 }, (_, index) => (
            <div key={index} className="flex h-20 items-center gap-3 rounded-xl border border-white/10 bg-[#242326] p-5">
              <div className="brand-skeleton h-9 w-9 shrink-0 rounded-full" />
              <div className="brand-skeleton h-4 w-32 rounded" />
            </div>
          ))}
        </div>
      </div>
    </main>
  );
}
