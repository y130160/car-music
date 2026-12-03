/**
 * מוזיקה לרכב – סקריפט Google Drive (גרסה 2)
 * -------------------------------------------------
 * מתקינים פעם אחת בכל חשבון Drive (script.google.com → פרויקט חדש).
 * 1. מדביקים את כל הקוד הזה.
 * 2. ROOT_FOLDER_ID: "root" = כל "האחסון שלי", או מזהה של תיקייה מסוימת.
 * 3. מריצים פעם אחת את setup (Run) ומאשרים הרשאות.
 * 4. Deploy → New deployment → Web app → Execute as: Me, Who has access: Anyone.
 * 5. את ה-Web app URL מוסיפים באפליקציה ברכב.
 *
 * מבנה שנתמך:
 *   זמר/אלבום/שיר.mp3      ← הזמר משם התיקייה, הקטגוריה לפי שם האלבום (אם מתאים), אחרת DEFAULT_CATEGORY
 *   קטגוריה/שיר.mp3        ← תיקייה בשם של קטגוריה (חסידי, שבת, חנוכה...) = הקטגוריה
 *   שם קובץ "זמר - שיר.mp3" ← מפוצל לזמר ושיר. מספרי רצועה בתחילת השם מוסרים.
 */

var ROOT_FOLDER_ID = "root";
var SOURCE_NAME = "דרייב";
var DEFAULT_CATEGORY = "חסידי";
var CACHE_MINUTES = 10;

var AUDIO_EXT = /\.(mp3|m4a|aac|wav|flac|ogg|opus|wma)$/i;

// שמות קטגוריות שהאפליקציה מכירה (כולל כתיבים שונים)
var KNOWN = [
  ["מלווה מלכה", ["מלווה מלכה", "מלוה מלכה"]],
  ["שבת", ["שבת", "זמירות"]],
  ["ראש חודש", ["ראש חודש"]],
  ["חזנות", ["חזנות", "חזן"]],
  ["חנוכה", ["חנוכה"]],
  ["טו בשבט", ["טו בשבט"]],
  ["פורים", ["פורים"]],
  ["פסח", ["פסח", "הגדה"]],
  ["לג בעומר", ["לג בעומר", "מירון"]],
  ["שבועות", ["שבועות"]],
  ["תשעה באב", ["תשעה באב", "קינות"]],
  ["ימים נוראים", ["ימים נוראים", "ראש השנה", "יום כיפור", "יום הכיפורים", "אבינו מלכנו", "ונתנה תוקף"]],
  ["סליחות", ["סליחות"]],
  ["סוכות", ["סוכות", "שמחת בית השואבה"]],
  ["שמחת תורה", ["שמחת תורה"]],
  ["חתונות", ["חתונה", "חתונות", "שמחות"]],
  ["אקפלה", ["אקפלה", "ווקאלי", "ספירה"]],
  ["ילדים", ["ילדים"]],
  ["אידיש", ["אידיש", "אידישע"]],
  ["רגוע", ["רגוע", "נעימות"]],
  ["קצבי", ["קצבי", "רקודים", "ריקודים"]],
  ["חסידי", ["חסידי", "ניגונים", "ניגוני"]],
  ["מזרחי", ["מזרחי"]],
  ["קרליבך", ["קרליבך"]],
  ["אינסטרומנטלי", ["אינסטרומנטלי"]],
  ["שיעורים", ["שיעורים", "שיעור"]]
];

