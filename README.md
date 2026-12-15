# FJG Objective Manager

Objective workspaces with nested Actions for Obsidian, with a native dashboard, live update cards, voice/text quick capture, AI drafting, Gmail intake, Chrome clipping, safe agent updates, archive moves, and migration tooling.

## See urgent deadlines on Home

**Urgent** is the first card on Home. It lists open objectives and actions due today or past due, regardless of status or a later **When** date. Collapse it to keep just the counts, or choose **View all** to see every urgent deadline. Tap an item to open its objective in the right pane on wide split layouts, or in the detail view on narrow screens. The card does not change dates, statuses, or the Today and Follow-up lists.

## Schedule a follow-up from Home

After logging an update, set **When** to a future follow-up date. For an action, open **Action details** to set its own **When**. Overdue items with a future When move out of the active list into the collapsed **Follow-up scheduled** group. Expand it to see the deadline, follow-up date and latest update, if there is one. A progress entry on its own does not defer anything.

On the chosen day the item appears in **Today**, still marked past due. If the item remains open after that day it goes back to the active **Past Due** group. Deadlines due today stay visible regardless of When; the **Past Due** total also counts overdue items in the collapsed group. No status or deadline changes are made by this display rule.

## Reorder an objective’s actions

In an objective’s checklist, choose **Reorder actions**, select a new position beside an action, and choose **Save order**. Only visible actions move; actions hidden by your completed and delegated filters keep their slots. Cancel discards the draft order.

## Review an objective's files (0.30.20)

Choose **Chat with this objective** beside **Review Files** or in Home’s objective details to ask questions by voice or text. On wider layouts the conversation opens on the left and your objective, files, or opened note stay on the right. On a narrow layout, **Minimize chat** returns to your files and **Show chat** brings back the same conversation. Minimizing does not mute or end the session. Opening the panel does not connect or use the microphone. Once you start or send, the existing Talk to Vault service uses your saved key and may send requested objective details and supported text excerpts to OpenAI. This chat is read-only and searches only the chosen objective and its own Files folder, including nested action files. Markdown, plain text, and supported DOCX and plain-text EML are readable; PDF, image, spreadsheet, and other unsupported attachments may be listed but aren’t read in chat. Use **Review Files** for the separate PDF review workflow. Close an existing conversation before switching objectives or returning to the full-vault chat.

In an objective's **Files** row, select **Review Files**, check the source coverage and transfer details, then choose **Send to OpenAI**. **View Review** opens the last saved result without scanning attachments or contacting OpenAI. The popup gives ordered next steps and rationale, followed by what the files say about the goal, status, and progress, points of agreement or conflict, decisions, blockers, and open questions. Evidence, inferences and recommendations are labeled separately. Owners or dates are shown only when the files support them; this is decision support, not an update to the objective.

Only the exact objective-owned Files folder and its subfolders are eligible. Linked files, separate objectives, shared or ambiguous folders, hidden files, and generated review state are not part of the review. The objective record, Recent Updates, vault paths, and other objectives are not sent. The first confirmed review sends the supported contents it can fit; later reviews fingerprint the current folder locally and send only eligible new or changed contents, their scoped source labels, and still-supported parts of the previous analysis. Removed or replaced evidence and claims that depend on it are dropped. With no changes, no API request is made. When nothing usable can be sent, the plugin can save coverage locally instead.

