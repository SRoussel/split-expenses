# Python scripts

These run on your computer and never send anything anywhere. There are three:

- `split-statements` reads bank statements (PDFs, or CSV and OFX downloads) and goes through every transaction once: money out is yours, shared or excluded; money in is income, a return or excluded. Each gets a category.
- `split-ledger` keeps a running balance of who owes who, and writes the totals-only summary that the web app imports.
- `split-insights` opens a page in your browser with every transaction you've gone through, for digging into where the money goes, and your net worth.

Run them from the repo root, not from this folder. For how they fit with the web app, see the [main README](../../README.md).

The scripts keep your data in plain files (`ledger.csv`, `split_transactions.csv`, `personal_transactions.csv`, `split_summary.json`, `.split_state.json`, `data/` for `--person`, and your PDFs in `statements/`). The `.gitignore` leaves those out of the repo on purpose, along with `archive/`, `balances/` and `desktop-data/`. This repo is public, so check `git status` before every commit.

## Setup

Run them from the repo root with `uv run split-statements`, `uv run split-ledger` and `uv run split-insights`. There's nothing to install by hand: the first time, uv sets up the project and its one dependency, `pdfplumber`. Your files are read and written in the folder you run the commands from.

**Both of you on one computer:** add `--person sam` (any short name) to `split-statements` and `split-ledger summarize` / `finish`. That person's review progress, remembered vendors, transaction files and summary then live in `data/sam/`, so the two of you never mix. Without `--person`, the files are in the repo root as before.

To run the tests: `uv run python -m unittest discover -s tests -v`.

## split_statements.py

Put your statements in a folder and point the script at it:

    uv run split-statements path/to/statements

Statements can be PDFs, or the CSV and OFX/QFX files most banks let you download from their transaction history. The downloads are more reliable than reading text out of a PDF, and PDFs keep working the same as before; a folder can have both. Just don't put a PDF and a download of the same account and dates in together, or those transactions show up twice.

CSV layouts differ from bank to bank. It finds the date, description and amount columns itself (or separate debit and credit columns). With one amount column it has to guess which sign is money out, so it goes with whichever sign most rows have (most rows are purchases) and says so next to the file name. If it guesses wrong, add `--csv-sign negative-out` or `--csv-sign positive-out`. Downloading an overlapping date range again is fine: transactions already reviewed aren't asked about again.

It groups what's left to review **by merchant**, so "STARBUCKS ×12 · $54.20" is one question covering all twelve. Each question is a single keypress, no Enter:

- **Money out:** `s` self (your own spending), `p` split (shared with your partner), `x` exclude.
- **Money in:** `i` income (paychecks, interest earned), `r` return (asks the category of the original purchase and whether it was shared; a return *reduces* that category), `x` exclude.
- **Categories** are one key each: `1`–`9`, then `a` housing, `b` other (the menu shows them). `Esc` goes back.
- **Enter** accepts the suggestion, when there is one. Suggestions come from your own answers for similar merchant names first, then a built-in keyword list (Safeway → groceries, Uber → transport, payroll → income, Zelle → exclude…). They're worked out on your computer and never applied without a keypress.
- **Answers are remembered** for that merchant (separately for money out and in), so next time it's applied without asking. Hold **Shift** (`S`, `P`, `X`…) for "this time only".
- **A merchant with several transactions is listed, numbered**, even when its answer is remembered: Enter accepts the remembered answer for all of them. `c` changes some lines first (type `2`, `2,5` or `3-6`, then the answer), for a one-off like a TV at Costco. Those lines are answered this time only; the merchant keeps its usual answer. Amounts much bigger than the merchant's usual are marked.
- `e` answers a group's transactions one by one (when a merchant isn't always the same thing; those answers aren't remembered).
- `u` undoes your last answer: its lines, its remembered rule, and anything applied automatically after it. It then asks again. Undo works within one session.
- `k` skips for now, `q` quits (progress is saved as you go).
- **Exclude** is for money that's neither spending nor income: credit-card payments, transfers between your own accounts, and money between the two of you (paying each other back is already tracked by the ledger). Counting these would double-count.
- **`?` (unclear)** lines weren't under a heading saying whether they're money out or in, and had no minus sign. It asks: `o` out, `n` in or `x` exclude. Nothing is guessed or dropped.

