import "server-only";
import { sql } from "@/lib/db";

// CPP videos hosted on Vimeo. Accepts the usual Vimeo links: vimeo.com/123, vimeo.com/123/abcdef (unlisted),
// vimeo.com/manage/videos/123, player.vimeo.com/video/123?h=abcdef, or the embed code.
export function parseVimeo(input: string): { id: string; hash: string | null } | null {
  const s = input.trim();
  const player = s.match(/player\.vimeo\.com\/video\/(\d{5,12})(?:[^"'\s]*?[?&]h=([0-9a-f]{6,20}))?/i);
  if (player) return { id: player[1], hash: player[2] || null };
  const page = s.match(/vimeo\.com\/(?:manage\/videos\/|channels\/[\w-]+\/|groups\/[\w-]+\/videos\/)?(\d{5,12})(?:\/([0-9a-f]{6,20}))?/i);
  if (page) return { id: page[1], hash: page[2] || null };
  return null;
}

export const vimeoEmbed = (id: string, hash: string | null) =>
  `https://player.vimeo.com/video/${id}?${hash ? `h=${hash}&` : ""}dnt=1&title=0&byline=0&portrait=0`;
export const vimeoLink = (id: string, hash: string | null) => `https://vimeo.com/${id}${hash ? `/${hash}` : ""}`;

export type CppVideo = { id: string; title: string; description: string | null; category: string | null; vimeo_id: string; vimeo_hash: string | null; sort: number; published: boolean; created_at: Date; updated_at: Date };

export async function cppVideos(publishedOnly: boolean) {
  return sql()<CppVideo[]>`select id, title, description, category, vimeo_id, vimeo_hash, sort, published, created_at, updated_at from cpp_videos
    ${publishedOnly ? sql()`where published` : sql()``} order by lower(coalesce(category, '')), sort, created_at desc`;
}