Review uses the configured Objective Manager OpenAI API key and [GPT-6.2 Sol](https://developers.openai.com/api/docs/models/gpt-6.2-sol) with medium reasoning. API charges may apply. Requests use the OpenAI Responses endpoint with response storage turned off, no tools, and no automatic retries or model fallback. Authorize only material you are permitted to send. Eligible plain text/Markdown/CSV, supported text-only Word documents, and simple plain-text email are sent as extracted text. For eligible PDFs, the complete file is sent within the request; page images use lower visual detail and may not capture dense charts. Simple email excludes Bcc and transport routing headers. Unreadable, unsupported, oversized, and over-budget files are listed as not reviewed, rather than silently cut. The limit is 240 source files, 96 MiB of input files per local fingerprint scan, 700,000 bytes of extracted text, and up to four PDFs (3 MiB each, 6 MiB combined) per request. Items that hit the transfer budget can be reconsidered in a later review; files beyond the local scan budget may remain outside coverage until the folder is smaller.

Only one plugin-owned JSON review per objective is stored under **Objective File Reviews** in the configured active tasks folder. The saved result follows the stable objective ID across moves. It does not store a raw file cache or modify originals, dates, actions or notes. If JSON/other file types sync in your vault, the review may sync as well; avoid running competing reviews on different devices before sync catches up. Failed, incomplete, or stale reviews do not replace a previous successful save.

## Mobile clipboard privacy (0.30.7)

The desktop system-capture watcher no longer starts on iOS or Android. Mobile does not read the clipboard on load, focus, or a timer. **Paste Clipboard** and an explicit `fjg-unified-capture?clipboard=1` request still work normally and may show the operating system’s expected paste notice.

The macOS Shortcut handoff remains desktop-only and uses Electron clipboard access, with no browser clipboard fallback. Mobile **Show in file** retains the 0.30.6 integration with FJG File Focus Duo.

## Area: organize by task folders (0.26.0)

Open **Area** and choose a folder such as **Admin leadership Tasks** or **Basic Needs Tasks**. The selector discovers folders ending in **Task** or **Tasks** under `02 Programs` and `03 Areas`, including empty folders. New, renamed, and removed folders update automatically through the existing vault refresh. Moving an objective updates its area from its current path; no tags or metadata edits are required.

**Uncategorized** includes objectives in `08 Tasks` and objectives outside a matching task folder. **All areas** includes categorized and uncategorized objectives. Completed objectives remain visible; archived objectives are excluded. Search filters objective names within the selected area. Titles and menus use the existing objective navigation, People, folder-path copying, and status controls. Nested collections use the closest matching folder, and duplicate folder names display parent paths.

## Horizontal Home and Move queue (0.22.0)

The dashboard opens on **Home**, with one horizontal row per status. Scope buttons separate open, completed, archived and all objectives. Search covers every objective in the selected scope, including off-screen cards and action titles. Home, Objectives, Kanban and Move stay in a single horizontal tab row, scrolling sideways in narrow panes. Mobile layouts wrap filters and use 44-pixel touch targets. Use Previous/Next, the row scrollbar, or View all; filters and row positions survive dashboard refreshes. Cards retain the existing Folder, Show in file, Copy, Update and More controls; objective tags remain available as a filter rather than a Home card field. Add action opens the existing action editor for that exact objective.

Click a Home card to open **Start Here**. Shift-click opens the **Folder browser** at the objective's current folder. The workspace reads current status, due date and the first unfinished action from the authoritative record. Create Start Here note explicitly creates one editable supporting note with Outcome, Current status, Next action, Open questions / waiting and Key files; it does not create notes across the vault automatically. Existing notes are opened without overwriting them.

**Move** lists non-archived objectives whose actual task paths remain under the configured active, Inbox or Projects roots. Choose an existing destination under Programs or Areas, then select Move on that row. It reuses the existing relocation operation, preserves identity and owned files, and removes the row after success while keeping the objective indexed. Canceling the picker does nothing; conflicts and errors remain visible. Arbitrary loose notes and already relocated bundles do not belong to this queue.

The crossed-out linked-context and AI-inclusion section of the design is excluded. The existing Talk to dashboard button remains between Capture objective and More actions. No new AI calls or schedules are introduced.

## Objectives and Actions (0.16.0)

Main tasks are now labeled **Objectives**, and subtasks are **Actions**. The Projects dashboard section is removed; existing project tags remain available as metadata. **Capture action** opens the same fields as **Add action**, plus a searchable Objective picker. Choose an exact result before saving; editing the search clears that selection. Existing attachment controls, Copy path, conversion and promotion are unchanged.

This is not a vault migration: the plugin ID, `task_id`, `subtasks` metadata, command IDs, protocol routes, existing folder names, and `Task Manager Briefing.md` filename stay compatible. **Open objective briefing** refreshes the existing briefing with updated terminology. **Move folder** still moves the Objective's owned files and nested Action attachments; Copy path resolves the current destination. External Clipper templates containing an old literal path must be updated after a move. Older documentation below and external integrations may retain the original Task Manager terminology.

The repository also includes a macOS-native [Apple Mail capture integration](integrations/apple-mail-capture/README.md). Its Mail Quick Action saves one open or selected message, complete readable body, metadata, and attachments directly into any chosen existing FJG Vault folder, including Task Manager `Files` folders.

The Task Manager ribbon also provides **Capture task, agenda, or update**. Paste
or type source text once, choose the destination workflow, then review it in the
existing new-task, Agenda Capture, or exact-task update form before anything is
written. Agenda items require the separate Agenda Capture plugin to be enabled.

The system-wide **Capture to FJG Vault** macOS Shortcut opens the same review
screen from any app. Text received from a Quick Action is used first; otherwise
the Shortcut uses the existing clipboard. It places a one-time, URL-encoded
handoff marker on the clipboard and activates Obsidian. Task Manager consumes
that marker, restores the readable source text to the clipboard, and opens the
launcher. This avoids shell scripts and custom-URL stalls while keeping the
launcher available for manual editing or replacement text.
The plugin remains the only component that can create or update a task or agenda
item, and always requires review first.

### System-wide Mac capture

The installed Shortcut is available in the Services menu, Spotlight, and with
**Control-Option-Command-C**.

1. Select text in Mail, a browser, TextEdit, or another Mac app, then press the
   keyboard shortcut. If the app cannot supply selected text, copy the source
   first and press the shortcut.
2. Obsidian opens **Capture to FJG Vault** with the source text prefilled.
3. Choose **Create new task**, **Create agenda item**, or **Update existing
   task**, then select **Continue to Review**.
4. Review the normal destination form. The update path requires one exact task
   from Task Manager's authoritative catalog before **Add Update** is enabled.

Opening or cancelling any of these forms writes nothing. The macOS Shortcut uses
only native **Receive Input**, **Copy to Clipboard**, **URL Encode**, **Text**,
and **Open App** actions; it does not use Apple Mail automation, Automator, a
shell script, or Apple Intelligence.

## Architecture

- `apps/obsidian-plugin` — native Obsidian plugin and dashboard
- `apps/browser-clipper` — Chrome Manifest V3 extension
- `packages/task-core` — task schema, Markdown, IDs, statuses, paths, updates
- `packages/task-protocol` — browser protocol v3 and v2 compatibility
- `tools/taskctl` — vault-relative task CLI for Codex and agents
- `tools/migration` — dry-run-first Taskboard JSON importer

Markdown task files are authoritative. The dashboard and Chrome search catalog are derived.

## Storage layout

Tasks use a task-specific workspace in Inbox until they are explicitly moved
to a Program or Area folder:

```text
08 Tasks/Inbox/
  Tasks/<Task Title>/task.md
  Updates/<Task Title>/updates.md
  Files/<Task Title>/
```

Project membership is independent of storage. Assigning a project adds one
nested tag such as `project/Basic_Needs_Expansion` and keeps the readable
`project` property synchronized for dashboard labels and compatibility.
Changing or clearing the project tag never moves the task, update history, or
related files. Legacy folders under `08 Tasks/Projects/` remain untouched but
are no longer the source of the Projects list. The stable `task_id` remains in
task frontmatter and never appears in filenames.

Every new task immediately receives matching task, update, and Files directories.
Supporting files added through the dashboard, Gmail intake, Web Clipper, or an
external capture stay in that task-specific Files directory. **Copy path** ensures
the directory exists and copies its vault-relative destination. Existing
per-task workspaces under `08 Tasks/Workspaces/` remain readable during a
migration but are no longer used for new tasks.

## Gmail task intake

The `FJG Objective Manager` Google Apps Script saves matching messages into
`AI Team/Mira Emails/`. When a new email subject begins with `[Inbox]`,
`[Do First]`, `[Do Soon]`, `[Delegate]`, `[Waiting]`, or `[On Hold]`, the saved
note includes versioned intake metadata. FJG Objective Manager detects that note,
creates a normal task with the matching status, writes the stable task ID and
final file path into the email note, and moves that original Markdown email
into the task's current `Files/` folder.

Only marked notes are imported. Existing historical email files and new emails
without a supported status prefix remain ordinary notes. The email is moved,
not copied, so no second active copy remains in `AI Team/Mira Emails/`. Gmail message IDs are
used to create deterministic task and request IDs, making the import repeat-safe
across plugin reloads and synchronization. Intake is enabled by default and its
vault-relative folder can be changed in FJG Objective Manager settings. If the task
or attachment move cannot finish, the original email remains in the intake
folder and is retried safely.

Live task notes use the readable task title. The stable `task_id` remains inside the note and is hidden from ordinary dashboard and file-title views. Duplicate titles receive a numeric suffix such as `(2)`.

## Objectives App View

Open **Objectives App View** from the Objective Manager dashboard, or run **Open Objectives App View** in the Obsidian command palette. It opens a separate iOS-inspired tab without changing the existing dashboard or its default.

- **Overview**, **All Open**, **Today**, and a single **Completed** are at the top. **More views** includes due dates, the configured Inbox folder, converted originals, and individual workflow statuses. Overview groups can be collapsed; search temporarily reveals matching groups.
- A narrow leaf shows either the list or full-width details. **Back to objectives** returns to the same filter, search and list position. A wide leaf keeps the list and the selected objective side by side.
- Details show **Overview**, **Actions**, **Files**, and **History**. **Show in Files** displays the objective's existing related files in place. **Copy Path** copies the vault-relative attachments folder without creating it. **Update**, action changes, and **New objective** use the existing Objective Manager workflows, not another data store.
- **Talk to Vault** opens the existing conversation. Opening the view alone does not connect to an AI service or use the microphone.

## Dashboard navigation

The dashboard keeps **Do First** as the opening view and adds two clear sections:

- **Tasks** — switch among Recent Tasks, Do First, Do Soon, Ongoing, Waiting, Delegated, Inbox, On Hold, Due or Overdue, All Open, and Archived without leaving the dashboard.
- **Projects** — scan project tags across every Program and Area folder by open and total task counts, then open one tag to see its tasks together.

Tasks without a project appear in a separate **No project** group. A new
project tag is created from the project picker on a task; it does not create a
folder. Existing task files with a readable `project` property are backfilled
with the matching nested tag during plugin startup without changing their
paths. The Archived task view reads task notes from the configured archive root
and provides **Reopen to Do First**.

Each active task row includes an inline due-date action beside its project, update, and archive controls. It shows the current `YYYY-MM-DD` value or **Add due date**, then opens a native date picker where the date can be saved or cleared. The task note and update history are refreshed immediately after the change.

Use **Rename** in the objective’s More menu (or **Rename Objective** in the command palette with its note open). Standard workspaces rename the matching `Tasks`, `Updates`, and `Files` folders; relocated workspaces rename the whole objective bundle. Readable Objective and Updates notes and descendants containing the full old title are renamed; legacy `task.md` and `updates.md`, structural folders, and names unrelated to the title stay unchanged. Obsidian’s **Automatically update internal links** must be enabled. The plugin remaps objective and action file paths, rejects name collisions before renaming, and attempts to restore the original names and records if an operation fails. External URLs and literal paths outside Obsidian are not updated.

Changing a task's project updates only its project tag and readable project
label. The complete workspace stays exactly where it is, including tasks that
have already been moved into `02 Programs/` or `03 Areas/`. The task note and
update history are restored together if a metadata write fails.

Each task row shows its two newest task updates without redundantly repeating the task title inside the parent task card. The cards refresh after an update is saved and when Obsidian reports a task-file change; **View all** opens the task's complete update log.

Each task also includes a compact **Related files** section backed by its task-specific `Files/` directory. Markdown notes show excerpts, images show thumbnails, and other supporting files show their type, size, and workspace-relative location. **Add file** can create a new working note or import existing files; **Copy path** ensures and copies the portable vault-relative `Files/<Task Title>/` path used by Obsidian Web Clipper; **Open folder** reveals the task workspace in Obsidian.

Use **Move folder** on an active task to relocate its complete task workspace into an existing subfolder of `02 Programs/` or `03 Areas/`. The selected destination receives a readable task collection named after the folder—for example, `Basic Needs Tasks/`—and each relocated task gets its own child folder containing `task.md`, `updates.md`, `Files/`, and any user-created notes or subfolders stored inside that task's bundle. For a standard Inbox task, the ownership boundary is the exact matching `Tasks/<Task Name>/`, `Updates/<Task Name>/`, and `Files/<Task Name>/` folders. The stable ID, status, project tag, metadata, update history, and file references stay together, and references from other tasks are rewritten when they point into the moved task workspace.

## Subtasks

Expand **Subtasks** on a task card or Kanban card and select **Add subtask**.
Each child has a title, status, due date, notes, completion checkbox, file list,
and **Copy path**. Its attachment folder is created immediately under the
parent's existing `Files/Subtasks/<Title>/` directory. Paste the copied path into
Obsidian Clipper to send emails directly to that child. Captured files appear
when the vault refreshes. **Attach file** imports files or creates notes;
**From vault** copies an existing vault file, preserving the original.

Paths are stored relative to the parent Files directory, so parent renames and
**Move folder**, archive, and reopen retain attachment ownership. Copy a fresh
destination after relocating a parent; paths already pasted into an external
Clipper template cannot update themselves. Renaming a subtask changes its display
title while keeping its existing capture destination stable.

Use **More → Convert to action** for one existing objective or **Convert objectives** in
the header for a reviewed batch. Choose one parent and the source tasks, review
the list, then convert. Notes, status, due date, and history carry over; owned
Files move into the child folder. Original records and history remain in place,
with their status preserved and `converted_to` parent/action IDs recorded in Markdown.
The **Converted** view identifies retained originals and links to the current parent,
action status, notes, history and files. They are excluded from normal Completed and
active status views; Recent, Inbox folder and Home All retain access. Ordinary
completed objectives are unchanged. External shared references remain in the original.
Older conversions are recognized read-only through actions' explicit `source_task_id`
backlinks; no title matching, bulk record rewriting or invented conversion dates.
Multiple ID links are shown for review; a missing recorded action blocks reconversion
instead of creating a duplicate. Update each device through BRAT for this display behavior.
 A task that already has
subtasks cannot be converted again. Batches commit one task at a time and stop
on failure, reporting exactly how many succeeded.

**Promote** creates a full task, moves that child's files into its new Files
directory, and preserves notes and history. Completing the last child does not
automatically complete its parent. Existing tasks are never converted on startup.

## Quick capture

Each native **Capture objective** card shows **Save location**, initially the configured Inbox. Choose **Choose folder**, search the same Programs and Areas picker used by Move objective, select a folder, then **Use this folder**. The selected path stays visible before **Create Objective**. **Cancel** leaves the current choice unchanged; **Use Inbox** restores the default for that card. Each card in a multiple-objective capture can have its own destination. The new objective, `updates.md`, and `Files/` are created directly in the selected objective-named workspace; no Inbox copy is created. Folder selection does not change People, project metadata, or agenda inclusion.

Use **FJG Objective Manager: Quick Capture Task**, the circle-plus ribbon icon, or **Capture Task** on the dashboard.

1. Type a rough task description or select **Dictate** and record it.
2. Select **Draft Tasks**, or let drafting run automatically after transcription.
3. Review each distinct action as its own editable task card. Remove any draft you do not want.
4. Select **Create Task** or **Create N Tasks**.

AI drafting can return up to 20 task cards from one capture. It never creates a task automatically, never merges independent actions, and leaves due dates blank unless timing was explicitly stated. The user always reviews the structured fields first. Status remains a property, and `task` remains the only automatic tag.

The Advanced URI command is:

```text
obsidian://advanced-uri?vault=FJG%20Vault&commandid=fjg-task-manager%3Aquick-capture
```

An iOS Shortcut can also URL-encode dictated text and open:

```text
obsidian://fjg-task-manager?text=<URL-encoded dictated text>
```

Configure the OpenAI key, drafting model, transcription model, and automatic drafting behavior in FJG Objective Manager settings.

## Review-first task updates

An integration can open a prefilled update review without writing to the vault:

```text
obsidian://fjg-task-update?text=<URL-encoded update text>
```

The native modal searches the live task catalog and requires the user to select one exact task before **Add Update** is enabled. Opening the link, searching, or selecting a task does not write an update; only the final button appends to the selected stable task ID.

## Checked objectives for Claudian

In **Objectives → Inbox folder**, **Completed**, or **Converted**, check the objectives you want Claudian to see. **Select visible** checks only the current filtered results. The selection count includes checked items outside the current view/filter; expand **Review all checked objectives** to inspect or uncheck them. **Clear selection** clears the whole selection.

The selection panel shows a ready-to-paste prompt. Click **Copy prompt**, paste it into your existing Claudian chat on the same device, and send it. The prompt asks Claudian to retrieve the checked selection, verify the exact copied IDs, list current paths and relationships, and wait for your instructions. If automatic copying fails, select and copy the visible prompt manually. Changing selection updates the prompt; an already copied prompt asks Claudian to stop if the live IDs no longer match. The existing helper works unchanged; no Claudian configuration update is required. Obsidian and Objective Manager must be running with Desktop task search enabled.

This is a read-only selection context, not an automatic bulk Move/Delete feature or authorization. It returns stable IDs, current record paths, source views, related-file references, and converted parent/action relationships. Missing or ambiguous IDs are explicitly unavailable. Parent objectives, actions and external files are never implicitly selected. Paths are not verified deletion ownership; re-query and validate dependencies before any separately requested operation.

Selection is shared across these three views in the current plugin session, survives filtering/tab changes, and clears on plugin reload or app restart. It is not synchronized to other devices. The authenticated GET `/selection` endpoint and exact `/query?q=checked%20objectives` query expose the same live selection without the normal search result limit; no mutation routes were added.

## Ask Claudian about tasks

Task Manager generates `Task Manager Briefing.md` inside the configured active workspace root. The note is rebuilt from the authoritative Task Manager index whenever the dashboard refreshes. It contains every active and archived dashboard task grouped by project tag, plus task details and notes, status, due date, delegation, recent update history, and links back to the task and full update notes.

Click **Open Task Briefing** in the dashboard (or run **FJG Objective Manager: Open Task Briefing**) to regenerate and open the note directly in Obsidian. Then ask Claudian a natural-language question such as “What is the status of my projects this week?” while the briefing note is open. The dashboard's **Refresh** button also regenerates the briefing.

If Task Manager has no indexed data, the briefing states that no tasks or projects are available. If the note cannot be written or opened, Task Manager shows an error notice instead of opening an empty or invented result.

## Build and test

```bash
npm install
npm run check
```

## Install the Obsidian plugin

```bash
npm run install:vault -- --vault "/path/to/your/vault"
```

Enable **FJG Objective Manager** in Obsidian Community Plugins, then use **Open Task Dashboard** or **Quick Capture Task**.

## Load the Chrome extension

1. Open `chrome://extensions`.
2. Enable Developer mode.
3. Choose **Load unpacked**.
4. Select `apps/browser-clipper/dist`.
5. Open the extension Settings.
6. Copy the pairing token from Obsidian's FJG Objective Manager settings and test the connection.

The Chrome task catalog is loopback-only and read-only. All writes continue through `obsidian://fjg-task-clipper`.

## Task CLI

```bash
node tools/taskctl/dist/taskctl.cjs list --vault "/path/to/vault"
node tools/taskctl/dist/taskctl.cjs update --vault "/path/to/vault" --id tsk_... --actor Codex --text "Update text"
node tools/taskctl/dist/taskctl.cjs status --vault "/path/to/vault" --id tsk_... --to completed --actor Codex
node tools/taskctl/dist/taskctl.cjs validate --vault "/path/to/vault"
```

## Migration

To preview and then backfill missing task-specific Files directories for active
canonical Inbox and project tasks:

```bash
npm run backfill:task-files -- --vault "/path/to/vault"
npm run backfill:task-files -- --vault "/path/to/vault" --apply
```

The backfill creates only one missing final directory beneath an existing
in-vault `Files` parent. It never overwrites, moves, or deletes content, and a
second applied run is a no-op.

Always begin with a dry run:

```bash
node tools/migration/dist/migrate.cjs \
  --input /path/to/tasks.json \
  --output /path/to/staging
```

Review `migration-manifest.json`, then repeat with `--apply`. The importer never connects to or modifies the legacy Taskboard.

After applying into an isolated staging directory, reconcile every task, update history, supporting-file area, and project workspace:

```bash
node tools/migration/dist/audit.cjs \
  --input /path/to/tasks.json \
  --staging /path/to/staging
```

The importer uses readable task-title files, adds quiet numeric suffixes for duplicate titles, imports only the approved `task` tag, uses an explicit unknown-date sentinel when the source creation date is missing, and stages both managed and task-referenced project workspaces.

## Release

```bash
npm run check
npm run package:release
```

The prior Taskboard, iOS app, Taskboard clipper, Obsidian-focused clipper, and bridge remain legacy references. FJG Objective Manager is the active Obsidian task workflow.
# Voice conversations

Select **Talk to dashboard** in the dashboard header, then **Start conversation**. Allow microphone access when prompted. You can ask about objectives or request immediate changes, for example “What is due this week?”, “Move the budget review to Waiting”, or “Add an update to the budget review: I sent the draft.” The panel shows the conversation and successful saves. **Mute microphone** pauses your input; **End conversation** stops the call and further queued changes. Closing the panel also ends the call.

Voice uses `gpt-live-1` and the saved OpenAI API key. The **Live voice backend model** setting defaults to `gpt-5.6-terra`. Both models must be available to the key's OpenAI project; voice and backend API usage are billed by OpenAI. No additional local server or catalog write endpoint is opened. The key remains in Obsidian plugin settings and native authenticated HTTP requests, never tool context, transcripts, or data-channel events.

Supported changes are creating an Inbox objective, editing its status/due date/title, and appending progress updates. Ambiguous names need clarification. Existing objectives are edited by ID with a revision check. Voice does not delete, archive, relocate, change project assignments, or manipulate nested actions. A connection error does not undo previously saved changes; check the dashboard before repeating an uncertain request.

The same plugin package supports desktop and mobile. On a phone, synchronize the plugin files through your configured vault/plugin update method and reload the plugin. The voice panel requires WebRTC and microphone permission in Obsidian's mobile webview; it displays an error if unavailable. Backgrounding the app may disconnect voice; restart manually when ready. Never automatically replay a previous spoken change after reconnecting.

Implementation follows official [GPT-Live WebRTC](https://developers.openai.com/api/docs/guides/voice-webrtc) and [Responses delegation](https://developers.openai.com/api/docs/guides/live-delegation) contracts. Session creation uses `/v1/live/sessions`, waits for `session.started`, consumes nested completed function items, sends all results before `response.create`, and closes with `session.close`.

## Live voice capture

Choose **Talk to capture** in the capture window. GPT-Live-1 fills visible fields and applies spoken corrections. Review the form and press its **Save** button to persist the capture; voice has no save operation. **Capture to FJG Vault** uses **Continue to Review** and does not save from its first screen. Existing recording and typing remain available. **Mute** pauses microphone input and **End voice** releases the microphone; closing the capture ends voice too. Audio and current capture fields are sent to OpenAI while connected.

Uses the plugin's saved OpenAI key or the existing FJG Objective Manager key. No keys are copied into releases. Touch controls support mobile layouts; update through BRAT on phones that do not sync plugin files. Physical phone microphone/playback verification remains necessary.

The shared implementation is maintained in obsidian-objective-manager/apps/obsidian-plugin/src/capture-live and copied into each capture plugin's src/capture-live so each plugin works independently. Keep those copies synchronized when fixing the shared protocol or form tools.

## Broader live search

Live search ranks individual keywords and common word forms instead of requiring an exact phrase. Search coverage is shown in the voice panel. Vault search scans the complete eligible folder/vault scope before paging results; hidden/protected files, unsupported content types, unreadable files and oversized notes are reported separately. Dashboard search covers all indexed objectives, including notes, updates and nested actions, with explicit status filters respected. Ranking is keyword-based, not semantic/vector search. Source matches remain ambiguous until the user identifies the intended note or objective.

## Create actions with dashboard voice

In **Talk to dashboard**, say “Add an action under my Work Study objective to review invoices, due September 20.” The assistant finds and reads the parent objective, asks which one you mean when necessary, then creates the action under its exact ID. Requested notes, due date and status are retained; the default action status is Do Soon. A saved-action receipt names both the action and its parent. Objectives relocated under `02 Programs` and `03 Areas` are supported, alongside the configured Inbox, Workspaces and Projects roots. Archiving remains manual. The separate capture forms still require their Save buttons.

### People agenda defaults

New objectives and the first future People assignment on an unconfigured objective default **Show on agendas** on. Turn it off and save to exclude that objective. Explicit choices survive removing and re-adding People. Existing objectives already associated with People keep their saved setting; untouched objectives are not migrated. Saving an unchanged, unassigned legacy objective does not enable agendas. Completed and archived objectives remain excluded.

### Copy a deletion prompt

In Inbox folder, Completed or Converted, manually review and check objectives, then click **Copy delete prompt**. Paste and send the prompt in Claudian on the same Mac with Obsidian open. This explicitly authorizes the exact checked IDs once for 10 minutes. Copying does not delete anything; sending the prompt invokes the plugin's recoverable deletion and reads a per-item receipt, without another plugin confirmation. Claudian may still require its own tool approval. The existing general **Copy prompt** remains available.

Deletion includes exclusively owned folders, contained hidden files and owned actions. Shared files, ambiguous IDs, nested objectives and converted-source dependencies remain blocked; independent items can succeed. A converted action living in an unselected parent is not owned by the selected original. No parent metadata is silently rewritten. Current paths are resolved by ID, never title. Capabilities accept no paths or replacement IDs, cannot be replayed, and disappear on plugin reload. Changing checkboxes does not revoke an already copied prompt; reload the plugin to revoke it. Treat a copied deletion prompt as a temporary secret.

The narrow `fjg-objective-delete` Obsidian protocol consumes an in-memory capability and uses the existing recovery transaction. The catalog remains authenticated and read-only; `deletion receipt <batch-id>` returns each result for up to an hour in the same plugin session. Expired/unavailable receipts never imply success. The generated launcher requires a desktop Node environment and the installed read-only Claudian helper; mobile can display/copy text but cannot execute that desktop helper. No Claudian permissions or configuration are changed.

Upcoming shows eligible open objectives due after the current local date. Due or Overdue includes today and earlier dates. Both exclude missing/invalid dates and retain existing completed/converted exclusions. They filter objective due dates, not child-action due dates. An open dashboard updates at local midnight, checks for clock/timezone changes, and catches up on focus or resume; these views never change saved statuses.

### Type instead of speaking in Talk to Dashboard

Open **Talk to Dashboard**, choose **Type a message**, then send your question or request with Enter or **Send message**. The same AI conversation and configured backend used by voice searches/reads objectives and handles explicit changes with the existing safeguards. Replies play aloud and appear in the transcript, with buttons to open referenced objective notes.

Starting by typing does not request microphone access. Choose **Turn on microphone** if you later want to speak, or type during an existing voice conversation. **End conversation** ends either mode. Typed messages, requested task context and replies use your OpenAI API key and incur API charges. This replaces the temporary local-only search introduced in 0.30.8.

### Readable objective filenames

New objectives use `Title - Objective.md` and `Title - Updates.md` by default. Objective Manager still reads legacy names. Use **Rename objective files across all statuses** to rename existing objectives, including completed and archived objectives, or use the **Rename Do First objective files to readable titles** command for only Do First.

The one-time migration preserves objective IDs, keeps update logs paired, leaves legacy Project records alone, and skips conflicts rather than overwriting files. Back up the vault, update other vault clients to a compatible version, and leave Obsidian open with automatic link updates on while it runs.
