#!/usr/bin/env python3
"""
Reel – lokales Webinterface zum Herunterladen und Sortieren von
Instagram-Videos (Reels/Posts) mit Tags.

Alle Videos liegen in einem Ordner; Tags, Notiz und Herkunft stehen
in einer .json-Datei neben jedem Video.

Als Mac-App: Reel.app öffnen. Als Skript: python3 app.py
Oberfläche: http://localhost:5055 (öffnet sich automatisch)
"""

import datetime
import json
import re
import os
import platform
import shutil
import socket
import subprocess
import sys
import threading
import time
import uuid
import webbrowser
from pathlib import Path

DEFAULT_LIBRARY = Path.home() / "Sportuebungen"   # Standard-Ablage, in der App änderbar
PORT = 5055
URL = f"http://localhost:{PORT}"
VIDEO_EXT = {".mp4", ".mov", ".webm", ".m4v"}
QUEUE_DIR = "warteliste"          # Links, die die Web-App gemerkt hat
INDEX_FILE = "reel-index.json"    # Übersicht für die Web-App
VIDEO_DIR = "videos"             # Videos, Vorschaubilder und Infos liegen hier
SPECIAL_DIRS = {QUEUE_DIR, VIDEO_DIR}

# Einstellungen und Log liegen unabhängig vom gewählten Ablage-Ordner
if platform.system() == "Darwin":
    APP_DIR = Path.home() / "Library" / "Application Support" / "Reel"
else:
    APP_DIR = Path.home() / ".reel"
APP_DIR.mkdir(parents=True, exist_ok=True)
SETTINGS_FILE = APP_DIR / "einstellungen.json"

# Als App ohne Konsole gibt es kein stdout/stderr – Ausgaben in eine Logdatei
if sys.stdout is None or sys.stderr is None or getattr(sys, "frozen", False):
    _log = open(APP_DIR / "reel.log", "a", buffering=1, encoding="utf-8")
    sys.stdout = sys.stderr = _log


def already_running() -> bool:
    try:
        with socket.create_connection(("127.0.0.1", PORT), timeout=0.5):
            return True
    except OSError:
        return False


# Läuft die App schon? Dann nur die Seite öffnen und beenden.
if __name__ == "__main__" and already_running():
    webbrowser.open(URL)
    sys.exit(0)

from flask import Flask, abort, jsonify, request, send_file  # noqa: E402
import yt_dlp  # noqa: E402

try:
    import imageio_ffmpeg
    FFMPEG = imageio_ffmpeg.get_ffmpeg_exe()
except Exception:
    FFMPEG = shutil.which("ffmpeg")

app = Flask(__name__)
jobs = {}
jobs_lock = threading.Lock()
lib_lock = threading.Lock()


# ------------------------------------------------------------ Einstellungen
def load_settings() -> dict:
    try:
        return json.loads(SETTINGS_FILE.read_text("utf-8"))
    except Exception:
        return {}


def save_settings(s: dict):
    SETTINGS_FILE.write_text(json.dumps(s, indent=2, ensure_ascii=False), "utf-8")


def lib() -> Path:
    """Aktueller Ablage-Ordner (aus den Einstellungen, sonst Standard)."""
    p = Path(load_settings().get("library") or DEFAULT_LIBRARY).expanduser()
    p.mkdir(parents=True, exist_ok=True)
    return p


def vdir(root: Path = None) -> Path:
    """Unterordner mit den Videos."""
    p = (root or lib()) / VIDEO_DIR
    p.mkdir(parents=True, exist_ok=True)
    return p


def move_video(f: Path, dest_dir: Path) -> Path:
    """Video samt .json und .jpg verschieben."""
    dest = unique_dest(dest_dir, f.name)
    shutil.move(str(f), dest)
    for src, dst in ((sidecar(f), sidecar(dest)), (thumb_of(f), thumb_of(dest))):
        if src.exists():
            shutil.move(str(src), dst)
    return dest


def choose_folder():
    """Öffnet den normalen Mac-Dialog «Ordner wählen». Gibt Pfad oder None zurück."""
    if platform.system() != "Darwin":
        return None
    script = ('POSIX path of (choose folder with prompt "Ordner für deine Videos wählen" '
              f'default location (POSIX file "{lib()}"))')
    # «activate» holt den Dialog nach vorne, ohne zusätzliche Berechtigung
    r = subprocess.run(["osascript", "-e", "activate", "-e", script],
                       capture_output=True, text=True)
    if r.returncode != 0:
        return None          # abgebrochen
    return r.stdout.strip().rstrip("/") or None


# ------------------------------------------------------------ Dateien & Tags
def resolve(name: str) -> Path:
    """Dateiname aus der Oberfläche -> Pfad, nur innerhalb der Ablage."""
    root = vdir().resolve()
    p = (root / name).resolve()
    if p.parent != root:
        abort(400)
    return p


def sidecar(video: Path) -> Path:
    return video.with_suffix(".json")


def read_meta(video: Path) -> dict:
    try:
        return json.loads(sidecar(video).read_text("utf-8"))
    except Exception:
        return {}


def write_meta(video: Path, meta: dict):
    sidecar(video).write_text(json.dumps(meta, ensure_ascii=False, indent=2), "utf-8")


def clean_tags(tags) -> list:
    """Leerzeichen bereinigen, Gross-/Kleinschreibung vereinheitlichen, Doppelte entfernen."""
    out, seen = [], set()
    for t in tags or []:
        t = " ".join(str(t).replace(",", " ").split())[:40]
        if not t:
            continue
        t = t[0].upper() + t[1:]
        if t.lower() not in seen:
            seen.add(t.lower())
            out.append(t)
    return out


def unique_dest(folder: Path, name: str) -> Path:
    dest, stem, suf, n = folder / name, Path(name).stem, Path(name).suffix, 1
    while dest.exists():
        dest = folder / f"{stem}_{n}{suf}"
        n += 1
    return dest


