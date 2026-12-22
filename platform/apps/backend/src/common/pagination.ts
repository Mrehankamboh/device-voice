/** Optional ?limit=&cursor= on list routes. With neither, a list returns everything, as it always has. */
export interface PageQuery {
  limit?: string;
  cursor?: string;
}

export const MAX_PAGE = 100;

/**
 * Prisma arguments for one page. The cursor is the id of the last row of the previous page.
 * Lists also sort by id after createdAt, so rows made in the same millisecond keep a stable order.
 */
export function pageArgs(query: PageQuery = {}): { take?: number; skip?: number; cursor?: { id: string } } {
  const raw = Number.parseInt(String(query.limit ?? ""), 10);
  const take = Number.isFinite(raw) && raw > 0 ? Math.min(raw, MAX_PAGE) : undefined;
  const cursor = typeof query.cursor === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(query.cursor) ? query.cursor : "";
  if (!take && !cursor) return {};
  return {
    ...(take ? { take } : {}),
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
  };
}