The categories are groceries, dining, household, utilities, transport, health, entertainment, travel, gift, housing and other. (The list is shared with the web app, in `web/shared/categories.json`.) Subscriptions, fees and hobbies used to be categories; files that still have them count those rows as other.

Shared transactions are saved to `split_transactions.csv` and your own (including income, and returns as negative amounts) to `personal_transactions.csv`. Both have the columns `date`, `amount`, `vendor`, `category` and `id` (which transaction it was), and neither ever leaves your computer.

**Running it again is safe.** Each row records which transaction it came from, so answering a transaction again (after `--reset`, or with a different answer) *replaces* its row instead of adding a second one, and excluding it removes the row. If a transaction looks new but one with the same date, amount and merchant is already recorded (a renamed PDF, the same statement downloaded twice, or a fix to how statements are read), it asks before adding it: `s` skips it, `a` adds it anyway for a genuine second purchase. The progress file is saved in one step, so a crash can't damage it; if it ever can't be read, the script stops and says so instead of quietly starting over.

Remembered merchants are matched loosely: numbers at the end of a vendor name and things like `PMT ID: 12345` are ignored when matching, so "CON EDISON PMT ID: 111" and "CON EDISON PMT ID: 222" count as the same vendor.

It keeps track of what you've already gone through in `.split_state.json`, so you can quit partway and pick up later.

Options:

- `--person NAME` keep this person's files in `data/NAME/`
- `--csv-sign negative-out` or `positive-out` say which sign is money out in CSV downloads with one amount column
- `-o FILE` save splits somewhere other than `split_transactions.csv`
- `--personal-output FILE` save your own transactions somewhere other than `personal_transactions.csv`
- `--dump` just print what it parsed, no questions
- `--reset` go through everything again (remembered merchants are kept, and new answers replace the old rows)
- `--clear-rules` forget the remembered vendors
- `--no-color` turn off colors

Run it with `--dump` first on a new statement. Every bank formats these differently, so check that the dates, amounts and directions (out, in, unknown) look right. It also prints how many lines it found of each kind per file; lots of "unclear" means the bank's section headings aren't recognised, and the matching rules near the top of the script are what to change. Remembered vendors from older versions that only say "self" ask for a category once.

## split_ledger.py

The balance is always worked out from `ledger.csv`, so you can open that file and fix a mistake by hand if you need to.

Set a starting balance if there is one:

    uv run split-ledger init --i-owe 500
    uv run split-ledger init --partner-owes 600

Add an expense (amount, who paid, then a name):

    uv run split-ledger add 84.20 me groceries
    uv run split-ledger add 120 partner power bill

Expenses are split 50/50 unless you say otherwise, for example `--my-share 70` if you owe 70% of it. Run `add` with nothing after it and it will ask you for each piece.

Add the total from the statement script:

    uv run split-ledger import split_transactions.csv

This adds one entry named after the date range, like `Expenses 01/15/26-02/03/26`. It assumes you paid and it's split 50/50. Use `--payer partner` or `--my-share 60` to change that, and `--name` to call it something else. It won't add an entry with the same name twice unless you use `--force`.

For the web app, make a summary instead of importing:

    uv run split-ledger summarize                 # your files
    uv run split-ledger summarize --person sam    # Sam's files, in data/sam/

It writes `split_summary.json` with only totals per month and category: one block for the shared transactions, one for your own spending and income (`--no-personal` leaves that out; `-o FILE` writes it elsewhere). No merchants, purchase dates or individual amounts. That small file is the only thing the app's import accepts, so your individual transactions never leave your computer. Open it to see exactly what the app will get.

