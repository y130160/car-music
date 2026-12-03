/**
 * מוזיקה לרכב – סקריפט Google Drive
 * -------------------------------------------------
 * מתקינים פעם אחת בכל חשבון Drive (script.google.com → פרויקט חדש).
 * 1. מדביקים את כל הקוד הזה.
 * 2. מחליפים את ROOT_FOLDER_ID במזהה של התיקייה הראשית (MyCarMusic).
 * 3. מריצים פעם אחת את הפונקציה setup (מהתפריט למעלה → Run) ומאשרים הרשאות.
 *    היא משתפת את התיקייה ל"כל מי שקיבל קישור" ובודקת שהכל תקין.
 * 4. Deploy → New deployment → Web app → Execute as: Me, Who has access: Anyone.
 * 5. את הקישור שמתקבל (Web app URL) מוסיפים באפליקציה ברכב.
 *
 * מבנה התיקיות:
 *   MyCarMusic/
 *     חסידי/   אברהם פריד - ניגון שמחה.mp3
 *     מזרחי/   ...
 *     שקט/     תתי-תיקיות מותרות – הקטגוריה היא תמיד התיקייה העליונה
 *   קובץ שיושב ישר ב-MyCarMusic יקבל קטגוריה "כללי".
 *
 * שם קובץ בפורמט "אמן - שם שיר.mp3" מתפצל אוטומטית לאמן ולשם שיר.
 */

var ROOT_FOLDER_ID = "YOUR_FOLDER_ID_HERE";

// שם קצר לחשבון הזה (יופיע באפליקציה כמקור). אפשר להשאיר ריק.
var SOURCE_NAME = "דרייב 1";

// כמה דקות לשמור את הרשימה בזיכרון לפני סריקה מחדש (מאיץ את הטעינה ברכב)
var CACHE_MINUTES = 10;

var AUDIO_EXT = /\.(mp3|m4a|aac|wav|flac|ogg|opus)$/i;

function doGet(e) {
  var refresh = e && e.parameter && e.parameter.refresh === "1";
  var json = refresh ? null : readCache_();
  if (!json) {
    json = JSON.stringify(scanAll_());
    writeCache_(json);
  }
  return ContentService.createTextOutput(json).setMimeType(ContentService.MimeType.JSON);
}

function scanAll_() {
  var root = DriveApp.getFolderById(ROOT_FOLDER_ID);
  var songs = [];
  addFiles_(root, "כללי", songs);
  var subs = root.getFolders();
  while (subs.hasNext()) {
    var folder = subs.next();
    walk_(folder, folder.getName(), songs);
  }
  songs.sort(function (a, b) {
    return (a.category + a.artist + a.title).localeCompare(b.category + b.artist + b.title, "he");
  });
  return songs;
}

// סורק תיקייה וכל מה שמתחתיה; הקטגוריה נשארת של התיקייה העליונה
function walk_(folder, category, songs) {
  addFiles_(folder, category, songs);
  var subs = folder.getFolders();
  while (subs.hasNext()) walk_(subs.next(), category, songs);
}

function addFiles_(folder, category, songs) {
  var files = folder.getFiles();
  while (files.hasNext()) {
    var f = files.next();
    var name = f.getName();
    if (!AUDIO_EXT.test(name) && String(f.getMimeType()).indexOf("audio/") !== 0) continue;
    var raw = name.replace(/\.[^/.]+$/, "");
    var artist = "";
    var title = raw;
    var dash = raw.indexOf(" - ");
    if (dash > 0) {
      artist = raw.substring(0, dash).trim();
      title = raw.substring(dash + 3).trim();
    }
    songs.push({
      id: "gd:" + f.getId(),
      title: title,
      artist: artist,
      category: category,
      source: SOURCE_NAME,
      // כתובת הורדה ישירה שמדלגת על מסך "בדיקת וירוסים" של גוגל בקבצים גדולים
      url: "https://drive.usercontent.google.com/download?id=" + f.getId() + "&export=download&confirm=t"
    });
  }
}

// ---- זיכרון מטמון (מחולק לחתיכות כי לגוגל יש מגבלה של 100KB לערך) ----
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
  try { c.putAll(map, CACHE_MINUTES * 60); } catch (err) { /* רשימה ענקית – פשוט בלי מטמון */ }
}

/** מריצים פעם אחת אחרי ההדבקה: משתף את התיקייה ובודק כמה שירים נמצאו */
function setup() {
  var root = DriveApp.getFolderById(ROOT_FOLDER_ID);
  root.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  CacheService.getScriptCache().remove("n");
  var songs = scanAll_();
  Logger.log("התיקייה '" + root.getName() + "' משותפת. נמצאו " + songs.length + " שירים.");
  if (songs.length) Logger.log("דוגמה: " + JSON.stringify(songs[0]));
}
