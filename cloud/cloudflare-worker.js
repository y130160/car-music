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
 * ניהול: https://<worker>.workers.dev/admin  – דף העלאה, מחיקה והעברה בין קטגוריות.
 *   הסיסמה: Worker → Settings → Variables and Secrets → Add → Secret בשם ADMIN_PASSWORD.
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

    // ---- דף ניהול והעלאה ----
    if (url.pathname === "/admin" || url.pathname === "/admin/") {
      return new Response(ADMIN_HTML, { headers: { "Content-Type": "text/html;charset=UTF-8", "Cache-Control": "no-store" } });
    }
    if (url.pathname.startsWith("/api/")) return adminApi(request, url, env, buckets, ctx);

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

// ---------- API לניהול (מוגן בסיסמה ADMIN_PASSWORD) ----------
async function adminApi(request, url, env, buckets, ctx) {
  const pass = env.ADMIN_PASSWORD;
  const given = request.headers.get("X-Admin-Key") || "";
  if (!pass) return new Response("לא הוגדרה סיסמה (ADMIN_PASSWORD) ב-Worker", { status: 401 });
  if (!safeEqual(given, pass)) return new Response("סיסמה שגויה", { status: 401 });

  const names = Object.keys(buckets);
  if (!names.length) return new Response("אין Bucket מחובר", { status: 500 });
  const bucket = buckets[url.searchParams.get("bucket") || names[0]] || buckets[names[0]];
  const purge = () => ctx.waitUntil(caches.default.delete(new Request(url.origin + "/__songs_cache")));
  const okKey = k => k && !k.startsWith("/") && !k.includes("..") && k.length < 900;

  if (url.pathname === "/api/list" && request.method === "GET") {
    const out = [];
    let cursor;
    do {
      const page = await bucket.list({ cursor, limit: 1000 });
      for (const o of page.objects) out.push({ key: o.key, size: o.size, uploaded: o.uploaded });
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);
    return Response.json(out);
  }
  if (url.pathname === "/api/upload" && request.method === "PUT") {
    const key = url.searchParams.get("key");
    if (!okKey(key) || !AUDIO_EXT.test(key)) return new Response("שם קובץ לא תקין", { status: 400 });
    await bucket.put(key, request.body, { httpMetadata: { contentType: request.headers.get("Content-Type") || guessType(key) } });
    purge();
    return new Response("ok");
  }
  if (url.pathname === "/api/file" && request.method === "DELETE") {
    const key = url.searchParams.get("key");
    if (!okKey(key)) return new Response("bad key", { status: 400 });
    await bucket.delete(key);
    purge();
    return new Response("ok");
  }
  if (url.pathname === "/api/move" && request.method === "POST") {
    const { from, to } = await request.json();
    if (!okKey(from) || !okKey(to) || !AUDIO_EXT.test(to)) return new Response("bad key", { status: 400 });
    const obj = await bucket.get(from);
    if (!obj) return new Response("not found", { status: 404 });
    await bucket.put(to, obj.body, { httpMetadata: obj.httpMetadata });
    await bucket.delete(from);
    purge();
    return new Response("ok");
  }
  return new Response("Not found", { status: 404 });
}

function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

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

