# Rental lead automation with n8n (demo)

An end-to-end lead generation demo for a furnished-rental business: tenants looking for a home, and property owners who want their home managed. Every lead is scored, routed and acted on by an [n8n](https://n8n.io) workflow in under a second.

**HavenStay is a made-up brand. All sample data is fictional.**

| Lead form and result | Live sales dashboard |
|---|---|
| ![Result card](docs/images/result.jpg) | ![Dashboard](docs/images/dashboard.jpg) |

## What it does

1. A visitor fills in the form, as a tenant or as a property owner.
2. n8n receives the lead through a webhook.
3. **Clean & score lead** gives it a score from 0 to 100:

   | Rule | Tenant | Owner |
   |---|---|---|
   | Budget ₹30k+ / ₹20k+ | +30 / +15 | |
   | Home size 2BHK+ / smaller | | +30 / +10 |
   | Moving in or free within 15 / 45 days (owner: 30 / 60) | +30 / +15 | +30 / +15 |
   | High-demand area (Koramangala, HSR Layout, Andheri…) | +20 | +20 |
   | Valid Indian mobile number | +10 | +10 |
   | Valid email | +10 | +10 |

4. **Route by tier** sends it down one of four paths:

   | Tier | Rule | What happens |
   |---|---|---|
   | Hot | 70+ | Slack alert to sales, instant reply email, callback within 1 hour |
   | Warm | 40–69 | Nurture email, follow-up in 2 days |
   | Cold | under 40 | Logged only |
   | Waitlist | City not served yet | Added to that city's waitlist, coming-soon email |

5. The lead is saved, and the page shows the score, the reasons and the actions taken. The dashboard updates every 3 seconds.

## Two workflows

| File | Use it for | Needs accounts? |
|---|---|---|
| `workflows/demo-lead-gen.json` | Demos. Actions are simulated, and leads are kept inside n8n. | No |
| `workflows/production-lead-gen.json` | Real use. Logs to Google Sheets, alerts on Slack, emails through Gmail. | Yes |

Both use the same scoring code. To change the rules, messages or cities, edit `scripts/build-workflows.js`, run `node scripts/build-workflows.js`, and import the files again.

## Run the demo (Windows)

You need [Node.js](https://nodejs.org) 18.17 or later. Node 22 LTS is best.

1. Download or clone this repo.
2. Double-click `start-demo.cmd`, or run `.\start-demo.ps1` in PowerShell.
3. The first run installs n8n into the repo folder, which takes 5–10 minutes. After that it starts in about 20 seconds.
4. The demo page and the n8n editor open by themselves. The first time you open the editor, create a local owner account. It stays on your computer.

Press **Ctrl+C** in the script window to stop.

The script imports both workflows, turns on the demo one, and keeps all n8n data in `.n8n-data/` inside this folder. To run on another port, use `.\start-demo.ps1 -Port 5700`, then set the n8n address in the page's **Settings**.

### Running it without the script (any OS)

1. Start n8n (`npx n8n`, n8n Cloud or Docker).
2. Import `workflows/demo-lead-gen.json` and switch it to **Active**.
3. Open `docs/index.html`. If your n8n isn't at `http://localhost:5678`, set its address in **Settings**, or add `?n8n=https://your-n8n.example.com` to the page address.

## Giving the demo

1. Click **Reset demo data** so the dashboard starts empty.
2. Use the **Quick fill** buttons: *Hot tenant*, *Warm tenant*, *Cold tenant*, *Hot owner*, *Other city*. Submit each one and talk through the score and the actions.
3. Switch to the n8n editor, open the demo workflow, and click **Executions** to show the run that just happened, node by node.
4. Show `production-lead-gen.json` to explain how the simulated actions become real Slack, Gmail and Google Sheets steps.

## Hosted page

The page in `docs/` can be hosted with GitHub Pages. The hosted page still talks to the n8n on the computer that opens it, so start n8n there first. Chrome may ask to allow access to devices on your local network; allow it.

## Going live

1. Import `workflows/production-lead-gen.json`.
2. Connect credentials on **Log to CRM sheet** (Google Sheets), **Alert sales on Slack** and the three Gmail nodes.
3. Paste your Google Sheet link into **Log to CRM sheet**. The sheet needs a tab named `Leads`.
4. Activate the workflow, and send your website form or ad leads to `/webhook/havenstay-prod/lead` as JSON with these fields: `lead_type`, `name`, `email`, `phone`, `city`, `locality`, `budget`, `move_in_date`, `bhk`, `available_from` and `source`.
