# Focus Lists Home browser QA

Run `node scripts/qa/focus-home/run.mjs` from the repository with Playwright and Chromium already installed. Optionally set `PLAYWRIGHT_MODULE`, `CHROMIUM_PATH` and `SCREENSHOT_DIR` (see the Objectives App fixture for an example).

This runs the real dashboard, Focus Home and production CSS with synthetic data, a mock Obsidian host, and local-only network access. Checks: Home/All routing, folded/landscape/portrait layouts, active-page preservation, Sidebar/Single, touch targets, inline checklist, planning date versus deadline, Undo, Quick Entry during constrained height, and long converted titles and action labels in folded, unfolded, narrow split, and desktop-width panes, plus collapse/reopen and selection retention for the bulk actions panel. It does not authenticate, modify a vault, or simulate real iOS hinge events and the native keyboard.

Home parity is exercised at 386 and 871 px: People and agenda indicator, file tools, objective-scoped Review Files/View Review, attachment link, action management, update history, and confirmed More routes.

Home search checks keyboard focus, no matches, a completed objective outside Today, an action-title match, folded and wide result layout, and Back/Escape restoration.

The Home checklist visibility preference is checked across Home and All, including a restart, completing the last visible action, and restoring completed rows. Objective and file controls are checked above the checklist in folded and split detail.

The delegated-action filter is checked independently of the completed-action filter, including shared Home/All visibility, persisted settings, mixed hidden rows, and unchanged progress and statuses.

View Review opens from Home at 386 and 871 px with a synthetic saved review. Tests cover the briefing, partial coverage, collapsed full analysis, and opening a cited source without real vault or API access.

Objective chat is opened through Home at 1200, 871 and 386 px and from the legacy objective dialog. The fixtures check side-by-side geometry, file navigation, minimizing/restoring an unsent draft, live fold-size transitions, and dialog-to-workspace handoff. Session continuity and the read-only tool boundary are tested separately with a mocked voice session.

Checklist reordering can be tested on its own with ONLY_CHECKLIST_ORDER=1. It opens a Home detail at 386, 871, and 1200 px, chooses a new position, verifies cancel and save, and checks hidden completed and delegated slots.

Follow-ups can be tested independently with `ONLY_FOLLOW_UP=1`. The fixture reschedules an overdue objective via When and checks collapsed objective/action rows, progress previews, inclusive counts, and the date rollover on narrow and wide layouts.

Run `ONLY_URGENT=1` for the urgent card at 386, 871, and 1200 px: preview limits, both date groups, disclosure state, counts, and existing detail navigation.

Objective Files browsing is checked at 386 and 871 px: a tap opens the objective’s actual folder, Alt–Shift–click takes the sidebar route only, and subfolders, Back/Forward/Up, filtering, and opening a non-Markdown attachment work.

Run `ONLY_BULK_DUE=1` for mixed selection from Urgent, Apply, Clear date, Undo, and switching between Bulk When and Bulk Due at 320, 386, and 871 px.

Run `ONLY_BULK_STATUS=1` for mixed selection from Urgent, completing two items, Undo, and switching modes at 320, 386, and 871 px.
