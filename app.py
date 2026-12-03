import posixpath
import hmac
import os
import re
import sqlite3
from datetime import datetime, timezone
from email.utils import format_datetime
from pathlib import Path
from urllib.parse import unquote, urlsplit, urlunsplit

from flask import Flask, abort, g, jsonify, request, send_from_directory


ROOT = Path(__file__).resolve().parent
MARKDOWN_LINK_PATTERN = re.compile(
    r"(?P<prefix>!?\[[^\]]*\]\()(?P<destination><[^>\r\n]+>|[^\s)\r\n]+)(?P<suffix>[^\r\n)]*\))"
)
STATIC_FILES = {
    "app.css",
    "directory.js",
    "index.html",
    "manage-documents.js",
    "manifest.webmanifest",
    "markdown-site-main.js",
    "master.css",
    "test.html",
    "tests/compiler.js",
}


def clean_relative_path(value):
    if not isinstance(value, str):
        return None
    path = value.strip().replace("\\", "/")
    if (
        not path
        or len(path) > 512
        or path.startswith("/")
        or re.match(r"^[A-Za-z]:", path)
        or any(ord(char) < 32 for char in path)
    ):
        return None
    parts = path.split("/")
    if any(part in ("", ".", "..") for part in parts):
        return None
    return path


def clean_document_path(value):
    path = clean_relative_path(value)
    if path is None or not path.lower().endswith(".md"):
        return None
    return path


def clean_folder_path(value):
    path = clean_relative_path(value)
    if path is None or any(part.lower().endswith(".md") for part in path.split("/")):
        return None
    return path


def ensure_folder(connection, path):
    parts = path.split("/")
    now = current_time()
    for index in range(1, len(parts) + 1):
        folder_path = "/".join(parts[:index])
        connection.execute(
            "INSERT OR IGNORE INTO folders(path, updated_at) VALUES (?, ?)",
            (folder_path, now),
        )


def ensure_document_folders(connection, document_path):
    parts = document_path.split("/")[:-1]
    if parts:
        ensure_folder(connection, "/".join(parts))


def is_within_folder(path, folder_path):
    return path == folder_path or path.startswith(folder_path + "/")


def rewrite_moved_markdown_links(content, document_path, moved_documents):
    base_directory = posixpath.dirname(document_path) or "."

    def replace_link(match):
        destination = match.group("destination")
        is_angle_bracketed = destination.startswith("<") and destination.endswith(">")
        raw_url = destination[1:-1] if is_angle_bracketed else destination
        parsed_url = urlsplit(raw_url)
        if parsed_url.scheme or parsed_url.netloc or not parsed_url.path.lower().endswith(".md"):
            return match.group(0)

        target_path = posixpath.normpath(
            posixpath.join(base_directory, unquote(parsed_url.path))
        ).lstrip("/")
        moved_path = moved_documents.get(target_path)
        if moved_path is None:
            return match.group(0)

        relative_path = posixpath.relpath(moved_path, base_directory)
        updated_url = urlunsplit(("", "", relative_path, parsed_url.query, parsed_url.fragment))
        if is_angle_bracketed:
            updated_url = "<" + updated_url + ">"
        return match.group("prefix") + updated_url + match.group("suffix")

    return MARKDOWN_LINK_PATTERN.sub(replace_link, content)


