"use client";

import Link from "next/link";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  ChevronDown,
  ChevronRight,
  Clock3,
  ListOrdered,
  Monitor,
  Search,
  Tv,
  X,
  Zap,
} from "lucide-react";
import type { Sport } from "@betpro/shared";
import { sportEmoji } from "@/lib/sports";
import { MenuHeading } from "./side-menu";

/**
 * The "All sports" button of the match filters. It opens a sheet from the bottom of the screen:
 * All matches / Starting soon / Live now, then every sport with its match and live counts,
 * then Zoom Football and Virtual Soccer.
 */
export function SportsSheet({
  sports,
  sport,
  onPick,
  trigger,
}: {
  sports: Sport[];
  sport?: string;
  onPick: (slug: string | undefined) => void;
  trigger?: (open: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const current = sports.find((s) => s.slug === sport);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [open]);

  const pick = (slug: string | undefined) => {
    setOpen(false);
    onPick(slug);
  };

  return (
    <>
      {trigger ? (
        trigger(() => setOpen(true))
      ) : (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-label={`Sport: ${current?.name ?? "All sports"}`}
          className="flex h-11 w-full min-w-0 items-center gap-2 rounded-xl border border-line bg-white pl-2.5 pr-2 text-left text-[13px] font-semibold text-ink shadow-sm transition hover:border-brand-500 sm:text-sm lg:h-12"
        >
          <span className="shrink-0 text-base" aria-hidden>
            {current ? sportEmoji(current.icon) : "🏆"}
          </span>
          <span className="min-w-0 flex-1 truncate">
            {current?.name ?? "All sports"}
          </span>
          <ChevronDown className="size-4 shrink-0 text-muted" aria-hidden />
        </button>
      )}
      {open &&
        createPortal(
          <div
            className="fixed inset-0 z-50"
            role="dialog"
            aria-modal="true"
            aria-label="Sports"
          >
            <button
              className="absolute inset-0 bg-navy-900/60 backdrop-blur-[2px]"
              aria-label="Close sports"
              onClick={() => setOpen(false)}
            />
            <section className="absolute inset-x-0 bottom-0 mx-auto flex max-h-[88vh] max-w-2xl flex-col rounded-t-3xl border-t-2 border-go-600 bg-white shadow-2xl sm:bottom-auto sm:top-1/2 sm:-translate-y-1/2 sm:rounded-3xl sm:border-2">
              <div className="flex items-center justify-between px-4 pb-1 pt-4">
                <MenuHeading>Sports</MenuHeading>
                <button
                  onClick={() => setOpen(false)}
                  className="grid size-10 place-items-center rounded-lg text-ink hover:bg-surface"
                  aria-label="Close sports"
                >
                  <X className="size-6" />
                </button>
              </div>
              <div className="overflow-y-auto overscroll-contain px-4 pb-6">
                <SportsPanel
                  sports={sports}
                  sport={sport}
                  onPick={pick}
                  onLeave={() => setOpen(false)}
                />
              </div>
            </section>
          </div>,
          document.body,
        )}
    </>
  );
}

/** The Sports chooser: three tiles, a sport search, every sport with its counts, then Zoom and Virtual. */
export function SportsPanel({
  sports,
  sport,
  onPick,
  onLeave,
}: {
  sports: Sport[];
  sport?: string;
  onPick: (slug: string | undefined) => void;
  onLeave?: () => void;
}) {
  const [q, setQ] = useState("");
  const total = sports.reduce((n, s) => n + s.eventCount, 0);
  const live = sports.reduce((n, s) => n + (s.liveCount ?? 0), 0);
  const soon = sports.reduce((n, s) => n + (s.soonCount ?? 0), 0);
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return t ? sports.filter((s) => s.name.toLowerCase().includes(t)) : sports;
  }, [q, sports]);
  const pick = (slug: string | undefined) => {
    setQ("");
    onPick(slug);
  };
  const tile =
    "relative flex flex-col items-center justify-center gap-1 rounded-2xl border px-1 py-3 text-center transition";
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-3 gap-2.5">
        <button
          type="button"
          onClick={() => pick(undefined)}
          aria-pressed={!sport}
          className={`${tile} ${!sport ? "border-go-600 bg-go-50" : "border-line bg-surface hover:border-brand-500"}`}
        >
          <ListOrdered className="size-6 text-brand-600" aria-hidden />
          <span className="text-[14px] font-bold text-ink">All matches</span>
          <span className="text-[13px] font-semibold tabular-nums text-muted">
            {total}
          </span>
        </button>
        <Link
          href="/upcoming"
          onClick={onLeave}
          className={`${tile} border-line bg-surface hover:border-brand-500`}
        >
          <Clock3 className="size-6 text-brand-600" aria-hidden />
          <span className="text-[14px] font-bold text-ink">Starting soon</span>
          <span className="text-[13px] font-semibold text-muted">
            Next 3 h{soon > 0 ? ` · ${soon}` : ""}
          </span>
        </Link>
        <Link
          href="/live"
          onClick={onLeave}
          className={`${tile} border-go-600 bg-surface hover:border-go-600`}
        >
          {live > 0 && (
            <span
              className="absolute right-2.5 top-2.5 size-2.5 animate-pulse rounded-full bg-red-600"
              aria-hidden
            />
          )}
          <Tv className="size-6 text-go-600" aria-hidden />
          <span className="text-[14px] font-bold text-ink">Live now</span>
          <span className="text-[13px] font-semibold tabular-nums text-muted">
            {live > 0 ? `${live} in play` : "None right now"}
          </span>
        </Link>
      </div>

      {sports.length > 5 && (
        <label className="flex items-center gap-2 rounded-xl border border-line bg-surface px-3 py-2.5 focus-within:border-brand-500">
          <Search className="size-4.5 shrink-0 text-muted" aria-hidden />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            type="search"
            placeholder="Find a sport"
            aria-label="Find a sport"
            className="min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-muted"
          />
        </label>
      )}

      <ul
        className="overflow-hidden rounded-2xl border border-line"
        aria-label="Sports list"
      >
        {shown.map((s) => (
          <li key={s.slug} className="border-b border-line last:border-b-0">
            <button
              type="button"
              onClick={() => pick(s.slug)}
              aria-pressed={s.slug === sport}
              className={`flex w-full items-center gap-3.5 px-4 py-3.5 text-left ${s.slug === sport ? "bg-brand-50" : "hover:bg-surface"}`}
            >
              <span className="text-2xl" aria-hidden>
                {sportEmoji(s.icon)}
              </span>
              <span className="min-w-0 flex-1 truncate text-[17px] font-semibold text-ink">
                {s.name}
              </span>
              {(s.liveCount ?? 0) > 0 && (
                <span className="shrink-0 rounded-full bg-red-600 px-2 text-[11px] font-bold leading-5 text-white">
                  {s.liveCount} live
                </span>
              )}
              <span className="shrink-0 text-[17px] font-bold tabular-nums text-ink">
                {s.eventCount}
              </span>
              <ChevronRight
                className="size-4.5 shrink-0 text-muted"
                aria-hidden
              />
            </button>
          </li>
        ))}
        {shown.length === 0 && (
          <li className="px-4 py-3.5 text-sm text-muted">
            No sport matches “{q}”.
          </li>
        )}
        <li className="border-t border-line">
          <Link
            href="/zoom-football"
            onClick={onLeave}
            className="flex items-center gap-3.5 px-4 py-3.5 hover:bg-surface"
          >
            <Zap className="size-6 text-go-600" aria-hidden />
            <span className="min-w-0 flex-1 truncate text-[17px] font-semibold text-ink">
              Zoom Football
            </span>
            <span className="shrink-0 text-[14px] text-muted">
              Round the clock
            </span>
            <ChevronRight
              className="size-4.5 shrink-0 text-muted"
              aria-hidden
            />
          </Link>
        </li>
        <li className="border-t border-line">
          <Link
            href="/virtual"
            onClick={onLeave}
            className="flex items-center gap-3.5 px-4 py-3.5 hover:bg-surface"
          >
            <Monitor className="size-6 text-brand-600" aria-hidden />
            <span className="min-w-0 flex-1 truncate text-[17px] font-semibold text-ink">
              Virtual Soccer
            </span>
            <span className="shrink-0 text-[14px] text-muted">
              Every few minutes
            </span>
            <ChevronRight
              className="size-4.5 shrink-0 text-muted"
              aria-hidden
            />
          </Link>
        </li>
      </ul>
    </div>
  );
}
