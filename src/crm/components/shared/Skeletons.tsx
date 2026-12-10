import { Skeleton } from "@/components/ui/skeleton";

export function SkeletonCard({ className = "" }: { className?: string }) {
  return <Skeleton className={`rounded-2xl ${className}`} />;
}

export function DashboardSkeleton() {
  return (
    <div className="grid grid-cols-12 gap-4">
      <SkeletonCard className="col-span-3 h-28" />
      <SkeletonCard className="col-span-3 h-28" />
      <SkeletonCard className="col-span-3 h-28" />
      <SkeletonCard className="col-span-3 h-28" />
      <SkeletonCard className="col-span-8 h-72" />
      <SkeletonCard className="col-span-4 h-72" />
    </div>
  );
}

export function PipelineSkeleton() {
  return (
    <div className="flex gap-4 overflow-hidden">
      {Array.from({ length: 6 }).map((_, i) => (
        <div key={i} className="min-w-[280px] flex-1 space-y-3">
          <SkeletonCard className="h-8 w-32" />
          {Array.from({ length: 3 }).map((_, j) => (
            <SkeletonCard key={j} className="h-40" />
          ))}
        </div>
      ))}
    </div>
  );
}

export function GridSkeleton() {
  return (
    <div className="crm-card space-y-3 p-4">
      <SkeletonCard className="h-10 w-full" />
      {Array.from({ length: 8 }).map((_, i) => (
        <SkeletonCard key={i} className="h-12 w-full" />
      ))}
    </div>
  );
}

export function DayViewSkeleton() {
  return (
    <div className="grid grid-cols-3 gap-4">
      {Array.from({ length: 3 }).map((_, i) => (
        <div key={i} className="crm-card space-y-3 p-4">
          <SkeletonCard className="h-6 w-24" />
          {Array.from({ length: 2 }).map((_, j) => (
            <SkeletonCard key={j} className="h-16" />
          ))}
        </div>
      ))}
    </div>
  );
}
