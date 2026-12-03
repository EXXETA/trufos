import { z } from 'zod';

/**
 * The parts of a HAR entry that are imported, see the
 * [HAR 1.2 spec](https://w3c.github.io/web-performance/specs/HAR/Overview.html). Everything else,
 * e.g. the response and the timings, is ignored.
 */

const HarHeader = z.object({ name: z.string(), value: z.string() });
export type HarHeader = z.infer<typeof HarHeader>;

const HarParam = z.object({
  name: z.string(),
  value: z.string().optional(),
  /** The name of an uploaded file. Its content is not part of the HAR file. */
  fileName: z.string().optional(),
  contentType: z.string().optional(),
});
export type HarParam = z.infer<typeof HarParam>;

const HarPostData = z.object({
  mimeType: z.string().optional(),
  text: z.string().optional(),
  /** The fields of url-encoded or multipart form data. */
  params: z.array(HarParam).optional(),
});
export type HarPostData = z.infer<typeof HarPostData>;

export const HarEntry = z.object({
  request: z.object({
    method: z.string(),
    url: z.string(),
    headers: z.array(HarHeader).default([]),
    postData: HarPostData.optional(),
  }),
});
export type HarEntry = z.infer<typeof HarEntry>;
