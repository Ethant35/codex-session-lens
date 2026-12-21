# Session filters and usage by model or day
Author: Ethan

## Find a session
In the HUD, open **Switch session**. Search matches local names, session IDs, models and, when enabled, project folder labels. Every word must match. Open **Filters** to choose the latest observed model or a range of last-active dates. Both dates are included, in the Mac's time zone. Filters change only the list, never the selected session, and they are not saved.

The CLI equivalent is `lens sessions`. It searches IDs and models only, because local names stay in the HUD cache:

    lens sessions --source DIR --search "luna" --start 2026-12-01 --end 2026-12-07
    lens sessions --cache DIR --model unknown

`--cache` alone lists a saved CLI cache without reading sources. `--model unknown` selects sessions whose model is not known.

## Usage by model and day
A **Weekly usage** scan also shows usage by model and by day for the chosen range. **Model in this report** narrows both lists. The CLI prints the same data as JSON:

    lens rollup --source DIR --start 2026-12-01 --end 2026-12-07 [--model NAME]

Model and daily amounts add up to the report total. Each request uses the model named in its own record, or else the model last set in that session, so a session that switches models is split correctly.

Each amount has a status:

- **complete**: no known gaps. A day without usage is zero only in this case.
- **lower_bound** ("At least"): usage was observed, but some may be missing.
- **unknown**: no usage could be confirmed. JSON uses `null`. It is never shown as zero.

One skipped record without a readable date can affect any day, so a scan with gaps marks every amount as a lower bound or unknown. Missing project or parent details do not, because they do not affect token counts.

**Unknown model** and **Day unknown** hold usage that the logs do not identify. For example, a cumulative counter can jump across a model switch or midnight. Only the last request is then assigned, and the rest goes to the unknown group. Because that usage could belong to any model or day, the named amounts become lower bounds.
