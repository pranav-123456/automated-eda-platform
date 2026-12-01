# AutoEDA — Automated Exploratory Data Analysis Platform

Upload a **CSV** or a **ZIP** containing CSV files and get an instant, interactive EDA.
Everything runs in the browser, so there is no backend, no database and no API keys, and the data never leaves the user's device.

## Features

| Requirement | Where |
|---|---|
| Upload CSV / TSV / ZIP (picks the file if the ZIP has several) | Upload screen |
| Overview: rows, columns, data types, missing values, duplicates, per-column stats | **Overview** tab |
| Data-quality issues with suggested fixes (duplicates, empty/constant columns, numbers stored as text, inconsistent labels, whitespace, outliers, skew, bad dates, ID columns, imbalance) and one-click fixes | **Data Quality** tab |
| Missing-value handling: Mean, Median, Mode, Zero, "Unknown", Forward-fill, Custom value, Drop rows, Drop column. The **recommended** option is pre-selected, with a short explanation | **Missing Values** tab |
| Suggested relationships ranked by Pearson r, η² and Cramér's V, plus a correlation heatmap, trends over time and distributions | **Relationships** tab |
| Click a suggestion to generate its chart | **Relationships** tab |
| Interactive exploration: chart builder (bar, line, scatter + trend line, histogram, pie, stacked bar, with aggregations), searchable/sortable data table | **Chart Builder**, **Data Table** |
| Download the cleaned dataset, undo all changes, change log | Top bar |

Libraries are loaded from a CDN: PapaParse, JSZip and Chart.js.

## Run locally

It's a static site. Serve the folder with either of:

```bash
npx serve .
# or
python -m http.server 5173
```

Then open http://localhost:5173 (or the URL `serve` prints). Use **Try a sample dataset** or upload `sample-data/employees.csv`.

## Deploy

### Vercel
1. Push this folder to a GitHub repo.
2. On vercel.com, choose **Add New → Project** and import the repo.
3. Set Framework Preset to **Other**. Leave Build Command empty, and set Output Directory to `.` (or leave it at the default).
   If the repo contains other folders, set **Root Directory** to `automated-eda-platform`.
4. Click **Deploy**.

Or from the CLI: `npx vercel --prod` inside this folder.

### Render
1. In the Render dashboard, choose **New → Static Site** and connect the repo.
2. Leave Build Command empty and set Publish Directory to `.`, or to `automated-eda-platform` if it's a subfolder.
3. Click **Create Static Site**.

Neon or Supabase are **not required**, because the app has no server-side state.