function norm_(s) { return String(s).replace(/["'״׳`]/g, "").replace(/\s+/g, " ").trim(); }

/** מחזיר קטגוריה אם שם התיקייה/האלבום מתאים, אחרת null */
function matchCategory_(name) {
  var n = norm_(name);
  for (var i = 0; i < KNOWN.length; i++) {
    var words = KNOWN[i][1];
    for (var j = 0; j < words.length; j++) {
      if (n === norm_(words[j]) || n.indexOf(norm_(words[j])) !== -1) return KNOWN[i][0];
    }
  }
  return null;
}

function doGet(e) {
  var refresh = e && e.parameter && e.parameter.refresh === "1";
  var json = refresh ? null : readCache_();
  if (!json) {
    json = JSON.stringify(scanAll_());
    writeCache_(json);
  }
  return ContentService.createTextOutput(json).setMimeType(ContentService.MimeType.JSON);
}

function rootFolder_() {
  return ROOT_FOLDER_ID === "root" ? DriveApp.getRootFolder() : DriveApp.getFolderById(ROOT_FOLDER_ID);
}

function scanAll_() {
  var root = rootFolder_();
  var songs = [];
  addFiles_(root, { artist: "", category: "כללי", album: "" }, songs);
  var tops = root.getFolders();
  while (tops.hasNext()) {
    var top = tops.next();
    ensureShared_(top);
    var cat = matchCategory_(top.getName());
    // תיקייה עליונה בשם קטגוריה → קטגוריה; אחרת → שם זמר
    var ctx = cat ? { artist: "", category: cat, album: "" } : { artist: top.getName(), category: DEFAULT_CATEGORY, album: "" };
    walk_(top, ctx, songs, 0);
  }
  songs.sort(function (a, b) {
    return (a.category + a.artist + a.album + a.title).localeCompare(b.category + b.artist + b.album + b.title, "he");
  });
  return songs;
}

function walk_(folder, ctx, songs, depth) {
  addFiles_(folder, ctx, songs);
  var subs = folder.getFolders();
  while (subs.hasNext()) {
    var sub = subs.next();
    var name = sub.getName();
    var cat = matchCategory_(name);
    walk_(sub, {
      artist: ctx.artist,
      category: cat || ctx.category,
      album: depth === 0 ? name : ctx.album
    }, songs, depth + 1);
  }
}

function addFiles_(folder, ctx, songs) {
  var files = folder.getFiles();
  while (files.hasNext()) {
    var f = files.next();
    var name = f.getName();
    if (!AUDIO_EXT.test(name) && String(f.getMimeType()).indexOf("audio/") !== 0) continue;
    var raw = name.replace(/\.[^/.]+$/, "")
      .replace(/^\s*\d{1,3}\s*[-._)]*\s*/, "")   // מספר רצועה בתחילת השם
      .replace(/_/g, " ").trim();
    var artist = ctx.artist;
    var title = raw;
    var dash = raw.indexOf(" - ");
    if (dash > 0 && !/^\d+$/.test(raw.substring(0, dash).trim())) {
      var left = raw.substring(0, dash).trim(), right = raw.substring(dash + 3).trim();
      if (!artist) { artist = left; title = right; }
      else if (norm_(left) === norm_(artist)) { title = right; }
    }
    songs.push({
      id: "gd:" + f.getId(),
      title: title || name,
      artist: artist,
      album: ctx.album,
      category: ctx.category,
      source: SOURCE_NAME,
      url: "https://drive.usercontent.google.com/download?id=" + f.getId() + "&export=download&confirm=t"
    });
  }
}

/** משתף תיקייה ל"כל מי שקיבל קישור" (צפייה) כדי שהרכב יוכל לנגן */
function ensureShared_(folder) {
  try {
    if (folder.getSharingAccess() !== DriveApp.Access.ANYONE_WITH_LINK) {
      folder.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    }
  } catch (err) { /* אם אין הרשאה – מדלגים */ }
}

// ---- מטמון ----
function readCache_() {
  var c = CacheService.getScriptCache();
  var n = Number(c.get("n") || 0);
  if (!n) return null;
  var keys = [];
  for (var i = 0; i < n; i++) keys.push("p" + i);
  var parts = c.getAll(keys);
  var out = "";
  for (var j = 0; j < n; j++) {
    if (parts["p" + j] == null) return null;
    out += parts["p" + j];
  }
  return out;
}

function writeCache_(json) {
  var c = CacheService.getScriptCache();
  var size = 90000, map = {}, n = 0;
  for (var i = 0; i < json.length; i += size) map["p" + n++] = json.substring(i, i + size);
  map.n = String(n);
  try { c.putAll(map, CACHE_MINUTES * 60); } catch (err) { }
}

/** מריצים פעם אחת: משתף את התיקיות ובודק כמה שירים נמצאו */
function setup() {
  CacheService.getScriptCache().remove("n");
  var songs = scanAll_();
  var cats = {};
  songs.forEach(function (s) { cats[s.category] = (cats[s.category] || 0) + 1; });
  Logger.log("נמצאו " + songs.length + " שירים. לפי קטגוריה: " + JSON.stringify(cats));
  if (songs.length) Logger.log("דוגמה: " + JSON.stringify(songs[0]));
}
