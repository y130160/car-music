/**
 * מוזיקה לרכב – Worker ל-Cloudflare R2
 * -------------------------------------------------
 * אחד לכל חשבון Cloudflare. ה-Worker גם מחזיר את רשימת השירים וגם מזרים את הקבצים עצמם,
 * כך שלא צריך להפעיל Public Access על ה-Bucket (ולא נתקלים במגבלות של r2.dev).
 *
 * חיבור: Worker → Settings → Bindings → Add → R2 bucket.
 * אפשר לחבר כמה Buckets לאותו Worker (כל שם משתנה שתרצה, למשל MUSIC1, MUSIC2).
 * ה-Worker מזהה לבד את כל ה-Buckets המחוברים.
 *
 * כתובות:
 *   https://<worker>.workers.dev/            → רשימת השירים (JSON) – את זה מוסיפים באפליקציה
 *   https://<worker>.workers.dev/?refresh=1  → רשימה בלי מטמון
 *   https://<worker>.workers.dev/f/<BINDING>/<path>  → הזרמת שיר (תומך בדילוג/Range)
 *
 * מבנה ב-Bucket:  חסידי/אברהם פריד - ניגון שמחה.mp3
 * התיקייה הראשונה בנתיב היא הקטגוריה; קובץ בשורש מקבל "כללי".
 */

const SOURCE_NAME = "R2";            // שם המקור שיופיע באפליקציה
const CACHE_SECONDS = 300;           // כמה זמן לשמור את הרשימה לפני סריקה מחדש
const AUDIO_EXT = /\.(mp3|m4a|aac|wav|flac|ogg|opus)$/i;

const CORS = { "Access-Control-Allow-Origin": "*" };

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const buckets = findBuckets(env);

    if (url.pathname.startsWith("/f/")) return serveFile(request, url, buckets);

    if (url.pathname === "/" || url.pathname === "/songs.json") {
      const cache = caches.default;
      const cacheKey = new Request(url.origin + "/__songs_cache");
      if (url.searchParams.get("refresh") !== "1") {
        const hit = await cache.match(cacheKey);
        if (hit) return hit;
      }
      const songs = await listSongs(url.origin, buckets);
      const res = new Response(JSON.stringify(songs), {
        headers: {
          ...CORS,
          "Content-Type": "application/json;charset=UTF-8",
          "Cache-Control": `public, max-age=${CACHE_SECONDS}`,
        },
      });
      ctx.waitUntil(cache.put(cacheKey, res.clone()));
      return res;
    }
    return new Response("Not found", { status: 404, headers: CORS });
  },
};

// כל binding שנראה כמו R2 bucket
function findBuckets(env) {
  const out = {};
  for (const [name, val] of Object.entries(env)) {
    if (val && typeof val.list === "function" && typeof val.get === "function" && typeof val.head === "function") {
      out[name] = val;
    }
  }
  return out;
}

async function listSongs(origin, buckets) {
  const songs = [];
  for (const [binding, bucket] of Object.entries(buckets)) {
    let cursor;
    do {
      // list() מחזיר עד 1000 בכל פעם – ממשיכים עם cursor עד הסוף
      const page = await bucket.list({ cursor, limit: 1000 });
      for (const obj of page.objects) {
        if (!AUDIO_EXT.test(obj.key)) continue;
        const parts = obj.key.split("/");
        const fileName = parts[parts.length - 1];
        const category = parts.length > 1 ? parts[0] : "כללי";
        const raw = fileName.replace(/\.[^/.]+$/, "");
        let artist = "", title = raw;
        const dash = raw.indexOf(" - ");
        if (dash > 0) {
          artist = raw.slice(0, dash).trim();
          title = raw.slice(dash + 3).trim();
        }
        songs.push({
          id: `r2:${binding}:${obj.key}`,
          title,
          artist,
          category,
          source: SOURCE_NAME,
          url: `${origin}/f/${encodeURIComponent(binding)}/${obj.key.split("/").map(encodeURIComponent).join("/")}`,
        });
      }
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);
  }
  songs.sort((a, b) => (a.category + a.artist + a.title).localeCompare(b.category + b.artist + b.title, "he"));
  return songs;
}

async function serveFile(request, url, buckets) {
  const rest = url.pathname.slice(3); // אחרי "/f/"
  const slash = rest.indexOf("/");
  if (slash < 0) return new Response("Bad path", { status: 400, headers: CORS });
  const binding = decodeURIComponent(rest.slice(0, slash));
  const key = rest.slice(slash + 1).split("/").map(decodeURIComponent).join("/");
  const bucket = buckets[binding];
  if (!bucket) return new Response("Unknown bucket", { status: 404, headers: CORS });

  const rangeHeader = request.headers.get("Range");
  const obj = await bucket.get(key, rangeHeader ? { range: request.headers } : undefined);
  if (!obj) return new Response("Not found", { status: 404, headers: CORS });

  const headers = new Headers(CORS);
  obj.writeHttpMetadata(headers);
  headers.set("ETag", obj.httpEtag);
  headers.set("Accept-Ranges", "bytes");
  headers.set("Cache-Control", "public, max-age=86400");
  if (!headers.has("Content-Type")) headers.set("Content-Type", guessType(key));

  if (rangeHeader && obj.range) {
    const offset = obj.range.offset ?? 0;
    const length = obj.range.length ?? obj.size - offset;
    headers.set("Content-Range", `bytes ${offset}-${offset + length - 1}/${obj.size}`);
    headers.set("Content-Length", String(length));
    return new Response(request.method === "HEAD" ? null : obj.body, { status: 206, headers });
  }
  headers.set("Content-Length", String(obj.size));
  return new Response(request.method === "HEAD" ? null : obj.body, { status: 200, headers });
}

function guessType(key) {
  const ext = key.split(".").pop().toLowerCase();
  return { mp3: "audio/mpeg", m4a: "audio/mp4", aac: "audio/aac", wav: "audio/wav", flac: "audio/flac", ogg: "audio/ogg", opus: "audio/ogg" }[ext] || "application/octet-stream";
}