def migrate_folders(root: Path):
    """Aufräumen: Videos direkt im Hauptordner wandern nach videos/. Frühere
    Kategorie-Ordner werden aufgelöst, der Ordnername wird zum ersten Tag."""
    target = vdir(root)
    for f in list(root.iterdir()):
        if f.is_file() and f.suffix.lower() in VIDEO_EXT and not f.name.startswith("."):
            move_video(f, target)
    for d in [p for p in root.iterdir() if p.is_dir() and not p.name.startswith(".") and p.name not in SPECIAL_DIRS]:
        for f in list(d.iterdir()):
            if f.suffix.lower() not in VIDEO_EXT or not sidecar(f).exists():
                continue
            meta = read_meta(f)
            meta["tags"] = clean_tags(meta.get("tags") or [d.name])
            dest = move_video(f, target)
            write_meta(dest, meta)
        rest = [p for p in d.iterdir() if p.name != ".DS_Store"]
        if not rest:
            (d / ".DS_Store").unlink(missing_ok=True)
            d.rmdir()


def thumb_of(video: Path) -> Path:
    return video.with_suffix(".jpg")


def make_thumb(video: Path) -> bool:
    """Vorschaubild (JPG) neben dem Video, für die Web-App."""
    if not FFMPEG or thumb_of(video).exists():
        return thumb_of(video).exists()
    for ss in ("0.8", "0"):
        try:
            subprocess.run([FFMPEG, "-y", "-loglevel", "error", "-ss", ss, "-i", str(video), "-frames:v", "1",
                            "-vf", "scale=480:-2", "-q:v", "5", str(thumb_of(video))],
                           capture_output=True, timeout=60)
        except Exception as ex:
            print("Vorschaubild fehlgeschlagen:", video.name, ex)
        if thumb_of(video).exists():
            return True
    return False


def section_thumb_name(video: Path, sec: dict) -> str:
    return f"{video.stem}.s{int(round(float(sec.get('start', 0)) * 10))}.jpg"


def section_thumbs(video: Path) -> list:
    pre = video.stem + ".s"
    return [p for p in video.parent.iterdir() if p.name.startswith(pre) and p.suffix == ".jpg" and p.name[len(pre):-4].isdigit()]


def make_section_thumbs(video: Path, meta: dict) -> dict:
    """Ein Vorschaubild pro Abschnitt (Übung in einem Video mit mehreren Übungen). Alte werden entfernt."""
    want = {}
    for sec in meta.get("sections") or []:
        if not sec.get("skip") and sec.get("id"):
            want[sec["id"]] = (sec, section_thumb_name(video, sec))
    names = {n for _, n in want.values()}
    for p in section_thumbs(video):
        if p.name not in names:
            p.unlink(missing_ok=True)
    out = {}
    for sid, (sec, name) in want.items():
        dest = video.parent / name
        if not dest.exists() and FFMPEG:
            start, end = float(sec.get("start", 0)), float(sec.get("end") or 0)
            ss = start + (min(0.8, (end - start) / 3) if end > start else 0.5)
            try:
                subprocess.run([FFMPEG, "-y", "-loglevel", "error", "-ss", f"{ss:.2f}", "-i", str(video), "-frames:v", "1",
                                "-vf", "scale=480:-2", "-q:v", "5", str(dest)], capture_output=True, timeout=60)
            except Exception as ex:
                print("Abschnitt-Vorschaubild fehlgeschlagen:", video.name, ex)
        if dest.exists():
            out[sid] = name
    return out


def video_codec(video: Path) -> str:
    """Video-Codec laut ffmpeg, z. B. «h264» oder «vp9»."""
    if not FFMPEG:
        return ""
    r = subprocess.run([FFMPEG, "-hide_banner", "-i", str(video)], capture_output=True, text=True, timeout=60)
    m = re.search(r"Video:\s*(\w+)", r.stderr)
    return m.group(1) if m else ""


def ensure_h264(video: Path) -> bool:
    """Nicht-H.264-Videos (VP9, AV1 …) in H.264/AAC umwandeln, damit sie auf dem iPhone laufen.
    Ergebnis wird in der .json vermerkt, damit nicht jedes Mal neu geprüft wird."""
    meta = read_meta(video)
    if meta.get("codec") == "h264" or not FFMPEG:
        return True
    codec = video_codec(video)
    if codec in ("h264", ""):
        if codec and sidecar(video).exists():
            meta["codec"] = codec
            write_meta(video, meta)
        return True
    print("Wandle um:", video.name, codec, "→ h264")
    tmp = video.with_name("." + video.stem + ".h264.mp4")
    r = subprocess.run([FFMPEG, "-y", "-loglevel", "error", "-i", str(video), "-map", "0:v:0", "-map", "0:a:0?",
                        "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-pix_fmt", "yuv420p",
                        "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", str(tmp)],
                       capture_output=True, text=True, timeout=900)
    if r.returncode or not tmp.exists() or tmp.stat().st_size == 0:
        print("Umwandeln fehlgeschlagen:", video.name, r.stderr.strip()[:300])
        tmp.unlink(missing_ok=True)
        return False
    os.replace(tmp, video)
    if sidecar(video).exists():
        meta["codec"] = "h264"
        write_meta(video, meta)
    return True


def title_of(meta: dict, uploader: str) -> str:
    """Eigener Titel, sonst erste Zeile der Caption, sonst «Video von @account»."""
    if meta.get("title"):
        return str(meta["title"])[:90]
    for line in (meta.get("caption") or "").splitlines():
        line = line.strip()
        if line and not line.startswith("#"):
            return line[:90] + ("…" if len(line) > 90 else "")
    return f"Video von @{uploader}" if uploader else "Video"


