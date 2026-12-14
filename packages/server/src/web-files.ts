// The web viewer's static files on the viewer origin (13-web-viewer/01-origins §2, §3): the built
// application, from one directory. A file there is served as it is; a path that names no file and
// has no extension is a client-side route, answered with the entry page; anything else is 404.
// Nothing outside the directory is reachable: the path is decoded once, its segments checked (no
// `.` or `..`, no hidden name, no NUL or backslash), and the file must be a regular file inside
// the directory once its links are resolved.

import { readFile, realpath, stat } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, join, sep } from "node:path";

/**
 * The viewer's pages' policy (01-origins §3): its own scripts, styles and connections only, no
 * inline script or style, no eval, not framed, no form posted elsewhere.
 */
export const VIEWER_CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "form-action 'self'",
  "base-uri 'none'",
  "object-src 'none'",
].join("; ");

/** The headers of every response on the viewer origin (01-origins §3). */
export const VIEWER_HEADERS: Readonly<Record<string, string>> = {
  "content-security-policy": VIEWER_CONTENT_SECURITY_POLICY,
  "x-content-type-options": "nosniff",
  "referrer-policy": "same-origin",
  "cross-origin-opener-policy": "same-origin",
};

/** The headers `/web/…`'s answers add (01-origins §3). */
export const VIEWER_API_HEADERS: Readonly<Record<string, string>> = {
  "cache-control": "no-store",
  "cross-origin-resource-policy": "same-origin",
};

const TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ico": "image/x-icon",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};

/** A file the build named with its content's hash (`assets/<name>-<hash>.<ext>`): never changes. */
const HASHED = /^assets\/[^/]+-[A-Za-z0-9_-]{8,}\.[a-z0-9]+$/;

/** The path's segments, decoded once and checked; undefined for one that may not name a file. */
function segments(path: string): string[] | undefined {
  let decoded: string;
  try {
    decoded = decodeURIComponent(path);
  } catch {
    return undefined;
  }
  if (!decoded.startsWith("/") || decoded.includes("\0") || decoded.includes("\\"))
    return undefined;
  const parts = decoded.slice(1).split("/");
  if (parts.length === 1 && parts[0] === "") return [];
  for (const p of parts) if (p === "" || p.startsWith(".")) return undefined;
  return parts;
}

/** The regular file at `parts` inside `root`, or undefined. */
async function fileIn(root: string, parts: readonly string[]): Promise<string | undefined> {
  if (parts.length === 0) return undefined;
  try {
    const real = await realpath(join(root, ...parts));
    if (!real.startsWith(root + sep)) return undefined;
    return (await stat(real)).isFile() ? real : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Answers a GET or HEAD on the viewer origin from `root` (an absolute path, links resolved):
 * a file, the entry page for a client-side route, or 404; other methods 405. Gives the status.
 */
export async function serveWebFile(
  req: IncomingMessage,
  res: ServerResponse,
  root: string,
  path: string,
): Promise<number> {
  for (const [k, v] of Object.entries(VIEWER_HEADERS)) res.setHeader(k, v);
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, { allow: "GET, HEAD", "content-length": 0 });
    res.end();
    return 405;
  }
  const parts = segments(path);
  let file = parts === undefined ? undefined : await fileIn(root, parts);
  let rel = parts?.join("/") ?? "";
  // A client-side route (`/artifacts/{id}`): no extension, no file; the entry page answers it.
  if (file === undefined && parts !== undefined && extname(rel) === "") {
    file = await fileIn(root, ["index.html"]);
    rel = "index.html";
  }
  const type = file === undefined ? undefined : TYPES[extname(file).toLowerCase()];
  if (file === undefined || type === undefined) {
    res.writeHead(404, { "content-length": 0, "cache-control": "no-store" });
    res.end();
    return 404;
  }
  const body = await readFile(file);
  res.writeHead(200, {
    "content-type": type,
    "content-length": body.length,
    "cache-control": HASHED.test(rel) ? "public, max-age=31536000, immutable" : "no-cache",
  });
  res.end(req.method === "HEAD" ? undefined : body);
  return 200;
}