Or do both steps at once, summarize and then archive:

    uv run split-ledger finish --person sam

`uv run split-ledger archive` does just the second step. `finish` writes the summary, moves the batch into `archive/<date>/` (see "A typical month" in the [main README](../../README.md#a-typical-month)) and prints the path of the summary to import, like `archive/sam/2026-11-08/split_summary.json`. If there's nothing to summarize, nothing is moved. It takes `--no-personal` and `--name` like `summarize`; the personal transactions are archived either way. It stops if a `split_summary.json` from an earlier `summarize` is still there, since that one may already be imported.

One thing to watch: importing doesn't clear `split_transactions.csv`. If you review more statements and import again, the old transactions get counted again. Either delete the CSV after you import it, or use `-o` to start a new file next time.

Pay each other back:

    uv run split-ledger settle              # pays off the whole balance
    uv run split-ledger settle 100 me       # you paid your partner $100

Check where things stand:

    uv run split-ledger balance
    uv run split-ledger history

In `history`, a positive balance means your partner owes you and a negative one means you owe them.

Use `--ledger FILE` to keep a different ledger file, and `--no-color` to turn off colors.

## split-insights

The phone app only ever sees monthly totals. This is the other side: every transaction on this computer, in one page, for the kind of digging you'd do at a desk. Build the page once, then start it:

    cd web && npm install && npm run build:desktop && cd ..
    uv run split-insights

It opens http://127.0.0.1:8765 in your browser (under WSL, your Windows browser). `--window` opens it in a window of its own instead (below). `--port` picks another port, `--no-open` doesn't open the browser, and `--dir` reads the files from another folder. Ctrl+C stops it.

It reads every `split_transactions.csv` and `personal_transactions.csv` it can find: the current batch, `data/<person>/`, and everything in `archive/`. When the same statement shows up in more than one batch (an archived copy and a second pass, say), the newest file wins, so nothing is counted twice. The terminal prints what came from where.

The page runs on `127.0.0.1` and only answers to that address, so other machines and other websites can't read it. Reload it after going through new statements. Merchant names are cleaned up from what the bank sends (`TST* CAFE BLUEBELL 207-555-0100 ME 6462 1111` becomes Cafe Bluebell); hover a name in the transactions list to see the original.

The sidebar has six screens: Register, Inbox, Statements, Budget, Reports and Net worth. Each starts with a sentence that sums it up, like "You spent $54,316 in the last 12 months, $4,526 a month", with the other figures in a line under it. The bar at the top of the Register and Reports picks the period, whose spending (yours, the other person's or both), shared or personal, the category, and searches; what's picked shows as chips you can clear one at a time. `/` jumps to search, and Esc clears.

**Register** is where the page opens: every transaction for what's picked, newest first, to read, search, refile and add to (below).

**Reports** has five tabs. **Where it went** is the charts. Spending by month is a column per month, stacked by category or, with the switch beside its title, by shared and personal; click a month to filter everything by it. Then the money as a flow: money in on the left, split into shared, personal and what you kept, and those into categories on the right. Hover a band for the amount; click a category to filter by it. "Categories by month" is the plain grid: a row per category, a column per month, with totals and the monthly average. Each cell is shaded in its category's colour by how far that month ran over the category's average month, so a heavy month stands out in a small category as much as in a big one, and steady ones like rent stay pale. Click a cell for that category in that month, or a row or month on its own. Under it are the categories and top merchants. Each category keeps one colour everywhere; the charts give their own colour only to the seven biggest (housing, dining, groceries, entertainment, travel, utilities, transport) and put the rest together in grey as "Everything else", since past seven colours a chart gets hard to read.

**What changed** compares a month with the six before it: which categories and merchants went up or down, places you went for the first time, and regulars you skipped. **What things cost** is my own inflation: at the places I go regularly, the usual (median) amount a visit in the latest three months against the same three months a year before (with less than a year of files, the first three months, as long as they start six months earlier). It's by category and by place, each place counting by what I spent there before, so it's what my old basket costs now. Since it's per visit it mixes prices with what I buy, so a place needs two visits in each stretch to count, and anything that more than doubled or halved is shown but left out. **Recurring charges** finds subscriptions, memberships and bills from merchants that charge on a steady schedule, with what each costs a year, when the next one is due, and any price change. Bills that vary (electricity) count when they're filed as utilities or housing. **Year in review** sums up a calendar year: totals against the same months the year before (when your files have them), month by month, categories, top merchants, and a few highlights like the biggest purchase (rent and bills aside), the place you went most, and new places. Click anything in these tabs to see those transactions in the Register.

**Budget** sets a monthly amount per category for the two of you together (shared and personal) and shows each month against it: the five months before, each shaded in the category's colour by how far it went over the budget (or, without one, the usual month), what's left or how far over this month, a bar per category, and the monthly average over the past year. "Fill in the rest from your averages" gives each category without a budget its average, rounded up to $10. Budgets are saved in `desktop-data/budgets.json`. This is the one place they're set: they go to the phone app's Home screen with each summary you send or export (once you've set any), or right away with "Send budgets to the app", which needs a desktop key.

**Inbox** does what `split-statements` does, on the page: the statements in `statements/` (or `statements/<name>/` for the other person's), grouped by merchant with a suggestion, and the same keys (Enter accepts, `s` mine, `p` shared, `x` exclude, `i` income, `r` return, then a number or letter for the category, Shift for this time only, `k` skip, `u` undo, `e` one at a time). **Accept all remembered** (`a`) applies every merchant's remembered answer at once, like the terminal does without asking; a merchant with a line that's bigger than usual is left for a look, and one undo takes it all back. Tick some of a merchant's lines to answer just those differently. Statements can be dropped onto the screen (or added with "Add files") instead of copied into the folder: they're saved there, never over another file, and a file that's already there under any name is left out so nothing is gone through twice. The sidebar shows how many are left to go through. It writes the same files and remembers merchants in the same place, so I can start in the terminal and finish on the page or the other way round. Each statement is read once and kept in `desktop-data/statement-transactions.json`, so the first visit takes a while with a lot of PDFs. When a month's done, **Finish this batch** does what `uv run split-ledger finish` does: it makes the summary for the phone app and moves the batch into `archive/<date>/`, so the next one starts clean. Then "Send or export for the app" opens the export.

**Statements** lists each account with a statement (or download) in `statements/` and `balances/`: the day its newest one runs to, when the next should be out, and a strip of the past twelve months showing which have a statement, which are missing between two that don't, and which have one out now to download. Accounts that need something come first, and the sidebar counts the ones with a new statement out, so I know what to download next time. Under it, where the transactions come from: each folder, and how many of its rows count.

**Net worth** adds up what the two of you have and owe, month by month: cash, investments, retirement and property above the line, cards and loans below it, with net worth and your savings rate (the share of income you didn't spend, from the transactions above, over the 12 months up to the last full one). It only counts people whose income is in the files: if only mine is, it's my income against my own spending and my part of what's shared (half, or a transaction's own split), not the other person's spending too. Add each account once, saying whose it is (yours, the other person's or joint). Give an account the last four digits of its number and its balances come from your statements: the closing balance on each PDF ("Ending balance on…" for bank accounts, "New Balance Total" for cards) and the balance in OFX downloads. Your statements go in `statements/`, the other person's in `statements/<name>/`. CSV downloads work too: a bank CSV with a running balance column fills in one balance per month, and a brokerage or retirement holdings download (Fidelity, Vanguard, Schwab and the like) is added up into that account's total, as of the date in the file or the day you saved it. Put holdings downloads in `balances/` (`balances/<name>/` for the other person's; git ignores it). If a file doesn't have an account number column, put the last four digits in its name, like `brokerage-1234.csv`; the page lists any file it couldn't match. Accounts without statements here (retirement, a brokerage, the house) you update with "Update balances", usually once a month. It lists the statement accounts too, so you can type a balance for a month whose statement is missing or wrong; a typed balance wins over a statement one on the same day. Each month uses the latest balance known by then. "Count the home and its mortgage" leaves both out together, for net worth without the house. Accounts and typed balances are saved in `desktop-data/accounts.json`. When you export or send a summary, it also takes one number for the phone app's Home: your net worth at the end of the latest month, and the month before (everyone's accounts, the home included). Just those totals, never the accounts. Under the chart, "Where this is heading" projects your savings and investments forward: what you save each month until you retire, then what you spend each month after, with Social Security or a pension from the age you give. It starts from your balances and what your transactions say you save and spend, and runs a couple of thousand futures with good and bad market years, all in today's dollars. You get the likely amount at retirement with a range, how often the money lasts, and how much you could spend a month and still have it last in 9 of 10 futures. Withdrawals in retirement include income tax on the part that comes from pre-tax accounts, and the share in stocks moves from today's mix to a calmer one by retirement. Market years are replayed from real US returns after inflation since 1928 (Aswath Damodaran's yearly stock, bond and T-bill returns from NYU Stern, in `web/desktop/history.ts`), in stretches of about 8 years in a row so long slumps like the 1970s come through, with stocks set to do 2% a year less than they did unless you change it; or you can switch to smooth guesses of your own. It also says what the worst 1 in 10 futures look like: the age the money runs out, or what's left at the end. The chart shows the middle outcome, a darker band for half of the futures and a lighter one for 8 in 10, plus a few single futures as thin lines, since no real future follows the bands. It only varies the markets, not how long you live or how your saving and spending turn out. Under the chart, "What if I spend" puts a price on a big decision: something once now (a car, a trip), or an amount a month for some years or from now on (more rent, a car payment). It says how much less I'd likely have at retirement, whether the odds of the money lasting change, and what it takes to make up for it: spending so much a month less in retirement for the same 9 in 10 odds, or retiring so many months later. A monthly cost comes out of saving until retirement and adds to spending after. "In retirement" picks how spending behaves: the same every year whatever the markets do, or with guardrails, the way people actually spend: a tenth less in a year when a bad stretch has left savings well behind (the share of them a year's spending takes is a fifth over where it started), and a tenth more when a good one has put them well ahead, never below 75% or above 125% of the amount you typed. With guardrails the money lasts more often, and the projection says how low spending dips at worst. Under the chart, "What matters most" keeps the same 9 in 10 odds and turns the plan around: the earliest age you could retire, how much is enough on the day you retire, and how much would be enough today to stop saving and still retire on time ("coasting"). Then each lever on its own, both ways (retiring two years sooner or later, guardrails or the same spending every year, saving $500 a month more or less, 10 points more or less in stocks, stocks doing 1% a year better or worse, making it last 5 years more or less, Social Security 20% higher or lower, tax 5 points either way), as a bar for how much more or less you could spend a month in retirement, biggest first. Last, a grid of retirement ages against monthly spending, each cell saying how often the money lasts: blue where it's 9 in 10 or better, red where it isn't. It's only as good as the assumptions you give it; they're saved in `desktop-data/projection.json`.

**What you own** splits the investment and retirement accounts into US stocks, international stocks, bonds and cash. Under "Funds" I list each fund once with what it's made of in percent (the fund's page has its asset allocation); then "Edit" on an account takes the dollars in each fund, as of a day. Those dollars give the account's mix, which is applied to its latest balance, so it stays right as balances come in without retyping. Target-date and balanced funds move toward bonds over the years, so a fund whose mix is over a year old gets flagged. It shows the mix for both of us and each person, and against a target (a share in stocks, and how much of that is international) it says how far off each part is and what new money would even it out without selling, naming a fund I already hold for each part. If an account has a holdings download in `balances/` (the same files that give its balance), its funds come from there instead of typing: each line is matched to a fund by its ticker (or name, or a ticker written in a fund's name like "Total US stock (VTI)"), and a download newer than what I typed wins. Funds it hasn't seen show up in a note with "Add them", which puts them in the Funds list with a first guess at their mix from the name (money market as cash, bond funds as bonds, international ones as international; anything else as US stocks), marked for checking. Accounts with nothing entered show as "not entered" and are left out of the target. The projection's starting share in stocks comes from this mix too. Nothing is looked up online: no fund names or amounts leave the computer. It's all saved in `desktop-data/holdings.json`.

When the same place shows up under different names, pick one in Top merchants (on Reports) and rename it. Typing another merchant's name merges the two, and it suggests names that look alike.

In the Register you can refile transactions: click one and change its category or its split (personal, shared at your usual split, or shared at its own, like 70/30, given as the share of whoever paid) right in the list, or tick several (shift-click for a range) and change them together. A summary sends the ones at their own split as extra shared expenses, one per split, so the balance comes out right; taking that upload out of the app takes them all out. Each change can be undone, and "edited" on a row shows what the statement had and puts it back. When everything you changed is one merchant, it offers to file that merchant the same way in future statements, which saves the same rule `split-statements` would. "Add transaction" is for cash or anything else no statement will show (its "Who paid" says whose it is); those are saved in `desktop-data/added.json`, count everywhere the others do, and say "added" in the list (click it to change or delete one). "Repeat every month" adds the same one each month through the month you pick, for things like rent; those can be deleted one at a time or all together.

**Sending it to the phone app.** "Export for the phone" makes the same `split_summary.json` that `split-ledger finish` does, with your refilings and renames applied, for both of you at once: a section per person with their own dates, so what your partner paid (their statements, or what you typed in for them) goes too. Each person becomes their own file, or their own upload when sent; untick someone to leave them out. When it's connected to the app, shared expenses from before the app's starting balance stay out, since that balance already covers them; personal spending still goes. Import it on the phone under More > Import statement summary. It starts from the day after the last summary it knows about (the ones `finish` archived, and earlier exports), and warns when the dates overlap one, since importing the same days twice counts them twice. To fix something already in the app, delete that upload there and import the new file.

With a desktop key (`npm run desktop-key`, see [web/README.md](../../web/README.md#desktop-keys)) there's also **Send to the app**, which skips the file: it sends the same summary straight to the app. It then knows exactly what's already there, starts after it, and when the dates overlap an upload, offers to take that one out first (its spending totals go, and its shared expense is voided, so the ledger still shows it crossed out).

The page keeps its own files in `desktop-data/` (git-ignored): your renames and refilings. They change what this page shows and what it exports. The transaction CSVs and the ledger stay as they were; the only thing it writes outside its folder is a vendor rule, when you say yes to one. `desktop-data/exports.json` remembers what you exported.

**In a window of its own.** `uv run split-insights --window` opens the page as an app window, with no tabs or address bar: Edge or Chrome with `--app` (under WSL, the Windows one, so it needs nothing from Linux's GUI libraries). Closing the window stops the server, within half a minute. Without Edge or Chrome it opens a normal browser tab, and closing that tab does the same. If something's already on the port (another window, or `split-insights` in a terminal), it just opens a window on that.

    uv run split-insights --install-shortcut

adds that to the Start menu under WSL (as Split Insights; it starts the server without a console window, like the Start menu's own Linux apps), or to the app menu elsewhere on Linux. It runs in this folder, so run it from the repo root. If the shortcut opens nothing, run `uv run split-insights --window` in a terminal to see why.

To work on the page itself, run `uv run split-insights --no-open` and `npm run dev:desktop` in `web/` together, and open http://localhost:5174.