# ------------------------------------------------------------------- Download
def base_opts() -> dict:
    opts = {"quiet": True, "noprogress": True, "noplaylist": False}
    if FFMPEG:
        opts["ffmpeg_location"] = FFMPEG
    browser = load_settings().get("cookies_browser")
    if browser:
        opts["cookiesfrombrowser"] = (browser,)
    return opts


def handle_of(info: dict) -> str:
    """Instagram-Handle aus den yt-dlp-Infos (ohne @)."""
    for key in ("channel", "uploader_id", "uploader"):
        v = str(info.get(key) or "").strip().lstrip("@")
        if v and not v.isdigit() and " " not in v:
            return v
    return str(info.get("uploader_id") or "")


backfill = {"running": False, "done": False}


def backfill_handles(root: Path):
    """Für ältere Videos, bei denen nur die Account-Nummer gespeichert ist,
    den Handle einmalig bei Instagram nachschlagen (ohne neuen Download)."""
    try:
        todo = [f for f in vdir(root).iterdir() if f.suffix.lower() in VIDEO_EXT
                and str(read_meta(f).get("uploader", "")).isdigit() and read_meta(f).get("url")]
        if todo:
            with yt_dlp.YoutubeDL(base_opts()) as ydl:
                for f in todo:
                    try:
                        info = ydl.extract_info(read_meta(f)["url"], download=False)
                        e = (info.get("entries") or [info])[0] or info
                        h = handle_of(e) or handle_of(info)
                        if h and not h.isdigit():
                            m = read_meta(f)
                            m["uploader"] = h
                            m.setdefault("uploader_name", e.get("uploader") or "")
                            write_meta(f, m)
                    except Exception as ex:
                        print("Handle nachtragen fehlgeschlagen:", f.name, ex)
    finally:
        backfill.update(running=False, done=True)


def run_job(job_id: str, url: str, tags: list, note: str):
    def update(**kw):
        with jobs_lock:
            jobs[job_id].update(kw)

    target = vdir()
    opts = base_opts()
    opts.update({
        # «channel» ist bei Instagram der Handle, «uploader_id» nur eine Nummer
        "outtmpl": str(target / "%(upload_date)s_%(channel,uploader_id)s_%(id)s.%(ext)s"),
        # Instagram liefert meist fertige MP4 mit Ton ("b"); sonst zusammenführen
        "format": "bv*+ba/b" if FFMPEG else "b",
        # H.264 (avc1) und AAC bevorzugen – VP9 kann das iPhone nicht abspielen
        "format_sort": ["vcodec:h264", "acodec:aac", "ext:mp4"],
        "merge_output_format": "mp4",
        "restrictfilenames": True,
    })

    update(status="läuft")
    try:
        with yt_dlp.YoutubeDL(opts) as ydl:
            info = ydl.extract_info(url, download=True)
        entries = info.get("entries") or [info]
        saved = 0
        for e in entries:
            if not e:
                continue
            for d in e.get("requested_downloads") or []:
                fp = Path(d.get("filepath") or d.get("_filename") or "")
                if not fp.exists():
                    continue
                ensure_h264(fp)
                make_thumb(fp)
                write_meta(fp, {
                    "url": url,
                    "uploader": handle_of(e) or handle_of(info),
                    "uploader_name": e.get("uploader") or info.get("uploader") or "",
                    "caption": e.get("description") or info.get("description") or "",
                    "duration": e.get("duration"),
                    "index": e.get("playlist_index") if len(entries) > 1 else None,
                    "tags": tags,
                    "note": note,
                    "added": datetime.date.today().isoformat(),
                })
                saved += 1
        if saved == 0:
            raise RuntimeError("Kein Video im Beitrag gefunden (nur Bilder?).")
        label = ", ".join(tags) if tags else "ohne Tags"
        update(status="fertig", detail=f"{saved} Video{'s' if saved > 1 else ''} gespeichert – {label}")
        return "fertig", ""
    except Exception as ex:
        msg = str(ex).splitlines()[0][:220].replace("ERROR: ", "")
        if "login" in msg.lower() or "cookie" in msg.lower():
            msg += " – Tipp: unten bei «Login über Browser» deinen Browser wählen."
        update(status="fehler", detail=msg)
        return "fehler", msg


# ---------------------------------------------------------------------- API
def scan_library(root: Path):
    videos, counts, accounts = [], {}, {}
    for f in vdir(root).iterdir():
        if f.suffix.lower() not in VIDEO_EXT or f.name.startswith("."):
            continue
        m = read_meta(f)
        uploader = m.get("uploader") or (f.stem.split("_")[1] if f.stem.count("_") >= 2 else "")
        tags = clean_tags(m.get("tags"))
        for t in tags:
            counts[t] = counts.get(t, 0) + 1
        if uploader:
            accounts[uploader] = accounts.get(uploader, 0) + 1
        videos.append({
            "name": f.name,
            "title": title_of(m, uploader),
            "uploader": uploader,
            "uploader_name": m.get("uploader_name", ""),
            "url": m.get("url", ""),
            "caption": m.get("caption", ""),
            "note": m.get("note", ""),
            "added": m.get("added", ""),
            "duration": m.get("duration"),
            "tags": tags,
            "fav": bool(m.get("fav")),
            "index": m.get("index"),
            "thumb": thumb_of(f).name if thumb_of(f).exists() else "",
            "sections": m.get("sections") or [],
            "sthumbs": {sid: n for sid, n in ((s.get("id"), section_thumb_name(f, s)) for s in (m.get("sections") or []) if not s.get("skip"))
                        if (f.parent / n).exists()},
            "mtime": f.stat().st_mtime,
        })
    videos.sort(key=lambda v: v["mtime"], reverse=True)
    tags = sorted(counts.items(), key=lambda x: (-x[1], x[0].lower()))
    accs = sorted(accounts.items(), key=lambda x: (-x[1], x[0].lower()))
    return videos, tags, accs


