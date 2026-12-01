# Kiro Deployment Prompts — AutoEDA

Paste these into Kiro one at a time, waiting for each to finish before sending the next.

---

## Prompt 1 — Check setup

```text
This project is a finished static web app (AutoEDA): plain HTML/CSS/JS, with no build step, backend, database or env variables. Do NOT modify any app code; we are only deploying it.

First, list the MCP servers/tools you currently have connected. Tell me clearly whether you have a GitHub MCP, a Vercel MCP and/or a Render MCP. Also check whether git and the gh CLI are installed, and whether gh is logged in (gh auth status). Then stop and wait for my next instruction.
```

---

## Prompt 2 — Test locally

```text
Verify the project works locally: confirm index.html, style.css, app.js and README.md exist, start a static server in the project folder (python -m http.server 5173 or npx serve .), and confirm index.html returns HTTP 200. Then stop the server and report the result in 2 lines.
```

---

## Prompt 3 — Prepare git

```text
Prepare git for this project. If it isn't a git repo yet, run git init and set the branch to main. Add a .gitignore containing: node_modules, .vercel, .env*, .DS_Store, Thumbs.db. Show me the list of files that will be committed and ask for my OK before committing. After I say yes, commit with the message "Initial commit: AutoEDA automated EDA platform".
```

---

## Prompt 4 — Push to GitHub

```text
Push this project to a new GitHub repository named "autoeda-platform" (public). If the GitHub MCP is connected, use it to create the repo. Otherwise, if gh CLI is logged in, use gh repo create. Otherwise, tell me to create an empty repo on github.com and wait for me to paste its URL. Then add the remote origin, push main, and give me the repo URL. Never ask me to paste passwords or tokens into chat; if login is needed, tell me to do it myself.
```

---

## Prompt 5a — Deploy to Vercel

*Use either 5a or 5b, not both.*

```text
Deploy this GitHub repo to Vercel as a static site. If the Vercel MCP is connected, use it: Framework Preset "Other", empty build command, output directory "." (repo root), production deployment. If not, run "npx vercel" in the project folder (I'll log in if prompted), accept the static-site defaults, then run "npx vercel --prod". Give me the live URL when done.
```

---

## Prompt 5b — Deploy to Render instead

```text
Deploy this GitHub repo to Render as a Static Site. If the Render MCP is connected, use it: branch main, empty build command, publish directory ".". If not, give me exact click-by-click steps for the Render dashboard (New → Static Site → connect repo → empty build command → publish directory "." → Create), and wait for me to paste the live URL.
```

---

## Prompt 6 — Verify the live site and report

```text
Verify the deployed site: open the live URL, confirm it returns 200 and the page title contains "AutoEDA", and confirm the CDN scripts (papaparse, jszip, chart.js) load. If you can use a browser, click "Try a sample dataset" and confirm the Overview tab appears with no console errors. Finally, give me a short report: GitHub repo URL, live URL, platform used, and a note that pushing to main auto-redeploys the site.
```

---

**Note:** Neon or Supabase are not needed; this app has no database.
