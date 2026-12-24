import json
import os
import subprocess
import sys
from pathlib import Path

from django.test import SimpleTestCase

ROOT = Path(__file__).resolve().parents[2]


KEPT_OUT = ("DJANGO_", "VERCEL", "SITE_URL", "WEB_CONCURRENCY", "GUNICORN_THREADS", "PORT")


def load_settings(file: str = "tidytext/settings.py", **env) -> subprocess.CompletedProcess:
    """Run a settings file in a fresh interpreter with only the given environment; print its simple values."""
    clean = {k: v for k, v in os.environ.items() if not k.startswith(KEPT_OUT)}
    return subprocess.run(
        [
            sys.executable,
            "-c",
            "import json, os, runpy; values = runpy.run_path(os.environ['SETTINGS_FILE']); "
            "print(json.dumps({k: v for k, v in values.items() if isinstance(v, (int, str))}))",
        ],
        cwd=ROOT,
        env={**clean, **env, "SETTINGS_FILE": file},
        capture_output=True,
        text=True,
        check=False,
    )


class SecretKeyTests(SimpleTestCase):
    def test_production_refuses_to_start_without_a_key(self):
        result = load_settings(DJANGO_DEBUG="0")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("DJANGO_SECRET_KEY is not set", result.stderr)

    def test_vercel_production_refuses_to_start_without_a_key(self):
        result = load_settings(DJANGO_DEBUG="0", VERCEL="1", VERCEL_ENV="production")
        self.assertNotEqual(result.returncode, 0)

    def test_vercel_previews_start_without_a_key(self):
        result = load_settings(DJANGO_DEBUG="0", VERCEL="1", VERCEL_ENV="preview")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertGreaterEqual(len(json.loads(result.stdout)["SECRET_KEY"]), 50)


class EnvironmentTests(SimpleTestCase):
    """Values as they arrive from a copied .env.example, or typed by hand."""

    def read(self, file: str = "tidytext/settings.py", **env) -> dict:
        result = load_settings(file, **{"DJANGO_SECRET_KEY": "k", **env})
        self.assertEqual(result.returncode, 0, result.stderr)
        return json.loads(result.stdout)

    def test_blank_numbers_use_the_default(self):
        self.assertEqual(self.read(DJANGO_HSTS_SECONDS="")["SECURE_HSTS_SECONDS"], 31536000)
        self.assertEqual(self.read(DJANGO_HSTS_SECONDS=" 60 ")["SECURE_HSTS_SECONDS"], 60)

    def test_blank_gunicorn_numbers_use_the_default(self):
        values = self.read("gunicorn.conf.py", WEB_CONCURRENCY="", GUNICORN_THREADS="", PORT="")
        self.assertGreaterEqual(values["workers"], 1)
        self.assertEqual((values["threads"], values["bind"]), (2, "0.0.0.0:8000"))

    def test_gunicorn_numbers_can_be_set(self):
        values = self.read("gunicorn.conf.py", WEB_CONCURRENCY="3", GUNICORN_THREADS="5", PORT="9000")
        self.assertEqual((values["workers"], values["threads"], values["bind"]), (3, 5, "0.0.0.0:9000"))

    def test_site_url_without_a_scheme_is_https(self):
        # Without one, every canonical link would be a relative address.
        for value in ("example.com", "https://example.com/", " https://example.com "):
            with self.subTest(value):
                self.assertEqual(self.read(SITE_URL=value)["SITE_URL"], "https://example.com")
        self.assertEqual(self.read(SITE_URL="")["SITE_URL"], "")
