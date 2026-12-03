from io import BytesIO
import sqlite3
import tempfile
import unittest
from pathlib import Path
from urllib.parse import quote

from app import create_app


class DocumentApiTests(unittest.TestCase):
    def setUp(self):
        self.temporary_directory = tempfile.TemporaryDirectory()
        self.root = Path(self.temporary_directory.name)
        (self.root / "docs" / "guide").mkdir(parents=True)
        (self.root / "index.md").write_text(
            "# Library\n\n[Start](docs/guide/start.md)\n",
            encoding="utf-8",
        )
        (self.root / "docs" / "guide" / "start.md").write_text(
            "# Getting started\n", encoding="utf-8"
        )
        self.manifest = self.root / "pages.txt"
        self.manifest.write_text("index.md\ndocs/guide/start.md\n", encoding="utf-8")
        self.config = {
            "TESTING": True,
            "DATABASE": str(self.root / "instance" / "test.sqlite3"),
            "DOCS_ROOT": str(self.root),
            "SEED_MANIFEST": str(self.manifest),
            "ADMIN_TOKEN": "test-secret",
        }
        self.app = create_app(self.config)
        self.client = self.app.test_client()
        self.admin_headers = {"X-Admin-Token": "test-secret"}

    def tearDown(self):
        self.temporary_directory.cleanup()

    def test_imports_markdown_once_and_serves_database_content(self):
        response = self.client.get("/api/documents")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            [item["path"] for item in response.json["documents"]],
            ["docs/guide/start.md", "index.md"],
        )
        self.assertEqual(
            self.client.get("/api/documents/docs/guide/start.md").get_data(as_text=True),
            "# Getting started\n",
        )

        (self.root / "index.md").write_text("# Changed on disk\n", encoding="utf-8")
        create_app(self.config)
        response = self.client.get("/api/documents/index.md")
        self.assertEqual(
            response.get_data(as_text=True),
            "# Library\n\n[Start](docs/guide/start.md)\n",
        )

    def test_create_update_move_and_delete_documents(self):
        response = self.client.post(
            "/api/documents",
            json={"path": "docs/notes/idea.md", "content": "# An idea\n"},
        )
        self.assertEqual(response.status_code, 401)

        response = self.client.post(
            "/api/documents",
            headers=self.admin_headers,
            json={"path": "docs/notes/idea.md", "content": "# An idea\n"},
        )
        self.assertEqual(response.status_code, 201)

        duplicate = self.client.post(
            "/api/documents",
            headers=self.admin_headers,
            json={"path": "docs/notes/idea.md", "content": "duplicate"},
        )
        self.assertEqual(duplicate.status_code, 409)

        other = self.client.post(
            "/api/documents",
            headers=self.admin_headers,
            json={"path": "docs/notes/other.md", "content": "other"},
        )
        self.assertEqual(other.status_code, 201)

        collision = self.client.put(
            "/api/documents/docs/notes/idea.md",
            headers=self.admin_headers,
            json={"path": "docs/notes/other.md", "content": "collision"},
        )
        self.assertEqual(collision.status_code, 409)

        moved = self.client.put(
            "/api/documents/docs/notes/idea.md",
            headers=self.admin_headers,
            json={"path": "archive/idea.md", "content": "# Updated idea\n"},
        )
        self.assertEqual(moved.status_code, 200)
        self.assertEqual(
            self.client.get("/api/documents/archive/idea.md").get_data(as_text=True),
            "# Updated idea\n",
        )
        self.assertEqual(self.client.get("/api/documents/docs/notes/idea.md").status_code, 404)

        self.assertEqual(
            self.client.delete("/api/documents/archive/idea.md", headers=self.admin_headers).status_code,
            204,
        )
        self.assertEqual(self.client.get("/api/documents/archive/idea.md").status_code, 404)

    def test_rejects_unsafe_paths_and_protects_the_home_document(self):
        for path in ("../outside.md", "/absolute.md", "docs//empty.md", "notes.txt"):
            response = self.client.post(
                "/api/documents",
                headers=self.admin_headers,
                json={"path": path, "content": "bad"},
            )
            self.assertEqual(response.status_code, 400, path)

        response = self.client.delete("/api/documents/index.md", headers=self.admin_headers)
        self.assertEqual(response.status_code, 400)
        self.assertEqual(self.client.get("/api/documents/index.md").status_code, 200)

    def test_supports_hash_characters_in_document_and_folder_names(self):
        created = self.client.post(
            "/api/documents",
            headers=self.admin_headers,
            json={"path": "c#1/第01课 C#.md", "content": "# C# 入门\n"},
        )
        self.assertEqual(created.status_code, 201)
        document = self.client.get("/api/documents/c%231/%E7%AC%AC01%E8%AF%BE%20C%23.md")
        self.assertEqual(document.status_code, 200)
        self.assertEqual(document.get_data(as_text=True), "# C# 入门\n")

        renamed = self.client.put(
            "/api/folders/c%231",
            headers=self.admin_headers,
            json={"path": "guides#1"},
        )
        self.assertEqual(renamed.status_code, 200)
        self.assertEqual(
            self.client.get("/api/documents/guides%231/%E7%AC%AC01%E8%AF%BE%20C%23.md").status_code,
            200,
        )

    def test_database_and_source_documents_are_not_served_as_static_files(self):
        self.assertEqual(self.client.get("/pages.txt").status_code, 404)
        self.assertEqual(self.client.get("/docs/guide/start.md").status_code, 404)
        self.assertEqual(self.client.get("/instance/test.sqlite3").status_code, 404)
        response = self.client.get("/")
        self.assertEqual(response.status_code, 200)
        self.assertIn('rel="icon"', response.get_data(as_text=True))
        response.close()
        icon = self.client.get("/assets/moyu-logo-day.png")
        self.assertEqual(icon.status_code, 200)
        self.assertEqual(icon.mimetype, "image/png")
        icon.close()
        manifest = self.client.get("/manifest.webmanifest")
        self.assertEqual(manifest.status_code, 200)
        self.assertEqual(manifest.mimetype, "application/manifest+json")
        self.assertEqual(manifest.json["display"], "fullscreen")
        self.assertEqual(
            [icon["sizes"] for icon in manifest.json["icons"]],
            ["192x192", "512x512"],
        )
        manifest.close()

    def test_write_api_requires_a_configured_admin_token(self):
        app = create_app({**self.config, "ADMIN_TOKEN": ""})
        client = app.test_client()
        response = client.post(
            "/api/documents",
            headers=self.admin_headers,
            json={"path": "new.md", "content": "# New"},
        )
        self.assertEqual(response.status_code, 503)

    def test_admin_verification_endpoint(self):
        self.assertEqual(self.client.post("/api/admin/verify").status_code, 401)
        invalid = self.client.post(
            "/api/admin/verify",
            headers={"X-Admin-Token": "invalid"},
        )
        self.assertEqual(invalid.status_code, 401)
        verified = self.client.post(
            "/api/admin/verify",
            headers=self.admin_headers,
        )
        self.assertEqual(verified.status_code, 200)
        self.assertEqual(verified.json, {"verified": True})

        app = create_app({**self.config, "ADMIN_TOKEN": ""})
        unavailable = app.test_client().post(
            "/api/admin/verify",
            headers=self.admin_headers,
        )
        self.assertEqual(unavailable.status_code, 503)

    def test_imports_and_replaces_markdown_files(self):
        unauthorized = self.client.post(
            "/api/documents/import",
            data={"files": [(BytesIO(b"# Unauthorized\n"), "private.md")]},
        )
        self.assertEqual(unauthorized.status_code, 401)

        imported = self.client.post(
            "/api/documents/import",
            headers=self.admin_headers,
            data={
                "files": [
                    (BytesIO(b"# New guide\n"), "library/guide/start.md"),
                    (BytesIO(b"# Notes\n"), "library/notes.md"),
                    (
                        BytesIO(b"# C# intro\n"),
                        quote("c#1/第01课 C#.md", safe="/"),
                    ),
                ],
            },
        )
        self.assertEqual(imported.status_code, 200)
        self.assertEqual(len(imported.json["imported"]), 3)
        self.assertIn("c#1/第01课 C#.md", imported.json["imported"])
        self.assertEqual(imported.json["replaced"], [])
        self.assertIn(
            "library/guide",
            [folder["path"] for folder in self.client.get("/api/documents").json["folders"]],
        )
        self.assertEqual(
            self.client.get("/api/documents/c%231/%E7%AC%AC01%E8%AF%BE%20C%23.md").get_data(as_text=True),
            "# C# intro\n",
        )

        conflict = self.client.post(
            "/api/documents/import",
            headers=self.admin_headers,
            data={
                "files": [(BytesIO(b"# Replacement\n"), "library/guide/start.md")],
            },
        )
        self.assertEqual(conflict.status_code, 409)
        self.assertEqual(conflict.json["conflicts"], ["library/guide/start.md"])
        self.assertEqual(
            self.client.get("/api/documents/library/guide/start.md").get_data(as_text=True),
            "# New guide\n",
        )

        replaced = self.client.post(
            "/api/documents/import",
            headers=self.admin_headers,
            data={
                "files": [(BytesIO(b"# Replacement\n"), "library/guide/start.md")],
                "replace_existing": "true",
            },
        )
        self.assertEqual(replaced.status_code, 200)
        self.assertEqual(replaced.json["replaced"], ["library/guide/start.md"])
        self.assertEqual(
            self.client.get("/api/documents/library/guide/start.md").get_data(as_text=True),
            "# Replacement\n",
        )

        invalid = self.client.post(
            "/api/documents/import",
            headers=self.admin_headers,
            data={"files": [(BytesIO(b"bad"), "../outside.md")]},
        )
        self.assertEqual(invalid.status_code, 400)

    def test_create_rename_and_delete_nested_folders(self):
        denied = self.client.post("/api/folders", json={"path": "workspace"})
        self.assertEqual(denied.status_code, 401)

        created = self.client.post(
            "/api/folders",
            headers=self.admin_headers,
            json={"path": "workspace/sub"},
        )
        self.assertEqual(created.status_code, 201)
        folders = self.client.get("/api/documents").json["folders"]
        self.assertIn("workspace", [folder["path"] for folder in folders])
        self.assertIn("workspace/sub", [folder["path"] for folder in folders])

        duplicate = self.client.post(
            "/api/folders",
            headers=self.admin_headers,
            json={"path": "workspace/sub"},
        )
        self.assertEqual(duplicate.status_code, 409)

        for path in ("../outside", "/absolute", "notes.md"):
            invalid = self.client.post(
                "/api/folders",
                headers=self.admin_headers,
                json={"path": path},
            )
            self.assertEqual(invalid.status_code, 400, path)

        for path in ("workspace/sub/idea.md", "workspace/sub/nested/plan.md"):
            response = self.client.post(
                "/api/documents",
                headers=self.admin_headers,
                json={"path": path, "content": "# " + path},
            )
            self.assertEqual(response.status_code, 201)

        renamed = self.client.put(
            "/api/folders/workspace/sub",
            headers=self.admin_headers,
            json={"path": "archive/sub"},
        )
        self.assertEqual(renamed.status_code, 200)
        documents = [
            item["path"]
            for item in self.client.get("/api/documents").json["documents"]
        ]
        self.assertIn("archive/sub/idea.md", documents)
        self.assertIn("archive/sub/nested/plan.md", documents)
        self.assertNotIn("workspace/sub/idea.md", documents)
        folders = [
            item["path"]
            for item in self.client.get("/api/documents").json["folders"]
        ]
        self.assertIn("archive/sub/nested", folders)

        collision = self.client.put(
            "/api/folders/archive/sub",
            headers=self.admin_headers,
            json={"path": "docs/guide"},
        )
        self.assertEqual(collision.status_code, 409)

        recursive_delete = self.client.delete(
            "/api/folders/archive/sub",
            headers=self.admin_headers,
        )
        self.assertEqual(recursive_delete.status_code, 204)
        self.assertEqual(self.client.get("/api/documents/archive/sub/idea.md").status_code, 404)
        folders = self.client.get("/api/documents").json["folders"]
        self.assertNotIn("archive/sub", [folder["path"] for folder in folders])

    def test_renaming_a_folder_updates_links_from_other_documents(self):
        response = self.client.put(
            "/api/folders/docs",
            headers=self.admin_headers,
            json={"path": "manuals"},
        )
        self.assertEqual(response.status_code, 200)
        index = self.client.get("/api/documents/index.md").get_data(as_text=True)
        self.assertIn("[Start](manuals/guide/start.md)", index)
        self.assertEqual(
            self.client.get("/api/documents/manuals/guide/start.md").status_code,
            200,
        )

    def test_migrates_existing_database_to_explicit_folders(self):
        database_path = self.root / "instance" / "previous.sqlite3"
        database_path.parent.mkdir(parents=True, exist_ok=True)
        connection = sqlite3.connect(database_path)
        connection.executescript(
            """
            CREATE TABLE documents (
                path TEXT PRIMARY KEY,
                content TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            CREATE TABLE settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );
            INSERT INTO documents VALUES (
                'legacy/notes/old.md', '# Existing content', '2026-01-01T00:00:00+00:00'
            );
            INSERT INTO settings VALUES ('initial_import', 'complete');
            """
        )
        connection.close()

        app = create_app({**self.config, "DATABASE": str(database_path)})
        client = app.test_client()
        response = client.get("/api/documents")
        self.assertIn(
            "legacy",
            [folder["path"] for folder in response.json["folders"]],
        )
        self.assertIn(
            "legacy/notes",
            [folder["path"] for folder in response.json["folders"]],
        )
        self.assertEqual(
            client.get("/api/documents/legacy/notes/old.md").status_code,
            200,
        )


if __name__ == "__main__":
    unittest.main()
