export const DEFAULT_LIMIT = 10;
export const MAX_LIMIT = 25;
export const MAX_QUERY_LENGTH = 200;

export type BookmarkRequest =
  | { tool: "search_bookmarks"; query: string; limit?: number }
  | { tool: "list_bookmarks"; limit?: number }
  | { tool: "get_bookmark"; id: string };

export interface Bookmark {
  readonly id: string;
  readonly title: string;
  readonly url: string;
}

export interface BookmarkResult {
  readonly bookmarks: readonly Bookmark[];
  readonly truncated: boolean;
}
