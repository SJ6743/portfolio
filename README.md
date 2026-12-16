# Portfolio companion

A private companion app for EasyEquities. It runs from GitHub Pages, installs on an Android phone, and fetches prices every weekday evening by itself.

## What goes where

- **Your GitHub repository** holds the app's code, `market.json` (prices, inflation and benchmarks) and the price-update job. None of your transactions go here.
- **Your phone** holds your data, in Chrome's storage for this site. Download a backup every month from Settings.

## Set up (from your phone, in Chrome)

1. **Extract the zip:** in the **Files** app, tap it, then tap **Extract**.
2. **Create the repository:** on github.com, create a new repository, e.g. `portfolio`. Make it **Public**, because GitHub Pages is free for public repositories. Only code goes into it.
3. **Upload the files:** tap **Add file → Upload files**. Select these files and tap **Commit changes**:
   `index.html, app.js, core.js, store.js, sw.js, manifest.webmanifest, icon-192.png, icon-512.png, market.json, tickers.txt, README.md`
4. **Add the price script.** Tap **Add file → Create new file**. In the name box, type `scripts/update-market.mjs` (typing the `/` creates the folder). Paste in the contents of `scripts/update-market.mjs` from the zip and tap **Commit changes**.
5. **Add the evening schedule.** Tap **Add file → Create new file** again. Name it `.github/workflows/update-market.yml`, paste in the contents of that file from the zip, and tap **Commit changes**.
6. **Turn on the website:** go to **Settings → Pages → Deploy from a branch → main → /(root) → Save**.
7. **Let the job save prices:** go to **Settings → Actions → General → Workflow permissions**, choose **Read and write permissions**, and tap **Save**.
8. **Fetch prices now:** open the **Actions** tab, then **Update prices → Run workflow**. A green tick means prices were fetched. From now on this runs every weekday at 18:30.
9. **Open the app:** go to `https://YOUR-USERNAME.github.io/portfolio/` in Chrome, then use **Settings → Install app**, or **⋮ → Add to home screen**.
10. **Bring in your history:** in the app, go to **Settings → Restore from backup** and choose `Portfolio companion backup 2026-12-16.json`.

> Tip: the two files for steps 4 and 5 were also sent separately in the chat, so you can open each one on your phone, select all and copy. Android's Files app hides folders whose names start with a dot, like `.github`, which is why those files are added this way.

## Every month

- **Inflation:** when the app reminds you, add the new Stats SA CPI number under **Settings → Add a CPI month**.
- **Backup:** download one from **Settings → Download backup** and keep it in Google Drive.

## When you buy a new share or ETF

1. In the app, go to **Settings → Instruments** and type its JSE share code (e.g. `STXNDQ`).
2. In GitHub, open `tickers.txt`, tap the pencil, add the same code on a new line, and commit. Prices arrive with the next evening run, or right away with **Actions → Update prices → Run workflow**.

## If prices stop updating

Open the **Actions** tab. A red cross on **Update prices** shows what failed. The app keeps working with the last saved prices, and you can always type a price on the Holdings page.

## Files

| File | What it is |
|---|---|
| index.html, app.js, core.js | the app |
| store.js, sw.js | storage on the phone, offline use and install |
| manifest.webmanifest, icon-192.png, icon-512.png | home-screen name and icon |
| market.json | prices, inflation and benchmarks (updated by the job) |
| tickers.txt | extra share codes for the job to fetch |
| scripts/update-market.mjs | the price-fetching script |
| .github/workflows/update-market.yml | runs the script every weekday at 18:30 |
