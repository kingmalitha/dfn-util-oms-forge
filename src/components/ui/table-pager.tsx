import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";

export const PAGE_SIZE = 10;

/** Page state for a list: the current slice, with the page reset to 1 when `resetKey` changes and clamped when the list shrinks. */
export function usePaged<T>(items: readonly T[], resetKey: unknown = "", size = PAGE_SIZE) {
  const [page, setPage] = useState(0);
  const pages = Math.max(1, Math.ceil(items.length / size));
  useEffect(() => setPage(0), [resetKey]);
  const current = Math.min(page, pages - 1);
  return { page: current, setPage, pages, total: items.length, size, slice: items.slice(current * size, current * size + size) };
}

interface Props {
  page: number;
  pages: number;
  total: number;
  size?: number;
  onPage: (p: number) => void;
}

/** Compact pager: previous / next and "1-10 of 34". Hidden when everything fits on one page. */
export function TablePager({ page, pages, total, size = PAGE_SIZE, onPage }: Props) {
  if (total <= size) return null;
  const from = page * size + 1;
  const to = Math.min(total, (page + 1) * size);
  return (
    <div className="flex items-center justify-end gap-2 border-t px-3 py-1.5 text-xs">
      <span className="text-muted-foreground mr-1 tabular-nums">
        {from}–{to} of {total}
      </span>
      <Button type="button" size="icon" variant="outline" className="size-6" disabled={page <= 0} aria-label="Previous page" onClick={() => onPage(page - 1)}>
        <ChevronLeft className="size-3.5" />
      </Button>
      <Button type="button" size="icon" variant="outline" className="size-6" disabled={page >= pages - 1} aria-label="Next page" onClick={() => onPage(page + 1)}>
        <ChevronRight className="size-3.5" />
      </Button>
    </div>
  );
}