// דף הניהול (נוצר אוטומטית מ-admin.html)
const ADMIN_HTML = "<!DOCTYPE html>\n<html lang=\"he\" dir=\"rtl\">\n<head>\n<meta charset=\"utf-8\">\n<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n<title>מוזיקה לרכב – ניהול שירים</title>\n<style>\n  :root { --bg:#14121F; --panel:#1E1B2E; --hi:#2A2640; --accent:#F5B841; --text:#F2F0F7; --dim:#9C97B3; --bad:#FF8A80; --ok:#7CD992; }\n  * { box-sizing: border-box; }\n  body { margin:0; background:var(--bg); color:var(--text); font-family: system-ui, \"Segoe UI\", Arial, sans-serif; }\n  header { padding:16px 20px; background:var(--panel); display:flex; align-items:center; gap:12px; flex-wrap:wrap; }\n  header h1 { margin:0; font-size:22px; color:var(--accent); flex:1; }\n  main { max-width:1100px; margin:0 auto; padding:16px; }\n  .card { background:var(--panel); border-radius:14px; padding:16px; margin-bottom:16px; }\n  input, select, button { font: inherit; border-radius:10px; border:1px solid #3a3555; background:var(--hi); color:var(--text); padding:9px 12px; }\n  button { cursor:pointer; background:var(--accent); color:var(--bg); border:none; font-weight:700; }\n  button.ghost { background:var(--hi); color:var(--text); border:1px solid #3a3555; font-weight:400; }\n  button:disabled { opacity:.5; cursor:default; }\n  .drop { border:2px dashed #4a4470; border-radius:14px; padding:28px; text-align:center; color:var(--dim); }\n  .drop.over { border-color:var(--accent); color:var(--text); background:#221f35; }\n  .row { display:grid; grid-template-columns: 1.4fr 1fr 150px 90px 32px; gap:8px; align-items:center; padding:6px 0; border-bottom:1px solid #2c2843; }\n  .row input, .row select { width:100%; padding:7px 9px; }\n  .muted { color:var(--dim); font-size:14px; }\n  .bar { height:6px; background:#2c2843; border-radius:4px; overflow:hidden; }\n  .bar > div { height:100%; width:0; background:var(--accent); transition: width .2s; }\n  .status-ok { color:var(--ok); } .status-bad { color:var(--bad); }\n  .tools { display:flex; gap:8px; flex-wrap:wrap; align-items:center; margin:10px 0; }\n  details { background:var(--hi); border-radius:10px; margin:6px 0; padding:6px 12px; }\n  summary { cursor:pointer; font-weight:700; padding:4px 0; }\n  .song { display:flex; gap:8px; align-items:center; padding:5px 0; border-top:1px solid #34304d; font-size:15px; }\n  .song span { flex:1; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }\n  .song select { padding:4px 6px; font-size:13px; }\n  .x { background:transparent; color:var(--bad); border:none; font-size:18px; padding:0 6px; }\n  #login { max-width:420px; margin:60px auto; }\n  .hidden { display:none !important; }\n</style>\n</head>\n<body>\n<header>\n  <h1>🎵 מוזיקה לרכב – ניהול שירים</h1>\n  <span id=\"total\" class=\"muted\"></span>\n  <button class=\"ghost hidden\" id=\"logout\">יציאה</button>\n</header>\n\n<div id=\"login\" class=\"card\">\n  <h2 style=\"margin-top:0\">כניסה</h2>\n  <p class=\"muted\">הסיסמה שהגדרת ב-Cloudflare (ADMIN_PASSWORD).</p>\n  <div class=\"tools\"><input id=\"pw\" type=\"password\" placeholder=\"סיסמה\" style=\"flex:1\"><button id=\"loginBtn\">כניסה</button></div>\n  <div id=\"loginErr\" class=\"status-bad\"></div>\n</div>\n\n<main id=\"app\" class=\"hidden\">\n  <section class=\"card\">\n    <h2 style=\"margin-top:0\">העלאת שירים</h2>\n    <div id=\"drop\" class=\"drop\">\n      <div style=\"font-size:18px\">גוררים לכאן שירים או תיקיות שלמות</div>\n      <div class=\"muted\" style=\"margin:8px 0\">תיקייה בשם זמר ← הזמר נקבע לבד. אלבום בשם \"חנוכה\", \"מלווה מלכה\" וכו' ← הקטגוריה נקבעת לבד.</div>\n      <div class=\"tools\" style=\"justify-content:center\">\n        <button class=\"ghost\" id=\"pickFiles\">בחירת שירים</button>\n        <button class=\"ghost\" id=\"pickFolder\">בחירת תיקייה</button>\n      </div>\n      <input id=\"fileInput\" type=\"file\" accept=\"audio/*,.mp3,.m4a,.wav,.flac,.ogg,.aac\" multiple hidden>\n      <input id=\"folderInput\" type=\"file\" webkitdirectory multiple hidden>\n    </div>\n\n    <div id=\"queueBox\" class=\"hidden\">\n      <div class=\"tools\">\n        <span class=\"muted\">לכולם:</span>\n        <input id=\"allArtist\" placeholder=\"זמר לכל השירים (לא חובה)\">\n        <select id=\"allCat\"></select>\n        <button class=\"ghost\" id=\"applyAll\">החל על כולם</button>\n        <span style=\"flex:1\"></span>\n        <button id=\"uploadBtn\">⬆ העלאה</button>\n        <button class=\"ghost\" id=\"clearBtn\">ניקוי</button>\n      </div>\n      <div class=\"row muted\" style=\"border:none\"><div>שם השיר</div><div>זמר</div><div>קטגוריה</div><div>מצב</div><div></div></div>\n      <div id=\"queue\"></div>\n    </div>\n  </section>\n\n  <section class=\"card\">\n    <div class=\"tools\" style=\"margin-top:0\">\n      <h2 style=\"margin:0; flex:1\">השירים ברכב</h2>\n      <input id=\"search\" placeholder=\"חיפוש\">\n      <button class=\"ghost\" id=\"reload\">רענון</button>\n    </div>\n    <div id=\"library\" class=\"muted\">טוען...</div>\n  </section>\n</main>\n\n<script>\nconst CATS = [\"חסידי\",\"קצבי\",\"אידיש\",\"אקפלה\",\"רגוע\",\"חתונות\",\"מזרחי\",\"קרליבך\",\"אינסטרומנטלי\",\n  \"שבת\",\"מלווה מלכה\",\"ראש חודש\",\"חזנות\",\n  \"חנוכה\",\"טו בשבט\",\"פורים\",\"פסח\",\"לג בעומר\",\"שבועות\",\"תשעה באב\",\"ימים נוראים\",\"סליחות\",\"סוכות\",\"שמחת תורה\",\n  \"ילדים\",\"שיעורים\",\"כללי\"];\nconst KNOWN = [\n  [\"מלווה מלכה\",[\"מלווה מלכה\",\"מלוה מלכה\"]],[\"שבת\",[\"שבת\",\"זמירות\"]],[\"ראש חודש\",[\"ראש חודש\"]],[\"חזנות\",[\"חזנות\",\"חזן\"]],\n  [\"חנוכה\",[\"חנוכה\"]],[\"טו בשבט\",[\"טו בשבט\"]],[\"פורים\",[\"פורים\"]],[\"פסח\",[\"פסח\",\"הגדה\"]],[\"לג בעומר\",[\"לג בעומר\",\"מירון\"]],\n  [\"שבועות\",[\"שבועות\"]],[\"תשעה באב\",[\"תשעה באב\",\"קינות\"]],\n  [\"ימים נוראים\",[\"ימים נוראים\",\"ראש השנה\",\"יום כיפור\",\"יום הכיפורים\",\"אבינו מלכנו\",\"ונתנה תוקף\"]],[\"סליחות\",[\"סליחות\"]],\n  [\"סוכות\",[\"סוכות\",\"שמחת בית השואבה\"]],[\"שמחת תורה\",[\"שמחת תורה\"]],[\"חתונות\",[\"חתונה\",\"חתונות\",\"שמחות\"]],\n  [\"אקפלה\",[\"אקפלה\",\"ווקאלי\",\"ספירה\"]],[\"ילדים\",[\"ילדים\"]],[\"אידיש\",[\"אידיש\",\"אידישע\"]],[\"רגוע\",[\"רגוע\",\"נעימות\"]],\n  [\"קצבי\",[\"קצבי\",\"רקודים\",\"ריקודים\"]],[\"חסידי\",[\"חסידי\",\"ניגונים\",\"ניגוני\"]],[\"מזרחי\",[\"מזרחי\"]],[\"קרליבך\",[\"קרליבך\"]],\n  [\"אינסטרומנטלי\",[\"אינסטרומנטלי\"]],[\"שיעורים\",[\"שיעורים\",\"שיעור\"]]];\nconst AUDIO = /\\.(mp3|m4a|aac|wav|flac|ogg|opus|wma)$/i;\nconst norm = s => String(s).replace(/[\"'״׳`]/g,\"\").replace(/\\s+/g,\" \").trim();\nfunction matchCat(name){ const n=norm(name); for(const [c,ws] of KNOWN) for(const w of ws) if(n.includes(norm(w))) return c; return null; }\nconst $ = id => document.getElementById(id);\nlet PW = localStorage.getItem(\"cm_pw\") || \"\";\nlet queue = [];\nlet library = [];\n\nfunction catSelect(val){ const s=document.createElement(\"select\"); for(const c of CATS){ const o=document.createElement(\"option\"); o.value=o.textContent=c; if(c===val) o.selected=true; s.appendChild(o);} return s; }\n$(\"allCat\").replaceWith(Object.assign(catSelect(\"חסידי\"),{id:\"allCat\"}));\n\nasync function api(path, opts={}){\n  opts.headers = Object.assign({\"X-Admin-Key\": PW}, opts.headers||{});\n  const r = await fetch(path, opts);\n  if (r.status === 401) { showLogin(\"סיסמה שגויה\"); throw new Error(\"401\"); }\n  if (!r.ok) throw new Error(await r.text());\n  return r.headers.get(\"content-type\")?.includes(\"json\") ? r.json() : r.text();\n}\nfunction showLogin(err){ $(\"login\").classList.remove(\"hidden\"); $(\"app\").classList.add(\"hidden\"); $(\"logout\").classList.add(\"hidden\"); $(\"loginErr\").textContent = err||\"\"; }\nasync function tryLogin(){\n  try { await api(\"/api/list\"); localStorage.setItem(\"cm_pw\", PW);\n    $(\"login\").classList.add(\"hidden\"); $(\"app\").classList.remove(\"hidden\"); $(\"logout\").classList.remove(\"hidden\"); loadLibrary();\n  } catch(e){ if(e.message!==\"401\") showLogin(\"שגיאה: \"+e.message); }\n}\n$(\"loginBtn\").onclick = () => { PW = $(\"pw\").value; tryLogin(); };\n$(\"pw\").onkeydown = e => { if(e.key===\"Enter\") $(\"loginBtn\").click(); };\n$(\"logout\").onclick = () => { localStorage.removeItem(\"cm_pw\"); PW=\"\"; showLogin(); };\n\n// ---------- הוספת קבצים לתור ----------\nfunction parseFile(file, relPath){\n  const parts = (relPath || file.name).split(\"/\");\n  const fname = parts.pop();\n  const ext = (fname.match(/\\.[^.]+$/)||[\".mp3\"])[0];\n  let raw = fname.replace(/\\.[^.]+$/,\"\").replace(/^\\s*\\d{1,3}\\s*[-._)]*\\s*/,\"\").replace(/_/g,\" \").trim();\n  let artist = \"\", cat = null;\n  // תיקיות: הראשונה = זמר (אם היא לא שם קטגוריה), השאר = אלבומים שאולי מרמזים על קטגוריה\n  parts.forEach((p,i) => { const c = matchCat(p); if (c) cat = c; else if (i===0) artist = p; });\n  const d = raw.indexOf(\" - \");\n  if (d > 0 && !/^\\d+$/.test(raw.slice(0,d).trim())) {\n    const left = raw.slice(0,d).trim(), right = raw.slice(d+3).trim();\n    if (!artist) { artist = left; raw = right; } else if (norm(left)===norm(artist)) raw = right;\n  }\n  cat = cat || matchCat(raw) || $(\"allCat\").value || \"חסידי\";\n  return { file, ext, title: raw || fname, artist, cat, status: \"\" };\n}\nfunction addFiles(list){\n  for (const {file, path} of list) if (AUDIO.test(file.name)) queue.push(parseFile(file, path));\n  renderQueue();\n}\n$(\"pickFiles\").onclick = () => $(\"fileInput\").click();\n$(\"pickFolder\").onclick = () => $(\"folderInput\").click();\n$(\"fileInput\").onchange = e => { addFiles([...e.target.files].map(f=>({file:f, path:f.name}))); e.target.value=\"\"; };\n$(\"folderInput\").onchange = e => { addFiles([...e.target.files].map(f=>({file:f, path:f.webkitRelativePath||f.name}))); e.target.value=\"\"; };\n\nconst drop = $(\"drop\");\ndrop.ondragover = e => { e.preventDefault(); drop.classList.add(\"over\"); };\ndrop.ondragleave = () => drop.classList.remove(\"over\");\ndrop.ondrop = async e => {\n  e.preventDefault(); drop.classList.remove(\"over\");\n  const out = [];\n  const walk = (entry, path) => new Promise(res => {\n    if (entry.isFile) entry.file(f => { out.push({file:f, path: path + f.name}); res(); });\n    else if (entry.isDirectory) { const r = entry.createReader(); const all=[];\n      const read = () => r.readEntries(async ents => { if(!ents.length){ for(const en of all) await walk(en, path + entry.name + \"/\"); res(); } else { all.push(...ents); read(); } });\n      read(); } else res();\n  });\n  const items = [...e.dataTransfer.items].map(i => i.webkitGetAsEntry && i.webkitGetAsEntry()).filter(Boolean);\n  if (items.length) { for (const it of items) await walk(it, \"\"); addFiles(out); }\n  else addFiles([...e.dataTransfer.files].map(f=>({file:f, path:f.name})));\n};\n\nfunction renderQueue(){\n  $(\"queueBox\").classList.toggle(\"hidden\", queue.length===0);\n  const box = $(\"queue\"); box.innerHTML = \"\";\n  queue.forEach((q, i) => {\n    const row = document.createElement(\"div\"); row.className = \"row\";\n    const t = Object.assign(document.createElement(\"input\"), {value:q.title}); t.oninput = () => q.title = t.value;\n    const a = Object.assign(document.createElement(\"input\"), {value:q.artist, placeholder:\"זמר\"}); a.oninput = () => q.artist = a.value;\n    const c = catSelect(q.cat); c.onchange = () => q.cat = c.value;\n    const st = document.createElement(\"div\");\n    if (q.status === \"ok\") st.innerHTML = '<span class=\"status-ok\">✓ הועלה</span>';\n    else if (q.status.startsWith(\"err\")) st.innerHTML = '<span class=\"status-bad\">✗ שגיאה</span>';\n    else if (q.status === \"up\") st.innerHTML = '<div class=\"bar\"><div style=\"width:'+(q.pct||0)+'%\"></div></div>';\n    else st.innerHTML = '<span class=\"muted\">'+(q.file.size/1048576).toFixed(1)+'MB</span>';\n    const x = Object.assign(document.createElement(\"button\"), {className:\"x\", textContent:\"✕\", title:\"הסר\"}); x.onclick = () => { queue.splice(i,1); renderQueue(); };\n    row.append(t,a,c,st,x); box.appendChild(row);\n  });\n}\n$(\"applyAll\").onclick = () => { const a=$(\"allArtist\").value.trim(), c=$(\"allCat\").value; queue.forEach(q => { if(a) q.artist=a; q.cat=c; }); renderQueue(); };\n$(\"clearBtn\").onclick = () => { queue = []; renderQueue(); };\n\nfunction safe(s){ return String(s).replace(/[\\/\\\\]/g,\"-\").replace(/\\s+/g,\" \").trim(); }\nfunction keyFor(q){ const name = (q.artist ? safe(q.artist)+\" - \" : \"\") + safe(q.title); return safe(q.cat)+\"/\"+name+q.ext.toLowerCase(); }\n\nfunction uploadOne(q){\n  return new Promise(res => {\n    const xhr = new XMLHttpRequest();\n    xhr.open(\"PUT\", \"/api/upload?key=\" + encodeURIComponent(keyFor(q)));\n    xhr.setRequestHeader(\"X-Admin-Key\", PW);\n    xhr.setRequestHeader(\"Content-Type\", q.file.type || \"audio/mpeg\");\n    xhr.upload.onprogress = e => { if (e.lengthComputable) { q.pct = Math.round(e.loaded*100/e.total); renderQueue(); } };\n    xhr.onload = () => { q.status = xhr.status===200 ? \"ok\" : \"err:\"+xhr.status; renderQueue(); res(); };\n    xhr.onerror = () => { q.status = \"err:net\"; renderQueue(); res(); };\n    q.status = \"up\"; q.pct = 0; renderQueue();\n    xhr.send(q.file);\n  });\n}\n$(\"uploadBtn\").onclick = async () => {\n  $(\"uploadBtn\").disabled = true;\n  const todo = queue.filter(q => q.status !== \"ok\");\n  for (let i = 0; i < todo.length; i += 3) await Promise.all(todo.slice(i, i+3).map(uploadOne)); // 3 במקביל\n  $(\"uploadBtn\").disabled = false;\n  loadLibrary();\n};\n\n// ---------- הספרייה ----------\nasync function loadLibrary(){\n  try { library = await api(\"/api/list\"); renderLibrary(); } catch(e) { $(\"library\").textContent = \"שגיאה בטעינה\"; }\n}\nfunction renderLibrary(){\n  const q = norm($(\"search\").value).toLowerCase();\n  const items = library.filter(o => !q || norm(o.key).toLowerCase().includes(q));\n  $(\"total\").textContent = library.length + \" שירים · \" + (library.reduce((s,o)=>s+o.size,0)/1073741824).toFixed(2) + \"GB מתוך 10GB\";\n  const groups = {};\n  items.forEach(o => { const p=o.key.split(\"/\"); const c = p.length>1 ? p[0] : \"כללי\"; (groups[c]=groups[c]||[]).push(o); });\n  const box = $(\"library\"); box.innerHTML = items.length ? \"\" : \"אין שירים\";\n  Object.keys(groups).sort((a,b)=>a.localeCompare(b,\"he\")).forEach(c => {\n    const d = document.createElement(\"details\"); if (q) d.open = true;\n    d.innerHTML = \"<summary>\"+c+\" (\"+groups[c].length+\")</summary>\";\n    groups[c].forEach(o => {\n      const r = document.createElement(\"div\"); r.className = \"song\";\n      const name = o.key.split(\"/\").pop().replace(/\\.[^.]+$/,\"\");\n      const s = document.createElement(\"span\"); s.textContent = name;\n      const sel = catSelect(c); sel.title = \"העברה לקטגוריה\";\n      sel.onchange = async () => { const to = safe(sel.value)+\"/\"+o.key.split(\"/\").pop();\n        await api(\"/api/move\", {method:\"POST\", headers:{\"Content-Type\":\"application/json\"}, body: JSON.stringify({from:o.key, to})}); loadLibrary(); };\n      const x = Object.assign(document.createElement(\"button\"), {className:\"x\", textContent:\"🗑\", title:\"מחיקה\"});\n      x.onclick = async () => { if (!confirm(\"למחוק את \\\"\"+name+\"\\\"?\")) return; await api(\"/api/file?key=\"+encodeURIComponent(o.key), {method:\"DELETE\"}); loadLibrary(); };\n      r.append(s, sel, x); d.appendChild(r);\n    });\n    box.appendChild(d);\n  });\n}\n$(\"search\").oninput = renderLibrary;\n$(\"reload\").onclick = loadLibrary;\n\nif (PW) tryLogin(); else showLogin();\n</script>\n</body>\n</html>\n";
