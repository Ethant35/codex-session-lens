# Usage alerts
Author: Ethan

Usage alerts are off by default. Turn them on in **Settings → Usage alerts**. The limits are saved in the local cache on this Mac.

- **Context estimate alert.** Fires when the selected session's last-request context estimate reaches the chosen percent of the model context window.
- **Project weekly token alert.** Fires when a project's observed input + output tokens for the current Monday–Sunday week (Mac time zone) reach the chosen number. Cached input is part of input, so it is not added again.

## What the alerts measure
Session Lens reads token counts from local session logs. It cannot see plan allowance, so alerts are labeled token-based. No alert is shown as a percentage of plan remaining.

## Unknown and incomplete telemetry
Each alert has three states: **Limit passed**, **Below limit** and **Unavailable**.

- An alert fires only from observed, valid token counts. Observed totals are lower bounds: the scanner withholds uncertain usage and never fabricates it.
- A missing context estimate, a paused watcher, sample mode, cache recovery, a failed or pending history scan, or a stale week shows **Unavailable**. It never fires an alert.
- A reading below the limit shows **Below limit** only when coverage is complete. When a scan has errors or a project has accounting gaps, the alert shows **Unavailable** instead, so incomplete data never reports a false all-clear. Usage that cannot be assigned to a project makes the project summary unavailable and never fires a project alert.

## Notifications
macOS shows one notification each time an alert passes its limit. The same alert notifies again only after a new below-limit reading or a changed limit. The HUD shows the current state of each enabled alert.

## How the project check runs
While ingestion runs and the project alert is on, the app rereads this week's history from the configured folders every 10 minutes. It uses the same read-only worker as Weekly usage, including compressed archives. A full scan of about 200 local files took about 9 seconds. Pause, sample mode, folder changes, recovery and Clear telemetry stop the check. No model requests are made.
