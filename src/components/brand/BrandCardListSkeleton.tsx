type BrandCardListSkeletonProps = {
  label: string;
};

export function BrandCardListSkeleton({ label }: BrandCardListSkeletonProps) {
  return (
    <main className="brand-page min-h-screen w-full px-4 pt-24 pb-12 md:px-8 md:pt-28" role="status" aria-label={label}>
      <div className="w-full space-y-8" aria-hidden="true">
        <div className="space-y-3 border-l-2 border-primary pl-5">
          <div className="brand-skeleton h-3 w-28 rounded" />
          <div className="brand-skeleton h-8 w-56 max-w-full rounded" />
          <div className="brand-skeleton h-4 w-72 max-w-full rounded" />
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
          {Array.from({ length: 4 }, (_, index) => (
            <div key={index} className="flex min-h-24 items-center gap-4 rounded-xl border border-white/10 bg-[#242326] p-5">
              <div className="brand-skeleton size-11 shrink-0 rounded-[.7rem]" />
              <div className="brand-skeleton h-4 w-32 rounded" />
            </div>
          ))}
        </div>
      </div>
    </main>
  );
}
