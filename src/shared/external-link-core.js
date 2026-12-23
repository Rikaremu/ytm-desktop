"use strict";

function parseExternalMusicUrl(raw) {
  if (typeof raw !== "string") return null;
  const cleaned = raw.replace(/[\u200B-\u200D\uFEFF]/g, "").trim();
  if (!cleaned || cleaned.length > 600) return null;

  // Extract first URL-like token if wrapped in share text
  const urlMatch = cleaned.match(/https?:\/\/[^\s<>"']+/i);
  const candidate = urlMatch
    ? urlMatch[0].replace(/[),.;!?]+$/, "")
    : /^(?:open\.spotify\.com|soundcloud\.com|m\.soundcloud\.com|music\.apple\.com|[a-z0-9-]+\.bandcamp\.com)\//i.test(cleaned)
      ? `https://${cleaned}`
      : null;
  if (!candidate) return null;

  let u;
  try {
    u = new URL(candidate);
  } catch (_) {
    return null;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  const host = u.hostname.toLowerCase();
  const pathname = u.pathname || "/";

  if (host === "open.spotify.com" || host === "play.spotify.com") {
    const m = pathname.match(/^\/(?:intl-[a-z-]+\/)?track\/([a-zA-Z0-9]{10,32})/);
    if (m) {
      return {
        provider: "spotify",
        providerLabel: "Spotify",
        id: m[1],
        url: `https://open.spotify.com/track/${m[1]}`,
        oembedUrl: `https://open.spotify.com/oembed?url=${encodeURIComponent(`https://open.spotify.com/track/${m[1]}`)}`,
      };
    }
    return null;
  }

  if (host === "soundcloud.com" || host === "www.soundcloud.com" || host === "m.soundcloud.com") {
    const segs = pathname.split("/").filter(Boolean);
    if (segs.length >= 2 && !["discover", "stream", "search", "sets", "you", "upload", "charts"].includes(segs[0].toLowerCase())) {
      if (segs[1].toLowerCase() === "sets") return null;
      const cleanUrl = `https://soundcloud.com/${segs[0]}/${segs[1]}`;
      return {
        provider: "soundcloud",
        providerLabel: "SoundCloud",
        id: `${segs[0]}/${segs[1]}`,
        url: cleanUrl,
        oembedUrl: `https://soundcloud.com/oembed?format=json&url=${encodeURIComponent(cleanUrl)}`,
      };
    }
    return null;
  }

  if (host === "music.apple.com") {
    if (/\/(?:song|album)\//.test(pathname)) {
      const cleanUrl = `https://music.apple.com${pathname}${u.searchParams.get("i") ? `?i=${encodeURIComponent(u.searchParams.get("i"))}` : ""}`;
      return {
        provider: "apple",
        providerLabel: "Apple Music",
        id: pathname,
        url: cleanUrl,
        oembedUrl: null,
      };
    }
    return null;
  }

  if (host.endsWith(".bandcamp.com") && pathname.startsWith("/track/")) {
    const cleanUrl = `https://${host}${pathname}`;
    return {
      provider: "bandcamp",
      providerLabel: "Bandcamp",
      id: `${host}${pathname}`,
      url: cleanUrl,
      oembedUrl: null,
    };
  }

  return null;
}

function decodeHtmlEntities(str) {
  return String(str || "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .trim();
}

function extractOgMetadataFromHtml(html, provider) {
  if (typeof html !== "string" || !html) return { title: "", artist: "" };
  const readMeta = (prop) => {
    const r1 = new RegExp(`<meta[^>]+(?:property|name)=["']${prop}["'][^>]+content=["']([^"']+)["']`, "i");
    const r2 = new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${prop}["']`, "i");
    const m = html.match(r1) || html.match(r2);
    return m ? decodeHtmlEntities(m[1]) : "";
  };
  let title = readMeta("og:title");
  const desc = readMeta("og:description");
  const image = readMeta("og:image");
  let artist = "";

  if (!title) {
    const tm = html.match(/<title[^>]*>([^<]+)<\/title>/i);
    if (tm) title = decodeHtmlEntities(tm[1]);
  }

  if (provider === "spotify") {
    // og:description is often "Artist · Song · 2024" or "Listen to X on Spotify. Artist · Song"
    title = title.replace(/\s*[-|]\s*song(?: and lyrics)? by\s+(.+?)\s*\|\s*Spotify$/i, (_m, a) => {
      artist = a.trim();
      return "";
    }).replace(/\s*\|\s*Spotify$/i, "").trim();
    if (!artist && desc) {
      const m = desc.match(/^(?:Listen to .+? on Spotify\.\s*)?([^·•|]+)/i);
      if (m) artist = m[1].trim();
    }
  } else if (provider === "apple") {
    title = title.replace(/\s+on Apple Music$/i, "").trim();
    const byMatch = title.match(/^(.+?)\s+by\s+(.+)$/i);
    if (byMatch) {
      title = byMatch[1].trim();
      artist = byMatch[2].trim();
    }
  } else if (provider === "bandcamp") {
    const byMatch = title.match(/^(.+?),\s*by\s+(.+)$/i);
    if (byMatch) {
      title = byMatch[1].trim();
      artist = byMatch[2].trim();
    }
  } else if (provider === "soundcloud") {
    const byMatch = title.match(/^(.+?)\s+by\s+(.+)$/i);
    if (byMatch) {
      title = byMatch[1].trim();
      artist = byMatch[2].trim();
    }
  }

  if (!artist && desc && !provider) {
    const m = desc.match(/^([^·•|]+)/);
    if (m) artist = m[1].trim();
  }

  return { title: title.slice(0, 140), artist: artist.slice(0, 80), image: image.slice(0, 512) };
}

module.exports = {
  parseExternalMusicUrl,
  extractOgMetadataFromHtml,
};
