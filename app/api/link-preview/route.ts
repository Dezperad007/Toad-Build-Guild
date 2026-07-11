import { NextResponse } from "next/server";

// Fetches OpenGraph metadata for a URL so shared links render as rich
// embed cards (image, title, description) in the feed. Results are
// cached in-memory per server instance.

const cache = new Map<string, { data: Preview; at: number }>();
const TTL = 1000 * 60 * 30; // 30 minutes

type Preview = {
  url: string;
  title: string | null;
  description: string | null;
  image: string | null;
  siteName: string | null;
};

// Basic SSRF guard: only public http(s) hosts.
function isSafeUrl(u: URL): boolean {
  if (u.protocol !== "http:" && u.protocol !== "https:") return false;
  const host = u.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".local") || host.endsWith(".internal")) return false;
  // Reject IP literals in private/reserved ranges.
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) {
    const [a, b] = host.split(".").map(Number);
    if (a === 10 || a === 127 || a === 0 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254)) return false;
  }
  if (host === "[::1]" || host.startsWith("fd") || host.startsWith("fe80")) return false;
  return true;
}

function extractMeta(html: string, prop: string): string | null {
  // Matches <meta property="og:x" content="..."> in either attribute order.
  const re1 = new RegExp(`<meta[^>]+(?:property|name)=["']${prop}["'][^>]+content=["']([^"']*)["']`, "i");
  const re2 = new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]+(?:property|name)=["']${prop}["']`, "i");
  const m = html.match(re1) || html.match(re2);
  return m ? decodeEntities(m[1].trim()) || null : null;
}

function decodeEntities(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;|&apos;/g, "'");
}

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const raw = searchParams.get("url");
  if (!raw) return NextResponse.json({ error: "url required" }, { status: 400 });

  let target: URL;
  try {
    target = new URL(raw.startsWith("www.") ? `https://${raw}` : raw);
  } catch {
    return NextResponse.json({ error: "invalid url" }, { status: 400 });
  }
  if (!isSafeUrl(target)) {
    return NextResponse.json({ error: "url not allowed" }, { status: 400 });
  }

  const key = target.href;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) {
    return NextResponse.json(hit.data);
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    const res = await fetch(target.href, {
      signal: controller.signal,
      redirect: "follow",
      headers: {
        // Some sites only serve OG tags to crawlers/browsers.
        "User-Agent": "Mozilla/5.0 (compatible; ToadBuildGuild/1.0; +https://toad-build-guild.xyz)",
        Accept: "text/html,application/xhtml+xml",
      },
    });
    clearTimeout(timer);

    const type = res.headers.get("content-type") || "";
    if (!res.ok || !type.includes("text/html")) {
      const data: Preview = { url: key, title: null, description: null, image: null, siteName: target.hostname };
      cache.set(key, { data, at: Date.now() });
      return NextResponse.json(data);
    }

    // Only read the head-ish portion; OG tags live near the top.
    const html = (await res.text()).slice(0, 120_000);

    let image = extractMeta(html, "og:image") || extractMeta(html, "twitter:image");
    if (image && image.startsWith("/")) image = `${target.origin}${image}`;

    const titleTag = html.match(/<title[^>]*>([^<]*)<\/title>/i);
    const data: Preview = {
      url: key,
      title: extractMeta(html, "og:title") || (titleTag ? decodeEntities(titleTag[1].trim()) : null),
      description: extractMeta(html, "og:description") || extractMeta(html, "description"),
      image,
      siteName: extractMeta(html, "og:site_name") || target.hostname,
    };
    cache.set(key, { data, at: Date.now() });
    return NextResponse.json(data);
  } catch {
    const data: Preview = { url: key, title: null, description: null, image: null, siteName: target.hostname };
    cache.set(key, { data, at: Date.now() });
    return NextResponse.json(data);
  }
}
