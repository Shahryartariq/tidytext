# TidyText

Free, private text cleaner: fixes PDF line breaks, extra spaces, duplicates and letter case, in the browser. Live: https://tidytext.vercel.app

## Stack

Django 6.1 on Python 3.12, vanilla JavaScript, WhiteNoise, Gunicorn, Docker. Linting with Ruff.

## Commands

- `make install`: create the virtualenv and install dev dependencies
- `make env`: create `.env` from `.env.example`
- `make dev`: run the dev server on http://localhost:8000
- `make test`: run the Python and JavaScript tests
- `make compare`: clean random texts in Python and JavaScript and compare
- `make lint` and `make format`: check and fix code style
- `make ci`: lint, tests, comparison, deploy checks and dependency audit
- `npm run e2e`: browser tests

## Rules

- Never commit to `main`. Work on a branch and open a pull request.
- Before opening a pull request, run `make ci`. CI runs on every pull request.
- Write commit messages and pull request titles as one plain sentence that says what changed.
- Never commit secrets or `.env` files. A new environment variable also goes in `.env.example`, with no real value.
- Use the `make` targets instead of calling `python manage.py` or `pip` directly.
- The cleaning rules in `tools/transforms.py` and `static/js/transforms.js` must give the same result. The `cleaning-rules` skill has the steps.
- Text is cleaned in the browser and never sent to the server. Do not add a feature that uploads user text.
- Runtime dependencies are listed in both `pyproject.toml` and `requirements.txt`. Keep them identical; a test checks this.
- Add user-visible changes to `CHANGELOG.md`.
- When behaviour or setup changes, update `README.md` in the same pull request.
