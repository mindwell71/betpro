import { SkeletonSignal } from './skeleton-signal';

/**
 * Shown the moment a page is opened, while its matches and prices load: light grey placeholders
 * in the shape of the page, so the tap feels instant.
 */
export function PageSkeleton() {
  return (
    <div className="space-y-3 px-4 pt-3 lg:px-0 lg:pt-0" role="status" aria-label="Opening page" aria-busy="true">
      <SkeletonSignal />
      <div className="skeleton h-11 rounded-xl" />
      <div className="skeleton h-10 w-2/3 rounded-xl" />
      {Array.from({ length: 6 }, (_, i) => (
        <div key={i} className="flex items-center gap-3 rounded-2xl bg-card p-3 ring-1 ring-line">
          <div className="min-w-0 flex-1 space-y-2">
            <div className="skeleton h-3 w-1/3 rounded" />
            <div className="skeleton h-4 w-3/4 rounded" />
            <div className="skeleton h-4 w-2/3 rounded" />
          </div>
          <div className="flex gap-1.5">
            <div className="skeleton h-10 w-12 rounded-lg" />
            <div className="skeleton h-10 w-12 rounded-lg" />
            <div className="skeleton h-10 w-12 rounded-lg" />
          </div>
        </div>
      ))}
    </div>
  );
}
