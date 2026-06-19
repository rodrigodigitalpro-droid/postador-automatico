import { z } from "zod";

export const PublishPayloadSchema = z.discriminatedUnion("format", [
  z.object({
    format: z.literal("image"),
    mediaUrl: z.string().url(),
    caption: z.string().max(2200),
    hashtags: z.array(z.string()).max(30),
    clientConfig: z.unknown(), // validado via ClientConfigSchema dentro da task
  }),
  z.object({
    format: z.literal("carousel"),
    mediaUrls: z.array(z.string().url()).min(2).max(10),
    caption: z.string().max(2200),
    hashtags: z.array(z.string()).max(30),
    clientConfig: z.unknown(),
  }),
  z.object({
    format: z.literal("reel"),
    mediaUrl: z.string().url(),
    caption: z.string().max(2200),
    hashtags: z.array(z.string()).max(30),
    // W-41 — capa/thumbnail do reel (cover_url do REELS). Opcional: sem ela, a
    // publicação se comporta como hoje (sem cover_url).
    coverUrl: z.string().url().optional(),
    clientConfig: z.unknown(),
  }),
]);

export type PublishPayload = z.infer<typeof PublishPayloadSchema>;

export interface PublishResult {
  instagramMediaId: string;
  format: "image" | "carousel" | "reel";
  publishedAt: string; // ISO 8601
}