def write_index(root: Path, videos: list):
    """reel-index.json für die Web-App – nur schreiben, wenn sich etwas geändert hat."""
    keep = ("name", "title", "uploader", "uploader_name", "url", "caption", "note", "added", "duration", "tags", "fav", "thumb", "index", "sections", "sthumbs")
    items = [{k: v[k] for k in keep} for v in videos]
    path = root / INDEX_FILE
    try:
        if json.loads(path.read_text("utf-8")).get("videos") == items:
            return
    except Exception:
        pass
    data = {"version": 1, "built": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds"), "videos": items}
    tmp = root / (".tmp-" + INDEX_FILE)
    tmp.write_text(json.dumps(data, ensure_ascii=False), "utf-8")
    os.replace(tmp, path)


def refresh_library(root: Path):
    with lib_lock:
        migrate_folders(root)
        if not backfill["running"] and not backfill["done"]:
            backfill["running"] = True
            threading.Thread(target=backfill_handles, args=(root,), daemon=True).start()
        videos, tags, accs = scan_library(root)
        try:
            write_index(root, videos)
        except Exception as ex:
            print("Index schreiben fehlgeschlagen:", ex)
    return videos, tags, accs


@app.get("/api/library")
def api_library():
    videos, tags, accs = refresh_library(lib())
    return jsonify(videos=videos, tags=tags, accounts=accs, backfilling=backfill["running"])


@app.post("/api/download")
def api_download():
    data = request.get_json(force=True)
    urls = [u.strip() for u in data.get("urls", []) if u.strip().startswith("http")]
    tags, note = clean_tags(data.get("tags")), data.get("note", "")
    ids = []
    for url in urls:
        jid = uuid.uuid4().hex[:8]
        with jobs_lock:
            jobs[jid] = {"id": jid, "url": url, "status": "wartet", "detail": ""}
        threading.Thread(target=run_job, args=(jid, url, tags, note), daemon=True).start()
        ids.append(jid)
    return jsonify(ids=ids)


@app.get("/api/jobs")
def api_jobs():
    with jobs_lock:
        return jsonify(list(jobs.values())[-50:])


@app.post("/api/update")
def api_update():
    data = request.get_json(force=True)
    video = resolve(data["name"])
    if not video.is_file():
        abort(404)
    meta = read_meta(video)
    if "tags" in data:
        meta["tags"] = clean_tags(data["tags"])
    if "note" in data:
        meta["note"] = str(data["note"])
    write_meta(video, meta)
    return jsonify(ok=True, tags=meta.get("tags", []))


def trash(path: Path):
    """In den Mac-Papierkorb legen; geht das nicht, in .papierkorb in der Ablage."""
    for b in [Path.home() / ".Trash", lib() / ".papierkorb"]:
        try:
            b.mkdir(exist_ok=True)
            shutil.move(str(path), unique_dest(b, path.name))
            return
        except OSError:
            continue
    raise OSError("Konnte nicht löschen")


@app.post("/api/delete")
def api_delete():
    video = resolve(request.get_json(force=True)["name"])
    if video.suffix.lower() not in VIDEO_EXT or not video.is_file():
        abort(400)
    side, th = sidecar(video), thumb_of(video)
    trash(video)
    for extra in (side, th, *section_thumbs(video)):
        if extra.exists():
            trash(extra)
    return jsonify(ok=True)


@app.post("/api/reveal")
def api_reveal():
    video = resolve(request.get_json(force=True)["name"])
    if platform.system() == "Darwin":
        subprocess.run(["open", "-R", str(video)])
    elif platform.system() == "Windows":
        subprocess.run(["explorer", "/select,", str(video)])
    else:
        subprocess.run(["xdg-open", str(video.parent)])
    return jsonify(ok=True)


@app.route("/api/settings", methods=["GET", "POST"])
def api_settings():
    if request.method == "POST":
        s = load_settings()
        data = request.get_json(force=True)
        if "cookies_browser" in data:
            b = data["cookies_browser"]
            s["cookies_browser"] = b if b in ("", "safari", "chrome", "firefox", "edge", "brave") else ""
        save_settings(s)
    s = load_settings()
    return jsonify(cookies_browser=s.get("cookies_browser", ""), library=str(lib()),
                   can_choose=platform.system() == "Darwin")


@app.post("/api/choose-folder")
def api_choose_folder():
    old = lib()
    path = choose_folder()
    movable = 0
    if path and Path(path).resolve() != old.resolve():
        s = load_settings()
        s["library"] = path
        s["previous_library"] = str(old)
        save_settings(s)
        backfill["done"] = False
        movable = sum(1 for d in (old, old / VIDEO_DIR) if d.is_dir() for f in d.iterdir() if f.suffix.lower() in VIDEO_EXT)
    return jsonify(library=str(lib()), changed=bool(path), movable=movable, previous=str(old))


@app.post("/api/move-library")
def api_move_library():
    """Videos samt .json und .jpg aus dem vorherigen Ordner in den aktuellen verschieben."""
    s = load_settings()
    old, new = Path(s.get("previous_library") or ""), lib()
    if not old.is_dir() or old.resolve() == new.resolve():
        abort(400)
    moved = 0
    with lib_lock:
        for d in (old, old / VIDEO_DIR):
            if not d.is_dir():
                continue
            for f in list(d.iterdir()):
                if f.suffix.lower() in VIDEO_EXT:
                    move_video(f, vdir(new))
                    moved += 1
    return jsonify(moved=moved)


queue_state = []   # für die Statusseite: was in der Warteliste liegt und warum


def read_queue_file(f: Path):
    """Eintrag lesen. Ist die Datei leer, zuerst Dropbox bitten, sie herunterzuladen."""
    # Immer lesen: bei «Nur online»-Dateien löst das Lesen den Download durch Dropbox aus
    text = f.read_text("utf-8")
    if not text.strip():
        fpc = shutil.which("fileproviderctl") or ("/usr/bin/fileproviderctl" if Path("/usr/bin/fileproviderctl").exists() else None)
        if fpc:
            r = subprocess.run([fpc, "materialize", str(f)], capture_output=True, text=True, timeout=30)
            if r.returncode:
                print("fileproviderctl:", (r.stderr or r.stdout).strip()[:200])
        time.sleep(1)
        text = f.read_text("utf-8")
    if not text.strip():
        raise ValueError("Datei ist leer – sie ist leer bei Dropbox angekommen oder noch nicht heruntergeladen.")
    return json.loads(text)


def process_queue(root: Path):
    """Links aus der Warteliste der Web-App laden. Erfolgreiche Einträge werden
    gelöscht, fehlgeschlagene bekommen status «fehler» und bleiben stehen."""
    global queue_state
    qdir = root / QUEUE_DIR
    if not qdir.is_dir():
        queue_state = []
        return
    state = []
    files = sorted(qdir.glob("*.json"))
    for f in files:
        try:
            item = read_queue_file(f)
            state.append({"file": f.name, "url": item.get("url", ""), "status": item.get("status") or "wartet", "detail": item.get("detail", "")})
        except Exception as ex:
            state.append({"file": f.name, "url": "", "status": "unlesbar", "detail": str(ex)[:200]})
            print("Warteliste:", f.name, ex)
    queue_state = state
    for f in files:
        try:
            item = read_queue_file(f)
        except Exception:
            continue
        if item.get("status") not in (None, "", "wartet") or not str(item.get("url", "")).startswith("http"):
            continue
        item.update(status="lädt", detail="")
        f.write_text(json.dumps(item, ensure_ascii=False, indent=2), "utf-8")
        jid = uuid.uuid4().hex[:8]
        with jobs_lock:
            jobs[jid] = {"id": jid, "url": item["url"], "status": "wartet", "detail": "", "source": "web"}
        status, detail = run_job(jid, item["url"], clean_tags(item.get("tags")), str(item.get("note", "")))
        if status == "fertig":
            f.unlink(missing_ok=True)
        else:
            item.update(status="fehler", detail=detail)
            f.write_text(json.dumps(item, ensure_ascii=False, indent=2), "utf-8")
        for q in queue_state:
            if q["file"] == f.name:
                q.update(status=status, detail=detail)


def background_loop():
    while True:
        try:
            root = lib()
            process_queue(root)
            for f in vdir(root).iterdir():
                if f.suffix.lower() in VIDEO_EXT and not thumb_of(f).exists():
                    make_thumb(f)
                if f.suffix.lower() in VIDEO_EXT and sidecar(f).exists():
                    m = read_meta(f)
                    if m.get("sections") or section_thumbs(f):
                        make_section_thumbs(f, m)
            for f in sorted(vdir(root).iterdir()):
                if f.suffix.lower() in VIDEO_EXT and read_meta(f).get("codec") != "h264" and sidecar(f).exists():
                    if video_codec(f) != "h264":
                        ensure_h264(f)
                        break          # eines pro Durchgang, damit Downloads nicht warten
                    ensure_h264(f)     # nur vermerken
            refresh_library(root)
        except Exception as ex:
            print("Hintergrund:", ex)
        time.sleep(10)


# ------------------------------------------------------------ Selbst-Update
REPO = "wwwlhlm/reel"


def current_version() -> str:
    base = Path(getattr(sys, "_MEIPASS", Path(__file__).parent))
    try:
        return (base / "version.txt").read_text().strip()
    except Exception:
        return ""


def fetch(url: str, timeout=20) -> bytes:
    import ssl
    import urllib.request
    try:
        import certifi
        ctx = ssl.create_default_context(cafile=certifi.where())
    except Exception:
        ctx = ssl.create_default_context()
    req = urllib.request.Request(url, headers={"User-Agent": "Reel", "Accept": "application/vnd.github+json"})
    with urllib.request.urlopen(req, timeout=timeout, context=ctx) as r:
        return r.read()


def latest_release() -> dict:
    rel = json.loads(fetch(f"https://api.github.com/repos/{REPO}/releases/latest"))
    asset = next((a["browser_download_url"] for a in rel.get("assets", []) if a["name"].endswith(".zip")), "")
    return {"tag": rel.get("tag_name", ""), "asset": asset}


def app_bundle():
    """Pfad zu Reel.app, wenn Reel als App läuft."""
    if not getattr(sys, "frozen", False):
        return None
    p = Path(sys.executable).resolve()
    for parent in p.parents:
        if parent.suffix == ".app":
            return parent
    return None


@app.get("/api/self-update")
def api_update_check():
    cur = current_version()
    try:
        rel = latest_release()
    except Exception as ex:
        return jsonify(current=cur, error=str(ex)[:200])
    bundle = app_bundle()
    return jsonify(current=cur, latest=rel["tag"], newer=bool(cur and rel["tag"] and rel["tag"] > cur and rel["asset"]),
                   can_install=bool(bundle and os.access(bundle.parent, os.W_OK)))


@app.post("/api/self-update")
def api_update_install():
    try:
        return update_install()
    except Exception as ex:
        import traceback
        print("Update fehlgeschlagen:", traceback.format_exc())
        return jsonify(error=f"{type(ex).__name__}: {ex}"[:300]), 500


def update_install():
    """Neue Version laden, entpacken, nach dem Beenden austauschen und neu starten.
    Weil kein Browser beteiligt ist, setzt macOS keine Quarantäne – kein «Trotzdem öffnen»."""
    import tempfile
    bundle = app_bundle()
    if not bundle:
        return jsonify(error="Reel läuft nicht als App."), 400
    try:
        rel = latest_release()
        print("Update: lade", rel["tag"], rel["asset"])
        tmp = Path(tempfile.mkdtemp(prefix="reel-update-"))
        (tmp / "Reel-mac.zip").write_bytes(fetch(rel["asset"], timeout=300))
        print("Update: geladen, entpacke")
        subprocess.run(["ditto", "-x", "-k", str(tmp / "Reel-mac.zip"), str(tmp / "neu")], check=True, capture_output=True)
        new = tmp / "neu" / "Reel.app"
        if not new.exists():
            raise RuntimeError("Im Download fehlt Reel.app.")
    except Exception as ex:
        print("Update fehlgeschlagen:", ex)
        return jsonify(error=str(ex)[:300]), 500
    # Prüfen, ob macOS das Ersetzen der App erlaubt (Datenschutz → App-Verwaltung)
    probe = bundle / "Contents" / ".reel-update-probe"
    try:
        probe.write_text("x")
        probe.unlink()
    except Exception as ex:
        print("Update: App darf sich nicht selbst ersetzen:", ex)
        dl = new
        try:   # wenn möglich in «Downloads», sonst im temporären Ordner lassen
            target = Path.home() / "Downloads" / f"Reel {rel['tag']}.app"
            if target.exists():
                shutil.rmtree(target, ignore_errors=True)
            shutil.move(str(new), target)
            dl = target
        except Exception as ex2:
            print("Update: Downloads nicht beschreibbar, neue Version liegt in", new, ex2)
        subprocess.run(["open", "-R", str(dl)])
        return jsonify(manual=True, path=str(dl), tag=rel["tag"])
    log = APP_DIR / "reel.log"
    script = tmp / "update.sh"
    script.write_text(f"""#!/bin/sh
exec >> "{log}" 2>&1
echo "Update-Skript: warte auf Ende von Reel"
while kill -0 {os.getpid()} 2>/dev/null; do sleep 0.3; done
rm -rf "{bundle}.alt"
if mv "{bundle}" "{bundle}.alt" && mv "{new}" "{bundle}"; then
  rm -rf "{bundle}.alt"; echo "Update-Skript: ersetzt"
else
  echo "Update-Skript: Ersetzen fehlgeschlagen, alte Version bleibt"
  [ -d "{bundle}" ] || mv "{bundle}.alt" "{bundle}"
fi
xattr -dr com.apple.quarantine "{bundle}" 2>/dev/null
open "{bundle}"
rm -rf "{tmp}"
""")
    script.chmod(0o755)
    subprocess.Popen(["/bin/sh", str(script)], start_new_session=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    print("Update auf", rel["tag"], "– Reel startet neu")
    threading.Timer(1.0, lambda: os._exit(0)).start()
    return jsonify(ok=True, tag=rel["tag"])


@app.post("/api/queue-delete")
def api_queue_delete():
    name = Path(request.get_json(force=True)["file"]).name
    f = lib() / QUEUE_DIR / name
    if f.suffix == ".json" and f.exists():
        f.unlink()
    global queue_state
    queue_state = [q for q in queue_state if q["file"] != name]
    return jsonify(ok=True)


@app.post("/api/quit")
def api_quit():
    threading.Timer(0.3, lambda: os._exit(0)).start()
    return jsonify(ok=True)


@app.get("/api/status")
def api_status():
    root = lib()
    vids = [f for f in vdir(root).iterdir() if f.suffix.lower() in VIDEO_EXT]
    qdir = root / QUEUE_DIR
    queue = len(list(qdir.glob("*.json"))) if qdir.is_dir() else 0
    with jobs_lock:
        js = list(jobs.values())[-20:]
    s = load_settings()
    try:
        log = (APP_DIR / "reel.log").read_text("utf-8", errors="replace").splitlines()[-40:]
    except Exception:
        log = []
    return jsonify(queue_items=queue_state, log=log, videos=len(vids), queue=queue, no_thumb=sum(1 for f in vids if not thumb_of(f).exists()),
                   library=str(root), cookies_browser=s.get("cookies_browser", ""),
                   can_choose=platform.system() == "Darwin", jobs=js)


@app.get("/media/<name>")
def media(name):
    return send_file(resolve(name), conditional=True)


@app.get("/")
def index():
    return PAGE


# --------------------------------------------------------------------- Seite
PAGE = r"""<!doctype html>
<html lang="de"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Reel – Mac</title>
<style>
:root{--bg:#1a1a1a;--surface:#262626;--surface-2:#2f2f2f;--surface-3:#383838;--border:#333;--border-2:#444;
  --text:#ececec;--text-2:#a0a0a0;--text-3:#6b6b6b;--accent:#FD939F;--good:#81c784;--bad:#e57373;
  --font:ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;--spring:cubic-bezier(.32,.72,0,1);color-scheme:dark}
*{box-sizing:border-box;min-width:0}
[hidden]{display:none!important}
body{margin:0;background:var(--bg);color:var(--text);font:15px/1.5 var(--font);-webkit-font-smoothing:antialiased}
button,input,select{font:inherit;color:inherit}
button{cursor:pointer;background:none;border:0;padding:0}
:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
main{max-width:640px;margin:0 auto;padding:40px 20px 60px;display:flex;flex-direction:column;gap:12px}
.head{display:flex;align-items:flex-end;gap:12px;padding:0 4px 6px}
.head .t{flex:1}
.sub{font-size:13px;color:var(--text-2);display:flex;align-items:center;gap:7px}
.sub::before{content:"";width:7px;height:7px;border-radius:50%;background:var(--good)}
h1{font-size:28px;font-weight:500;letter-spacing:-.4px;line-height:1.15;margin:0}
.card{background:var(--surface);border-radius:20px;padding:18px;display:flex;flex-direction:column;gap:12px}
.label{font-size:12px;font-weight:500;letter-spacing:.4px;text-transform:uppercase;color:var(--text-3)}
.muted{font-size:13px;color:var(--text-2)}
.pill{height:36px;padding:0 16px;border-radius:999px;font-size:14px;font-weight:500;display:inline-flex;align-items:center;justify-content:center;gap:6px;flex-shrink:0;transition:transform .3s var(--spring),background-color .2s}
.pill:active{transform:scale(.95)}
.white{background:#fff;color:#111;text-decoration:none}.dark{background:var(--surface-2);color:var(--text)}
.big{height:48px;font-size:15px}
.row{display:flex;align-items:center;gap:10px}
.row .grow{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.stats{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
.stat{background:var(--bg);border-radius:14px;padding:12px 14px}
.stat b{display:block;font-size:24px;font-weight:500;font-variant-numeric:tabular-nums}
.add{display:flex;flex-direction:column;gap:6px;background:var(--bg);border-radius:16px;padding:6px}
.add:focus-within{box-shadow:0 0 0 1.5px var(--accent)}
.add input{border:0;outline:0;background:transparent;font-size:15px;height:38px;padding:0 10px;width:100%}
.add input::placeholder{color:var(--text-3)}
.add .r{display:flex;gap:6px;align-items:center}
.add .r+.r{border-top:1px solid var(--border)}
.job{display:flex;gap:10px;align-items:baseline;font-size:14px;padding:8px 0;border-top:1px solid var(--border)}
.job:first-child{border-top:0}
.job .s{font-size:12px;white-space:nowrap}
.job .s.läuft,.job .s.wartet{color:var(--accent)}.job .s.fertig{color:var(--good)}.job .s.fehler{color:var(--bad)}
.job .u{flex:1;color:var(--text-2);overflow-wrap:anywhere}
select{background:var(--bg);border:0;border-radius:10px;padding:8px 10px}
.toasts{position:fixed;left:50%;top:14px;transform:translateX(-50%);display:flex;flex-direction:column;gap:8px;z-index:9;align-items:center;width:max-content;max-width:calc(100% - 32px)}
.toast{background:#000;border-radius:18px;padding:8px 14px;font-size:13px;box-shadow:0 8px 30px rgba(0,0,0,.4);display:flex;gap:10px;align-items:center;flex-wrap:wrap}
.toast.err{color:#ffc4c4}
.toast button{color:var(--accent);font-weight:500}
pre{font:12px/1.6 ui-monospace,Menlo,monospace;color:var(--text-2);white-space:pre-wrap;overflow-wrap:anywhere;margin:0;max-height:320px;overflow:auto}
.job .x{color:var(--text-3);font-size:13px}
.bye{max-width:40ch;margin:30vh auto;text-align:center;color:var(--text-2)}
</style></head><body>
<main>
  <header class="head"><div class="t"><div class="sub" id="state">Läuft im Hintergrund</div><h1>Reel auf dem Mac</h1></div>
    <button class="pill dark" id="quit">Beenden</button></header>

  <section class="card" id="upcard" hidden style="flex-direction:row;align-items:center;gap:12px">
    <span style="flex:1"><b style="font-weight:500">Neue Version verfügbar</b><br><span class="muted" id="uptext"></span></span>
    <button class="pill white" id="upbtn">Aktualisieren</button></section>
  <a class="pill white big" id="openweb" href="https://wwwlhlm.github.io/reel/" target="_blank" rel="noopener">Sammlung und Trainings öffnen ↗</a>

  <section class="card">
    <div class="stats"><div class="stat"><b id="nv">–</b><span class="muted">Videos</span></div>
      <div class="stat"><b id="nq">–</b><span class="muted">auf der Warteliste</span></div>
      <div class="stat"><b id="nt">–</b><span class="muted">ohne Vorschaubild</span></div></div>
    <p class="muted" style="margin:0">Links, die du in der Web-App merkst, lädt Reel hier automatisch – solange dieses Programm läuft.</p>
  </section>

  <section class="card">
    <span class="label">Direkt laden</span>
    <form class="add" id="addform">
      <div class="r"><input id="addurl" placeholder="Instagram-Link(s) einfügen" aria-label="Instagram-Link" autocomplete="off"><button class="pill white" type="submit">Laden</button></div>
      <div class="r"><input id="addtags" placeholder="Tags, mit Komma getrennt (optional)" aria-label="Tags" autocomplete="off"></div>
    </form>
    <div id="jobs"></div>
  </section>

  <section class="card" id="qcard" hidden>
    <span class="label">Warteliste</span>
    <div id="qitems"></div>
  </section>

  <section class="card">
    <span class="label">Einstellungen</span>
    <div class="row"><span class="grow"><span class="muted">Ablage</span><br><span id="libpath">…</span></span><button class="pill dark" id="choose">Ordner wählen …</button></div>
    <div class="row"><span class="grow"><span class="muted">Login über Browser</span><br><span class="muted" style="font-size:12px">Nur nötig, wenn Downloads mit Login-Fehler scheitern.</span></span>
      <select id="cookies" aria-label="Login über Browser"><option value="">keiner</option><option value="safari">Safari</option><option value="chrome">Chrome</option>
        <option value="firefox">Firefox</option><option value="edge">Edge</option><option value="brave">Brave</option></select></div>
  </section>

  <p class="muted" id="verline" style="text-align:center;margin:4px 0 0"></p>
  <details class="card" id="logcard"><summary class="label" style="cursor:pointer">Protokoll</summary><pre id="log"></pre></details>
</main>
<div class="toasts" id="toasts" aria-live="polite"></div>
<script>
{
const $=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const post=(u,b)=>fetch(u,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b)});
const short=p=>p.replace(/^\/Users\/[^/]+/,'~');
function toast(msg,err,sticky){const d=document.createElement('div');d.className='toast'+(err?' err':'');d.textContent=msg;$('#toasts').appendChild(d);
  if(!sticky)setTimeout(()=>d.remove(),err?9000:3500);return d}
async function status(){
  try{const s=await (await fetch('/api/status')).json();
    $('#nv').textContent=s.videos;$('#nq').textContent=s.queue;$('#nt').textContent=s.no_thumb;
    $('#libpath').textContent=short(s.library);$('#cookies').value=s.cookies_browser||'';$('#choose').hidden=!s.can_choose;
    $('#jobs').innerHTML=s.jobs.slice().reverse().slice(0,8).map(j=>`<div class="job"><span class="s ${esc(j.status)}">${esc(j.status)}</span><span class="u">${esc(j.url.replace(/^https?:\/\/(www\.)?/,''))}${j.detail?'<br><span class="muted">'+esc(j.detail)+'</span>':''}</span></div>`).join('');
    $('#qcard').hidden=!s.queue_items.length;
    const lbl={wartet:'wartet','lädt':'lädt',fertig:'fertig',fehler:'Fehler',unlesbar:'unlesbar'};
    $('#qitems').innerHTML=s.queue_items.map(q=>`<div class="job"><span class="s ${q.status==='unlesbar'?'fehler':esc(q.status)}">${esc(lbl[q.status]||q.status)}</span>
      <span class="u">${esc((q.url||q.file).replace(/^https?:\/\/(www\.)?/,''))}${q.detail?'<br><span class="muted">'+esc(q.detail)+'</span>':''}</span>
      ${q.status==='unlesbar'||q.status==='fehler'?`<button class="x" data-del="${esc(q.file)}">Entfernen</button>`:''}</div>`).join('');
    if(!$('#logcard').open||!$('#log').textContent)$('#log').textContent=s.log.join('\n')||'Noch keine Einträge.';
  }catch{$('#state').textContent='Nicht erreichbar'}
}
$('#addform').onsubmit=async e=>{e.preventDefault();
  const urls=$('#addurl').value.split(/\s+/).filter(u=>/^https?:\/\//.test(u)),tags=$('#addtags').value.split(',');
  if(!urls.length){toast('Bitte einen Instagram-Link einfügen',true);return}
  await post('/api/download',{urls,tags,note:''});$('#addurl').value='';$('#addtags').value='';toast('Wird geladen …');status()};
$('#qitems').onclick=async e=>{const b=e.target.closest('[data-del]');if(!b)return;await post('/api/queue-delete',{file:b.dataset.del});status()};
$('#cookies').onchange=e=>{post('/api/settings',{cookies_browser:e.target.value});toast('Gespeichert')};
$('#choose').onclick=async()=>{$('#choose').textContent='Dialog ist offen …';
  const r=await (await post('/api/choose-folder',{})).json();$('#choose').textContent='Ordner wählen …';status();
  if(r.movable>0){const d=toast('',false,true);
    d.innerHTML=`${r.movable} Video${r.movable>1?'s':''} liegen noch in ${esc(short(r.previous))}. <button>Hierher verschieben</button><button style="color:var(--text-2)">Nein</button>`;
    const [y,n]=d.querySelectorAll('button');n.onclick=()=>d.remove();
    y.onclick=async()=>{y.textContent='Verschiebt …';const m=await post('/api/move-library',{});d.remove();
      if(m.ok){toast(`${(await m.json()).moved} Videos verschoben`);status()}else toast('Verschieben hat nicht geklappt.',true)}}};
$('#quit').onclick=async()=>{await post('/api/quit',{});document.body.innerHTML='<p class="bye">Reel ist beendet. Gemerkte Links werden erst wieder geladen, wenn du Reel öffnest.</p>'};
async function checkUpdate(){try{const u=await (await fetch('/api/self-update')).json();
  $('#upcard').hidden=!u.newer;$('#uptext').textContent=`${u.latest} · du hast ${u.current||'eine ältere Version'}`+(u.can_install?'':' – bitte von Hand installieren');
  $('#upbtn').hidden=!u.can_install;$('#verline').textContent=u.current?'Version '+u.current:''}catch{}}
$('#upbtn').onclick=async()=>{$('#upbtn').textContent='Lädt …';$('#upbtn').disabled=true;
  const reset=()=>{$('#upbtn').textContent='Aktualisieren';$('#upbtn').disabled=false};
  let r,j={};try{r=await post('/api/self-update',{});j=await r.json()}catch(e){toast('Update hat nicht geklappt: '+e.message+' – Details im Protokoll unten',true);reset();return}
  if(!r.ok){toast('Update hat nicht geklappt: '+(j.error||r.status),true);reset();return}
  if(j.manual){reset();const d=toast('',false,true);d.innerHTML=`macOS lässt Reel sich nicht selbst ersetzen. Der Finder zeigt dir die neue Version (${esc(j.path.split('/').slice(-2,-1)[0]||'')}) – beende Reel und zieh sie in «Programme». <button>OK</button>`;d.querySelector('button').onclick=()=>d.remove();return}
  document.body.innerHTML='<p class="bye">Reel wird aktualisiert und startet gleich neu. Diese Seite lädt sich dann von selbst.</p>';
  const t=setInterval(async()=>{try{const s=await fetch('/api/status');if(s.ok){clearInterval(t);location.reload()}}catch{}},1500)};
status();setInterval(status,3000);checkUpdate();setInterval(checkUpdate,6*3600e3);
}
</script></body></html>"""


if __name__ == "__main__":
    print(f"{datetime.datetime.now():%Y-%m-%d %H:%M} Reel läuft: {URL} – Ordner: {lib()}, ffmpeg: {FFMPEG}")
    threading.Timer(1.0, lambda: webbrowser.open(URL)).start()
    threading.Thread(target=background_loop, daemon=True).start()
    app.run(host="127.0.0.1", port=PORT, debug=False, use_reloader=False)