def current_time():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def create_app(test_config=None):
    app = Flask(__name__)
    app.config.from_mapping(
        DATABASE=os.environ.get("DATABASE", str(ROOT / "instance" / "markdown.db")),
        DOCS_ROOT=str(ROOT),
        SEED_MANIFEST=str(ROOT / "pages.txt"),
        ADMIN_TOKEN=os.environ.get("MDWEB_ADMIN_TOKEN", ""),
        MAX_CONTENT_LENGTH=32 * 1024 * 1024,
        MAX_DOCUMENT_BYTES=1024 * 1024,
    )
    if test_config:
        app.config.update(test_config)

    def get_db():
        if "db" not in g:
            database = Path(app.config["DATABASE"])
            database.parent.mkdir(parents=True, exist_ok=True)
            g.db = sqlite3.connect(database, timeout=30)
            g.db.row_factory = sqlite3.Row
        return g.db

    def initialize_db():
        database = Path(app.config["DATABASE"])
        database.parent.mkdir(parents=True, exist_ok=True)
        connection = sqlite3.connect(database, timeout=30)
        connection.row_factory = sqlite3.Row
        try:
            connection.execute("BEGIN IMMEDIATE")
            connection.execute(
                """
                CREATE TABLE IF NOT EXISTS documents (
                    path TEXT PRIMARY KEY,
                    content TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                )
                """
            )
            connection.execute(
                """
                CREATE TABLE IF NOT EXISTS folders (
                    path TEXT PRIMARY KEY,
                    updated_at TEXT NOT NULL
                )
                """
            )
            connection.execute(
                """
                CREATE TABLE IF NOT EXISTS settings (
                    key TEXT PRIMARY KEY,
                    value TEXT NOT NULL
                )
                """
            )
            seeded = connection.execute(
                "SELECT value FROM settings WHERE key = 'initial_import'"
            ).fetchone()
            if seeded is None:
                root = Path(app.config["DOCS_ROOT"])
                manifest = Path(app.config["SEED_MANIFEST"])
                if manifest.is_file():
                    for entry in manifest.read_text(encoding="utf-8").splitlines():
                        path = clean_document_path(entry)
                        if path is None:
                            continue
                        source = (root / path).resolve()
                        if not source.is_relative_to(root.resolve()) or not source.is_file():
                            continue
                        connection.execute(
                            "INSERT OR IGNORE INTO documents(path, content, updated_at) VALUES (?, ?, ?)",
                            (path, source.read_text(encoding="utf-8"), current_time()),
                        )
                        ensure_document_folders(connection, path)
                connection.execute(
                    "INSERT INTO settings(key, value) VALUES ('initial_import', 'complete')"
                )
            for row in connection.execute("SELECT path FROM documents").fetchall():
                ensure_document_folders(connection, row["path"])
            connection.commit()
        finally:
            connection.close()

    def require_admin():
        configured_token = app.config["ADMIN_TOKEN"]
        if not configured_token:
            return jsonify(error="文档管理尚未启用，请在服务器设置 MDWEB_ADMIN_TOKEN。"), 503
        provided_token = request.headers.get("X-Admin-Token", "")
        if not hmac.compare_digest(provided_token, configured_token):
            return jsonify(error="管理令牌无效。"), 401
        return None

    def read_document_input(data):
        if not isinstance(data, dict):
            return None, None, (jsonify(error="请求内容必须是 JSON 对象。"), 400)
        path = clean_document_path(data.get("path"))
        content = data.get("content")
        if path is None:
            return None, None, (jsonify(error="文档路径无效，请使用以 .md 结尾的相对路径。"), 400)
        if not isinstance(content, str):
            return None, None, (jsonify(error="文档内容必须是字符串。"), 400)
        if len(content.encode("utf-8")) > app.config["MAX_DOCUMENT_BYTES"]:
            return None, None, (jsonify(error="文档大小不能超过 1 MiB。"), 413)
        return path, content, None

    initialize_db()

    @app.teardown_appcontext
    def close_db(_error=None):
        database = g.pop("db", None)
        if database is not None:
            database.close()

    @app.errorhandler(404)
    def api_not_found(_error):
        if request.path.startswith("/api/"):
            return jsonify(error="文档或文件夹不存在。"), 404
        return "Not found", 404

    @app.errorhandler(413)
    def request_too_large(_error):
        if request.path.startswith("/api/"):
            return jsonify(error="请求大小超过服务器限制。"), 413
        return "Request too large", 413

    @app.get("/")
    def home():
        return send_from_directory(ROOT, "index.html")

    @app.get("/<path:filename>")
    def static_files(filename):
        allowed = filename in STATIC_FILES
        if filename in {
            "assets/moyu-logo-day.png",
            "assets/moyu-logo-night.png",
            "assets/moyu-icon-180.png",
            "assets/moyu-icon-192.png",
            "assets/moyu-icon-512.png",
        }:
            allowed = True
        if filename.startswith("jasmine-3.1.0/"):
            allowed = Path(filename).name in {
                "boot.js",
                "jasmine-html.js",
                "jasmine.css",
                "jasmine.js",
                "jasmine_favicon.png",
            }
        if not allowed:
            abort(404)
        return send_from_directory(ROOT, filename)

    @app.get("/api/documents")
    def list_documents():
        database = get_db()
        rows = database.execute(
            "SELECT path, updated_at FROM documents ORDER BY path COLLATE NOCASE"
        ).fetchall()
        folders = database.execute(
            "SELECT path, updated_at FROM folders ORDER BY path COLLATE NOCASE"
        ).fetchall()
        return jsonify(
            documents=[dict(row) for row in rows],
            folders=[dict(row) for row in folders],
        )

    @app.post("/api/admin/verify")
    def verify_admin():
        denied = require_admin()
        if denied:
            return denied
        return jsonify(verified=True)

    @app.get("/api/documents/<path:document_path>")
    def get_document(document_path):
        path = clean_document_path(document_path)
        if path is None:
            abort(404)
        row = get_db().execute(
            "SELECT content, updated_at FROM documents WHERE path = ?", (path,)
        ).fetchone()
        if row is None:
            abort(404)
        response = app.response_class(row["content"], mimetype="text/markdown")
        response.headers["Last-Modified"] = format_datetime(
            datetime.fromisoformat(row["updated_at"]).astimezone(timezone.utc),
            usegmt=True,
        )
        return response

    @app.post("/api/documents")
    def create_document():
        denied = require_admin()
        if denied:
            return denied
        path, content, error = read_document_input(request.get_json(silent=True))
        if error:
            return error
        database = get_db()
        try:
            database.execute(
                "INSERT INTO documents(path, content, updated_at) VALUES (?, ?, ?)",
                (path, content, current_time()),
            )
            ensure_document_folders(database, path)
            database.commit()
        except sqlite3.IntegrityError:
            database.rollback()
            return jsonify(error="该路径下的文档已存在。"), 409
        return jsonify(path=path), 201

    @app.post("/api/documents/import")
    def import_documents():
        denied = require_admin()
        if denied:
            return denied
        uploads = request.files.getlist("files")
        if not uploads:
            return jsonify(error="请选择至少一个 Markdown 文件。"), 400

        documents = []
        seen_paths = set()
        for upload in uploads:
            path = clean_document_path(unquote(upload.filename))
            if path is None:
                return jsonify(error="导入文件必须使用有效的相对 .md 路径。"), 400
            if path in seen_paths:
                return jsonify(error="导入列表中包含重复路径：" + path), 400
            seen_paths.add(path)
            content_bytes = upload.stream.read(app.config["MAX_DOCUMENT_BYTES"] + 1)
            if len(content_bytes) > app.config["MAX_DOCUMENT_BYTES"]:
                return jsonify(error=path + " 超过 1 MiB 限制。"), 413
            try:
                content = content_bytes.decode("utf-8-sig")
            except UnicodeDecodeError:
                return jsonify(error=path + " 不是有效的 UTF-8 Markdown 文件。"), 400
            documents.append((path, content))

        replace_existing = request.form.get("replace_existing") == "true"
        database = get_db()
        database.execute("BEGIN IMMEDIATE")
        upload_paths = list(seen_paths)
        existing_paths = set()
        for offset in range(0, len(upload_paths), 900):
            batch = upload_paths[offset:offset + 900]
            existing_paths.update(
                row["path"]
                for row in database.execute(
                    "SELECT path FROM documents WHERE path IN ({})".format(
                        ",".join("?" for _ in batch)
                    ),
                    tuple(batch),
                )
            )
        conflicts = sorted(existing_paths)
        if conflicts and not replace_existing:
            database.rollback()
            return jsonify(
                error="目标路径已存在文档。启用覆盖后可替换这些文档。",
                conflicts=conflicts,
            ), 409

        imported = []
        replaced = []
        now = current_time()
        try:
            for path, content in documents:
                if path in existing_paths:
                    database.execute(
                        "UPDATE documents SET content = ?, updated_at = ? WHERE path = ?",
                        (content, now, path),
                    )
                    replaced.append(path)
                else:
                    database.execute(
                        "INSERT INTO documents(path, content, updated_at) VALUES (?, ?, ?)",
                        (path, content, now),
                    )
                    imported.append(path)
                ensure_document_folders(database, path)
            database.commit()
        except sqlite3.IntegrityError:
            database.rollback()
            return jsonify(error="导入文档时发生路径冲突，请刷新目录后重试。"), 409
        return jsonify(imported=imported, replaced=replaced)

    @app.put("/api/documents/<path:document_path>")
    def update_document(document_path):
        denied = require_admin()
        if denied:
            return denied
        old_path = clean_document_path(document_path)
        path, content, error = read_document_input(request.get_json(silent=True))
        if old_path is None:
            abort(404)
        if error:
            return error
        database = get_db()
        try:
            cursor = database.execute(
                "UPDATE documents SET path = ?, content = ?, updated_at = ? WHERE path = ?",
                (path, content, current_time(), old_path),
            )
        except sqlite3.IntegrityError:
            database.rollback()
            return jsonify(error="目标路径下的文档已存在。"), 409
        if cursor.rowcount == 0:
            database.rollback()
            abort(404)
        ensure_document_folders(database, path)
        try:
            database.commit()
        except sqlite3.IntegrityError:
            database.rollback()
            return jsonify(error="目标路径下的文档已存在。"), 409
        return jsonify(path=path)

    @app.delete("/api/documents/<path:document_path>")
    def delete_document(document_path):
        denied = require_admin()
        if denied:
            return denied
        path = clean_document_path(document_path)
        if path is None:
            abort(404)
        if path == "index.md":
            return jsonify(error="不能删除首页文档。"), 400
        database = get_db()
        cursor = database.execute("DELETE FROM documents WHERE path = ?", (path,))
        if cursor.rowcount == 0:
            database.rollback()
            abort(404)
        database.commit()
        return "", 204

    @app.post("/api/folders")
    def create_folder():
        denied = require_admin()
        if denied:
            return denied
        data = request.get_json(silent=True)
        path = clean_folder_path(data.get("path")) if isinstance(data, dict) else None
        if path is None:
            return jsonify(error="文件夹路径无效，请输入相对路径且不要使用 .md 扩展名。"), 400
        database = get_db()
        database.execute("BEGIN IMMEDIATE")
        if database.execute("SELECT 1 FROM folders WHERE path = ?", (path,)).fetchone():
            database.rollback()
            return jsonify(error="该文件夹已存在。"), 409
        ensure_folder(database, path)
        database.commit()
        return jsonify(path=path), 201

    @app.put("/api/folders/<path:folder_path>")
    def rename_folder(folder_path):
        denied = require_admin()
        if denied:
            return denied
        old_path = clean_folder_path(folder_path)
        data = request.get_json(silent=True)
        new_path = clean_folder_path(data.get("path")) if isinstance(data, dict) else None
        if old_path is None:
            abort(404)
        if new_path is None:
            return jsonify(error="目标文件夹路径无效。"), 400
        if new_path == old_path:
            return jsonify(path=new_path)
        if new_path.startswith(old_path + "/"):
            return jsonify(error="不能把文件夹移动到自身的子文件夹中。"), 400

        database = get_db()
        database.execute("BEGIN IMMEDIATE")
        folders = [row["path"] for row in database.execute("SELECT path FROM folders")]
        source_folders = [path for path in folders if is_within_folder(path, old_path)]
        if old_path not in source_folders:
            database.rollback()
            abort(404)

        documents = database.execute(
            "SELECT path, content FROM documents"
        ).fetchall()
        source_documents = [
            row for row in documents if row["path"].startswith(old_path + "/")
        ]
        source_folder_set = set(source_folders)
        source_document_set = {row["path"] for row in source_documents}
        moved_folders = {
            folder: new_path + folder[len(old_path):]
            for folder in source_folders
        }
        moved_documents = {
            row["path"]: new_path + row["path"][len(old_path):]
            for row in source_documents
        }
        moved_folder_paths = set(moved_folders.values())
        moved_document_paths = set(moved_documents.values())
        existing_folder_set = set(folders)
        existing_document_set = {row["path"] for row in documents}
        has_collision = (
            any(path in existing_folder_set - source_folder_set for path in moved_folder_paths)
            or any(path in existing_document_set - source_document_set for path in moved_document_paths)
            or bool(moved_folder_paths & moved_document_paths)
        )
        if has_collision:
            database.rollback()
            return jsonify(error="目标位置已存在同名文件或文件夹。"), 409

        now = current_time()
        for row in documents:
            if row["path"] in source_document_set:
                continue
            updated_content = rewrite_moved_markdown_links(
                row["content"], row["path"], moved_documents
            )
            if updated_content != row["content"]:
                database.execute(
                    "UPDATE documents SET content = ?, updated_at = ? WHERE path = ?",
                    (updated_content, now, row["path"]),
                )
        database.executemany(
            "DELETE FROM documents WHERE path = ?",
            ((path,) for path in source_document_set),
        )
        database.executemany(
            "DELETE FROM folders WHERE path = ?",
            ((path,) for path in source_folder_set),
        )
        if "/" in new_path:
            ensure_folder(database, new_path.rpartition("/")[0])
        database.executemany(
            "INSERT INTO folders(path, updated_at) VALUES (?, ?)",
            ((path, now) for path in moved_folder_paths),
        )
        database.executemany(
            "INSERT INTO documents(path, content, updated_at) VALUES (?, ?, ?)",
            (
                (moved_documents[row["path"]], row["content"], now)
                for row in source_documents
            ),
        )
        database.commit()
        return jsonify(path=new_path)

    @app.delete("/api/folders/<path:folder_path>")
    def delete_folder(folder_path):
        denied = require_admin()
        if denied:
            return denied
        path = clean_folder_path(folder_path)
        if path is None:
            abort(404)
        database = get_db()
        database.execute("BEGIN IMMEDIATE")
        folders = [
            row["path"]
            for row in database.execute("SELECT path FROM folders")
            if is_within_folder(row["path"], path)
        ]
        if path not in folders:
            database.rollback()
            abort(404)
        documents = [
            row["path"]
            for row in database.execute("SELECT path FROM documents")
            if row["path"].startswith(path + "/")
        ]
        database.executemany(
            "DELETE FROM documents WHERE path = ?",
            ((document_path,) for document_path in documents),
        )
        database.executemany(
            "DELETE FROM folders WHERE path = ?",
            ((folder_path,) for folder_path in folders),
        )
        database.commit()
        return "", 204

    return app


if __name__ == "__main__":
    create_app().run(
        host=os.environ.get("MDWEB_HOST", "127.0.0.1"),
        port=int(os.environ.get("PORT", "8000")),
    )
