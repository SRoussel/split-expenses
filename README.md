# Split

[![CI](https://github.com/SRoussel/split-expenses/actions/workflows/ci.yml/badge.svg)](https://github.com/SRoussel/split-expenses/actions/workflows/ci.yml)

<p>
  <img src="screenshots/ledger.png" alt="The ledger: who owes who, and each expense" width="260">
  <img src="screenshots/add-expense.png" alt="Adding an expense, with suggestions from past names" width="260">
  <img src="screenshots/trends.png" alt="Trends: a year of cash flow and spending by category" width="260">
</p>

<p>
  <img src="screenshots/desktop.png" alt="The desktop page's Reports: a year of spending by month, and where the money went" width="790">
</p>

My partner and I share a lot of expenses, and I wanted an easy way to keep track of who owes who without handing our bank statements to a budgeting app. This is what I ended up with.

It has three parts:

- **Python scripts** that run on my computer. One reads bank statements (PDFs, or the CSV and OFX files banks let you download) and walks me through every transaction so I can mark it as mine, shared, or neither, with a category. The other keeps a running ledger and makes a small summary file for the app. See [src/split_expenses/README.md](src/split_expenses/README.md).
- **A web app** we both use from our phones. It shows the balance, lets either of us add an expense or settle up, and has spending and cash flow reports by month and category. It runs on Cloudflare (a Worker plus a D1 database). See [web/README.md](web/README.md).
- **A desktop page** for every transaction, both of ours, on my computer. It works like a small finance app: a **Register** of every transaction to search and refile, an **Inbox** for going through new statements, **Statements** saying which accounts have a new one to download, a **Budget** per category, **Reports** (where the money went, what changed, recurring charges, what things cost, a year in review) and our **Net worth**. `uv run split-insights` serves it locally, so the details never leave the machine. `--window` opens it in a window of its own, and there's a Start menu shortcut for that. See the split-insights section of [src/split_expenses/README.md](src/split_expenses/README.md#split-insights).

It's built for exactly two people. The app won't let a third person join.

## How the pieces fit

```
bank statements (PDF, CSV, OFX)
        │
        ▼
uv run split-statements      go through each transaction: mine, shared or skip
        │
        ▼
transaction CSVs             stay on my computer
        │
        ▼
uv run split-ledger finish   totals per month and category, then archives the batch
        │
        ▼
split_summary.json           the only thing that goes to the app
        │
        ▼
the web app                  import it from my phone
```

The scripts and the app never talk to each other directly. The summary file is just totals per month and category: no merchant names, no individual purchases. Open it before you import it if you want to see exactly what goes up.

The desktop page can make the same summary file, with any merchants I've renamed or transactions I've refiled there. With a desktop key it can also send it to the app directly instead of as a file; a key can only add and replace statement uploads.

Going the other way, the app can export the ledger as a CSV in the format `split-ledger` reads.

## Getting started

For the scripts you need [uv](https://docs.astral.sh/uv/). From the repo root:

    uv run split-statements path/to/statements

uv sets everything up the first time.

For the app you need Node 22:

    cd web
    npm install
    npm run db:migrate:local
    npm run dev

That runs it locally at http://localhost:5173. Deploying to Cloudflare is a handful of steps, all in [web/README.md](web/README.md).

For the desktop page, build it once and start it from the repo root:

    cd web && npm run build:desktop && cd ..
    uv run split-insights

It opens at http://127.0.0.1:8765. For a window of its own, `uv run split-insights --window`, and `uv run split-insights --install-shortcut` adds that to the Start menu. See the split-insights section of [src/split_expenses/README.md](src/split_expenses/README.md#split-insights).

## A typical month

1. Download the month's statements into `statements/`: PDFs, or the bank's CSV or OFX download.
2. Run `uv run split-statements statements` and go through what's new, or do it in the desktop page's **Inbox**. It remembers merchants, so after the first month it's mostly pressing Enter.
3. Run `uv run split-ledger finish` (add `--person sam` if you're doing Sam's statements on the same computer), or use **Finish this batch** on the desktop page. It writes the summary, moves the batch into `archive/`, and prints the path of the file to import.
4. Get that file to your phone (AirDrop works) and import it in the app under **More > Import statement summary**, saying whose statement it is.
5. Add anything else by hand in the app as it happens, and settle up whenever.

## Privacy

This repo is public, so everything personal is git-ignored: statements and PDFs, `balances/`, transaction CSVs, the ledger, summaries, `data/`, `archive/` and `desktop-data/`. Still, check `git status` before you commit.

CI only runs the checks below. It never deploys and doesn't use any secrets; deploying is a manual step from my computer.

## Tests

    uv run python -m unittest discover -s tests -v    # the scripts
    cd web && npm test                                 # the app's ledger and spending math, and the desktop page's analytics and views
    cd web && npm run test:api                         # the backend, against a throwaway database

And the linters, type check and formatting checks, which CI also runs:

    uv run ruff check && uv run ruff format --check && uv run mypy
    cd web && npm run lint && npm run format:check

## Layout

    src/split_expenses/   the Python scripts (and their README)
    tests/                tests for the scripts
    web/                  the web app (and its README)
    web/desktop/          the desktop page that split-insights serves
    web/shared/           code the app and the Worker share, and the category list (the scripts keep a copy; a test checks they match)
    screenshots/          the pictures in this README (made with made-up data)
    statements/           your statements: PDFs and downloads (git-ignored)
    balances/             brokerage and retirement downloads for Net worth (git-ignored)
    archive/, data/       finished batches, and per-person files from --person (git-ignored)
    desktop-data/         the desktop page's own files: renames, refilings, accounts (git-ignored)
