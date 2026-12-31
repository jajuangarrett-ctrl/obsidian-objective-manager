## 0.30.81 — Complete editable native objective workspace

- Folder homepage objective links now have an explicit canonical ID-and-path bridge opening an editable native Objective Manager dialog. Status, When and Due, People, Update, Add action, More, files and recent history are available without opening a Markdown tab. Existing action editor is reused through an exact parent-and-action bridge and refresh callback.
- Native status/date/rename/other manager mutations refresh the objective modal through existing editor commands; all homepage routes check canonical identity.

## 0.30.80

- Optional action estimated minutes in the canonical Action details form, Capture & Relate bridge and Weekly Planner cards/lane totals. Existing records do not need migration.

## 0.30.79

- Add exact source-linked action creation and editing for Capture & Relate; preserve source anchors, action identity, People assignments and agenda synchronization.
- Add Weekly Planner with open objectives and actions, unplanned and carry-forward lanes, seven day lanes, date picker, drag-to-plan and Clear When. Deadlines remain independent.

## 0.30.78

- Assign People directly to individual actions using the same roster and multi-select as objectives. Action assignments are independent of the parent, preserve Delegated to and sync to Agenda Center while open. Assignment chips are available in action lists and details.
- Preserve People through action edits and promotion; export backward-compatible action rows with stable parent and action IDs.

## 0.30.77

- Shift–Option–click a folder inside the Show in Files popup to copy its full system path. The shortcut on the Show in Files button itself still reveals the objective folder in File Focus.

## 0.30.76

- In Talk to Vault, Shift-click a result or citation, or tap its Folder button, to open the same Folder Navigator at that item’s exact parent. Normal clicks still open the objective or referenced file. The updated FJG Note Navigator Toolbar is required.

## 0.30.75

- **Show in Files** opens the folder popup from standalone objective cards and compact views, just as it does from the dashboard. Shift–Option still reveals the folder in File Focus. The inline Files section in Objectives App remains available from its Files tab.

## 0.30.74

- In **Show in file**, use **Up** from Files to reach the objective’s parent folder. See files directly in that folder and inside its subfolders, with paths to distinguish duplicate names. The browser stops at the objective boundary; Shift+Option reveal behavior is unchanged.

## 0.30.73

- Show the When date immediately after Due in objective card headers, using matching controls. Set, change, or clear When without changing Due.

## 0.30.72 — Draft objective updates from new files

- The Update button still accepts manual entries. Draft from new files now lets you choose objective files, send only those items to OpenAI using the existing key, and edit the result before adding it to Recent Updates.
- Reviewed content isn’t sent again unless it changes. Drafts survive closing the panel. Unchecked or unsupported files stay out of the request.

## 0.30.71 — Blue When dates on Home

- Show When dates in blue in Home’s Urgent card, lists, and objective detail. Due dates keep their existing colors.

## 0.30.70 — Clear bulk dates on Home

- Use **Clear date** in Bulk When or Bulk Due to remove only that date from selected objectives and actions. Undo restores the previous dates when the selections still match.

## 0.30.69 — Bulk Status on Home

- Select objectives and actions, then use **Bulk Status** to set one status for the batch. The change keeps When and Due dates, files, and unselected actions as they are. Undo restores prior statuses without overwriting later status edits. The bulk menu does not archive or delete items.

## 0.30.68 — Bulk Due on Home

- Select multiple open objectives and actions from Home, including Urgent, and apply one deadline with **Bulk Due**. When dates and completion status stay unchanged. Undo restores the prior deadlines without overwriting later edits. **Bulk When** is still a separate control.

## 0.30.67 — Browse objective files from the dashboard

- Click **Show in file** to browse the objective’s Files folder in Obsidian, including PDFs, images, and subfolders. The window has Back, Forward, Up, and a current-folder filter. Browsing does not create folders.
- Option–Shift–click (Alt–Shift on Windows/Linux) keeps the existing FJG File Focus sidebar reveal.

## 0.30.66 — Urgent deadlines on Home

- Home starts with a collapsible Urgent card for open objectives and actions due today or past due. A later When date does not hide a deadline. The preview shows both groups when applicable, and View all shows the rest.
- Urgent rows open the objective in the existing split or compact detail view. Today and Follow-up are unchanged.
- Use the FJG Objective Manager name in Obsidian and on GitHub. The stable plugin ID remains unchanged.

## 0.30.65 — Keep the mobile message box visible

On iPhone, Talk to Vault reserves space above the keyboard for the input and Send button. If the pane is short, its controls and conversation scroll separately, including in the left-side split view. Hiding typing keeps your unsent draft.

## 0.30.64 — Compact Talk to Vault controls

In Talk to Vault, use **Hide controls** to free chat space without ending the session or hiding the composer. **Show controls** brings back microphone, speech and session actions. **Copy answer** copies the displayed answer with numbered source names and quotes, without opening the sources.

## 0.30.63

- **Find files** now defaults to GPT-6.3 Astra with High reasoning and a larger response budget, matching **Answer with sources**. Migrates the previous stock Terra lookup configuration without overwriting other custom models. Lookup and answer controls stay independent, and capture and speech models are unchanged.

## 0.30.62

- **Answer with sources** uses GPT-6.3 Astra at High reasoning by default, with a larger response budget. Change the answer model or reasoning in plugin settings. Find files keeps its existing backend and model-default reasoning unless changed separately. GPT-Live-1 still handles speech.

## 0.30.61

- On a wide workspace, dock global Talk to Vault on the left beside the existing dashboard before starting a conversation. Clicking an objective source opens it in the workspace to the right.
- Clicking a file source in an Objective or Action dialog brings the real file forward and keeps the same chat, draft, and scope. Narrow mode retains separate chat and result views.

## 0.30.60

- Add **Answer with sources** beside the default **Find files** mode in Talk to Vault, including scoped objective and action chat. Answers are read-only and show clickable evidence; a source opens only when selected. End the current conversation before switching modes.

## 0.30.59

- Review and save an action from a linked capture without moving or copying the original Markdown bullet.

## 0.30.58

- Added a collapsed **Related captures** section on objective details, including Home. It uses the opt-in index from Capture & Relate 0.0.5 or newer and opens the original bullet or source note. It does not write to the objective, Updates, or Actions.

## 0.30.57

- Add **Bulk When** to Home. Select objectives and actions across Home lists or search, pick one planning date, and apply it in one pass. Deadlines stay unchanged. Undo restores the prior When dates without overwriting later edits.

## 0.30.56

- Keep overdue objectives and actions with a future **When** in a collapsed **Follow-up scheduled** section on Home. See the original deadline and latest logged update, when available.
- Resurface them in **Today** on the chosen date without clearing or moving the deadline. Deadlines due today stay visible, and the Past Due total includes scheduled follow-ups.

## 0.30.55

- Add the shared Speak replies toggle without changing the microphone or the split objective conversation.

## 0.30.54

- Remove theme-colored fills from Home action buttons. The circle toggles completion; the action title opens details. Long action titles and due/status lines wrap without clipping.

## 0.30.53

- Open the interactive objective card from Talk to Vault by click or voice, with the chat preserved. Provide exact-file objective navigation to File Focus and File Focus Duo.

## 0.30.52

- Open a compact **Action details** workspace from the checklist or a dated action in **Home**, and from **All** and the objective workspace.
- Edit action notes, status, When, deadline, and delegation independently of the parent. Save dated action updates, attach or open files, reveal the action folder, or promote the action. Planned and Waiting actions surface in the relevant Home lists.
- **Chat with this action**, **Review Files**, and **View Review** keep each action’s data and saved review separate from its parent and siblings. The existing OpenAI disclosures and confirmation still apply.

## 0.30.51

- Keep saved View Review citations and unchanged-file tracking intact when an objective rename also renames a source file or folder. No model call is made during a rename.

## 0.30.50

- Rename objective folders, readable Objective and Updates notes, and nested names that contain the old title in one operation. Keep attachments with independent names, remap action and related-file paths, and use Obsidian’s link-aware renames. Check for collisions and restore names and metadata on failure.

## 0.30.49

- Add **Reorder actions** to objective checklists. Choose an action’s position and save from Home, All or the App View. Hidden actions keep their places. Dates, statuses, notes, and files are unchanged.

## 0.30.48

- Open Chat with this objective beside your files on wide layouts. Minimize to browse and restore the same active conversation and draft. The chat remains read-only and scoped to the chosen objective.

## 0.30.47

- Talk to Vault can set, replace, or explicitly clear the deadline on an existing checklist action without changing the parent objective’s deadline. Chat with this objective stays read-only.

## 0.30.46

- Give View Review a compact briefing with current status, blockers, three suggested next steps, and updates from changed files. Keep full analysis and source links in Show details, with skipped-file coverage visible up front. Existing saved reviews work without rerunning.

## 0.30.45

- Add a saved Hide delegated actions filter across Objective Manager checklists. Use it independently of Hide completed actions; neither filter changes action status or progress totals.

## 0.30.44

- Add a saved Hide completed actions control in Objective Manager checklists. Show them again from any checklist without changing status, files, or progress counts.
- Show completed-action totals and a progress bar in Home checklists, plus a completed-objective total in Home’s Logbook.
- Move Home objective commands and file shortcuts above the checklist in inline, split, and search details.

## 0.30.43

- Show open actions independently in Home’s Today, Upcoming, and Past Due lists using their own deadlines. Open the parent objective, edit the action, or complete it from the dated row without changing the objective’s deadline.

## 0.30.42

- Add a Search objectives button to Home. Find objectives across Home lists by title, action, person, or tag, then open the objective and its existing tools without leaving Home. Go back to the results or close search to return to your lists.

## 0.30.41

- Bring the objective tools to Home in both the folded row and the split detail: People and the agenda indicator, File Focus reveal, copy path, Update, related files, objective chat, Review Files, and View Review.
- Share the objective More menu with All. Keep action management and update history collapsible, and keep the quick checklist first. Finder remains available on desktop.

## 0.30.40

- Edit individual actions from the Home checklist and see their due dates there. Action dates do not change the parent objective deadline.
- Save a replacement action due date or objective deadline directly, without first clearing the old date.

## 0.30.39

- Add **Waiting** to the Home focus lists. It shows objectives with the Waiting status, whether scheduled or not, without changing Today, Past Due, or Someday.

## 0.30.38

- Create a folder immediately for each new action, including actions entered with a new objective. Older actions without a folder show an empty Files list and receive a unique folder on the first explicit attachment or Copy path operation. Existing folders are not reassigned.

## 0.30.37

- Give Review Files more room for reasoning and a complete response. Explain whether OpenAI ran out of tokens, declined the request, or produced an unusable review, while preserving saved reviews. No background retries and no change to which files are sent.

## 0.30.36

- Collapse the bulk actions panel by default in Inbox folder, Completed, and Converted. The checked count and row checkboxes remain visible; show or hide the controls without changing the selection.

## 0.30.35

- Keep long objective titles and linked action names readable. In narrow panes, put the action buttons below the title and conversion details.

## 0.30.34

- Keep the search input focused and mounted while updating results in All, Overview, Area, and Move. Turn off keyboard auto-capitalization in Objective Manager search, chat, capture, and common editing fields.

## 0.30.33

- Add Chat with this objective beside Review Files and in Home details. The existing Talk to Vault panel supports typed or spoken questions with read-only access to that objective and supported text in its own Files folder. It cannot search the rest of the vault or edit objectives.

## 0.30.32

- The Delete objective dialog lists ordinary incoming links as warnings. Review them and confirm Move to Trash without typing the objective’s title. Shared ownership, nested or dependent objectives, and copied batch safeguards are unchanged.

## 0.30.31

- Make the chosen folder obvious in the Move objective dialog with a strong highlight, a Selected badge, and the exact destination above the confirmation buttons. Selecting a row no longer jumps back to search.

## 0.30.30

- Make Home’s objective circles and checklist checkmarks respond immediately while the vault saves. Keep the checkmark through redraws, revert and show the error if saving fails, and move completed objectives only after confirmation.

## 0.30.29

- Hide the section toolbar by default in Home. Use the panel icon beside Quick Entry to show or hide it without leaving the current objective or list. Other views keep their section tabs visible.

## 0.30.28

- Put the Home checklist directly beneath the objective header and before notes in the reading pane, and above the preview in inline details.
- Move Quick Entry to a single unobtrusive toolbar icon. Remove the bottom button and its reserved row space without changing tap or drag behavior.

## 0.30.27

- In landscape Book Split, selecting an objective on the left opens notes, checklist and controls on the right. Back restores the second list and its scroll.
- Sidebar layout opens the objective in its large main pane. Full Width expands the objective across the available Obsidian view. Folded list rows stay compact; an open landscape detail remains readable when folded.

## 0.30.26

- Move the Home status picker into the expanded actions beside When and Deadline, leaving collapsed rows with just the title and any dates.

## 0.30.25

- Tap the status below an objective’s title in Home to open the same native status picker as All. Status changes use the existing objective history and can be undone in Home; the title still opens inline details.

## 0.30.24

- Fix crowded and overlapping Focus Lists text under mobile themes that give buttons a fixed height; long objective titles and their metadata now have room to wrap.
- Put open objectives with deadlines before today in a labeled Past Due section at the top of Today and a dedicated Lists → Past Due view. Completed items, deadlines due today, and old planning dates alone are not past due.

## 0.30.23

- Home now opens Focus Lists, with folded single-pane, unfolded Book Split and optional Sidebar or Single List layouts. Unfolded portrait gives the active list the whole pane.
- The former Home dashboard and its existing filters and status rows are now under **All**.
- Adds Things-inspired Today, Upcoming, Inbox, Anytime, Someday, Logbook, and area lists; inline details, checklists, Quick Entry, and planning-day scheduling with Undo. Planning does not change deadlines.

## 0.30.20

- Add **Review Files** and **View Review** to objective Files rows on desktop and mobile. Get cited analysis, conflicting evidence, prioritized next steps, blockers, and decisions using GPT-6.2 Sol.
- Confirm each transfer of scoped Files content; later reviews send only eligible changes plus surviving prior analysis. View saved reviews offline. No objective metadata or unrelated files are sent.
- Show unsupported or skipped sources and keep the previous saved review on failure. Do not change original files or objective fields.

## 0.30.19

- Add the optional Objectives App View, modeled on the native FJG Objectives app, without replacing Home or Overview.
- Browse collapsible workflow groups and focused views, search the shared index, and open full-width details on folded screens or a list-and-detail split in wider leaves.
- Put Show in Files, Copy Path, Update, Actions and History on the same objective. Reuse existing objective writes and the shared Talk to Vault conversation.

## 0.30.18

- Start Talk to Vault in the left workspace lane on wide mobile layouts when a native note or the Objectives dashboard is already visible. No search, note selection or paid session is needed to open the lane.
- Measure the visible workspace when a native drawer opens, moves or takes up space. Keep compact chat available when room is limited and restore the same chat and draft when the workspace widens. Existing notes and native menus stay in place.

## 0.30.17

- Repair typed Live requests whose Responses events omit a delegation ID, keep Send busy across overlapping responses and tool continuations, and preserve drafts when local delivery fails.
- Prime silent audio within the Send gesture before saved-key lookup, without requesting microphone access. Cancellation/incomplete responses no longer unnecessarily end the Live conversation.
- Keep the same conversation, audio element and draft when opening an objective. Wide mobile workspaces reserve a scoped chat lane beside the existing native note, and desktop uses native panes; compact windows provide explicit Chat/Note switching with visible microphone controls.
- Only Talk-owned panes and controls change. Native note overflow menus, global touch handling, existing writer permissions and other views are unchanged.

## 0.30.16

- Give Talk to Vault a full-width layout and keyboard-aware composer on compact Obsidian mobile.
- Open an explicitly requested objective in Obsidian, and switch mobile chat to a small Chat/Mute/End bar only after the note opens. Return to the same conversation without reconnecting or losing the transcript.
- Keep existing desktop reference behavior and microphone permission rules.

## 0.30.15

- Refuse to move objectives with conflicting copies. If a conflict appears during a move, restore the original location and update history rather than leaving the folder moved after reporting an error.
- Repair explicit vault-path wikilinks in managed moves within the supported roots, even when Obsidian's backlink cache misses them. Leave ambiguous links alone.

## 0.30.14

- Open Overview objective details across the full Obsidian pane on mobile, folded or unfolded. Back to Overview restores your search, collapsed sections and list position.
- Show in Files, Copy path and Update are at the top, with Actions and Add action immediately available. Keep the desktop layout and existing workspace views.

## 0.30.13

- Show one Completed choice in objective status menus and filters. Keep legacy archive history and existing Overview toggles.

## 0.30.12

- Tap or click a status heading in Overview to expand or collapse its objectives. Counts stay visible, and collapsed headings remain drop targets.
- Overview keeps collapse choices while browsing the dashboard. Searching shows matching objectives regardless of those choices; clearing the search restores them.

## 0.30.11

- Build collapsed action and file panels only when expanded; coalesce search rendering while typing.
- Ignore unrelated file edits when scheduling index refreshes while preserving objective, attachment, roster, and folder-move updates.
- Defer hidden dashboard rendering until the view is visible. Preserve serialized refresh and cancellation behavior.

## 0.30.10

- Fix Talk to Dashboard action creation and supported objective changes for relocated objectives under `02 Programs` and `03 Areas`, including bundle and split Tasks/Updates layouts.
- Match the dashboard index's relocation rules and validate each relocated objective's own update log without allowing arbitrary folder writes. Preserve exact parent IDs, current revisions, duplicate-action checks, archive protection and session cancellation.
- Add regression coverage for relocated and configured roots, supported changes, unsafe paths and mismatched update logs. No live vault actions are created during validation.

## 0.30.9

- Replace the local-only search with **Type a message** in Talk to Dashboard. Typed turns use the same live AI conversation, configured backend, tools, objective context, change safeguards and spoken replies as voice.
- Start by typing without microphone access using a generated silent audio track. Turn on the microphone explicitly later without restarting the conversation, or type into an already active voice conversation.
- Keep submissions blocked through tool execution and backend continuation, preserve unsent text on failure, release silent/audio resources on close, and show referenced-objective buttons.
- Add API/context disclosure and regression coverage for exact typed events, shared sessions, silent startup, explicit microphone opt-in/denial, pending tool work and close races. No paid/private live API call was used for validation.

## 0.30.8

- Add a Text search button to Talk to Dashboard with a local keyword input, Enter-to-search, and clickable objective results. No microphone, OpenAI connection, or API key is needed for typed searches.
- Reuse voice search ranking across all indexed objectives, including archived objectives, notes, updates and nested actions. Show coverage limitations and page through all matches.
- Add mobile-friendly controls, visible keyboard focus, busy/empty/error states, safe close handling and regression tests. Preserve the existing voice conversation controls.

## 0.30.7

- Fix repeated iOS "Obsidian pasted from …" banners by registering the system-capture clipboard watcher only in desktop Obsidian. The consumer also rejects mobile callbacks and never falls back to the browser clipboard.
- Preserve the macOS Shortcut handoff, explicit Paste Clipboard button, and explicit `fjg-unified-capture?clipboard=1` requests.
- Include the already installed 0.30.6 mobile Show in File Focus Duo compatibility change so updating does not revert that feature.
- Add regression coverage for mobile idle/focus safety, stale callbacks, unavailable Electron clipboard, desktop marker handling and intentional mobile paste.

## 0.30.4

## 0.30.5

- Add Upcoming for open objectives due after today; Due or Overdue includes today using the local calendar date. Invalid dates are excluded. Views refresh at local midnight and after resume without changing statuses.

- Add Copy delete prompt: explicit, session-local, 10-minute, single-use authorization for exact checked IDs. Claudian invokes the plugin transaction without another plugin confirmation.
- Return read-only per-item receipts with deleted/blocked outcomes and recovery locations; keep the catalog read-only.
- Preserve recovery copies, vault Trash, hidden-file inventory and ownership checks. Converted sources depending on unselected parent actions stay blocked.


- Show a selectable, ready-to-paste Claudian prompt and Copy prompt button directly in the checked-objectives panel. Copy is disabled until an objective is checked; clipboard failures offer manual selection.
- Bind the copied prompt to exact selected IDs, including hidden selections, and require fresh helper lookup and ID matching before Claudian summarizes the selection and waits for instructions. No automatic move/delete or Claudian configuration changes.

## 0.30.3

- Check objectives in Inbox folder, Completed and Converted, select visible items, review hidden selections and clear selection. Selection uses IDs and lasts only for the current plugin session.
- Expose checked IDs, current paths and converted parent/action references through authenticated read-only `/selection` and the existing Claudian `/task-manager checked objectives` query. Checking never moves or deletes files and requires no Claudian configuration update.

## 0.30.2

- Allow objective deletion when another objective or cached note link references a missing attachment. Check dependencies against the complete owned file and folder inventory, including hidden entries.
- Keep real shared files and folders protected, and revalidate contents and dependencies at confirmation and immediately before recoverable Trash. Other objectives and their references are not edited.

## 0.30.1

- Coalesce overlapping index refresh requests into a single scan with a fresh catch-up pass when changes arrive. Mutation callers still wait for a current committed index; failed scans can be retried.
- Update managed-folder references from current text instead of cached character offsets, preserving surrounding content and custom metadata. Detect concurrent edits and retain rollback safeguards.
- Keep Delete ownership checks, fresh dependency validation, verified recovery copies, recoverable Trash and rollback behavior unchanged.

## 0.30.0

- Identify retained converted originals using explicit parent/action IDs and historical action source-ID backlinks, never title matching. Show a Converted view with parent links and action status, notes, history and files.
- Exclude converted originals from normal Completed and active status views while retaining access in Converted, Recent, Inbox folder and Home All. Ordinary Completed controls remain unchanged.
- New conversions preserve original status/history instead of manufacturing completion. Persist Sync-safe conversion provenance, prevent repeat/concurrent duplication, and block missing-link reconversion pending review.

## 0.29.0

- Add separate Delete objective preview and explicit confirmation, using recoverable vault Trash only. Preserve complete contents and a recovery manifest; block ambiguous/shared/nested ownership and detect stale previews.
- Keep More, Move folder and Delete available on Completed cards, including Inbox folder, with native tap/keyboard controls. Complete and Reopen keep files in place.

## 0.28.5

- Replace No objective tag with Inbox folder, using the objective workspace path under `08 Tasks/Inbox/` independently of tags and status.
- Refresh folder membership after creation or relocation while preserving other views and the current Completed behavior.
- Make the weekly-query Sunday fixture timezone-independent; validate UTC and Pacific time.

# 0.28.4

- Complete and reopen objectives in place, preserving folders, attachments, custom metadata, and previous status. Serialize competing status writes and roll back interrupted history writes.
- Preserve the refresh fix that waits for superseding scans before returning created objectives.
- Filter Completed by saved status: exclude saved Archived records while retaining saved Completed records with archive history. The archive-origin marker is derived on each scan and is not written to notes.

# 0.28.3

- Fix objective creation rolling back with No task matched ID when a background refresh supersedes the creation scan. Refresh callers now wait for the newest scan to commit, retaining stale-scan and duplicate-copy protections.

# 0.28.0

- Default Show on agendas on for new objectives and first future People assignments on unconfigured objectives.
- Preserve explicit off choices through People edits, removal, and reassignment; retain existing associated objectives’ saved choices. No existing objectives are migrated.

## 0.27.0 — Overview details panel

Overview titles now open the existing objective workspace inside the same page. The right panel includes Start Here, Actions, Folder browser and existing People/update/action controls. Click another objective to switch, click the selected title again or Close to dismiss. Search and board scroll remain in place, and closing restores board width. Narrow panes stack details above the board. Other tabs retain their existing behavior.

## 0.26.0 — Folder-based Area tab

- Adds Area with a live folder selector, counts, name search, compact status groups, and existing objective controls.
- Discovers named Task/Tasks folders under Programs and Areas, including empty folders; vault events refresh choices after folder creation, renaming, removal, and objective moves.
- Membership follows the closest matching folder path. Duplicate names show their parent paths; tags and objective records are unchanged.
- Objectives under 08 Tasks and objectives outside matching collections appear as Uncategorized. Completed objectives remain visible; archived objectives are excluded.

## 0.25.1 — Overview navigation and folder paths

- Overview titles now reveal the exact objective in the Objectives tab, clearing stale filters and focusing its row, including completed objectives.
- Overview options now include Copy vault folder path using the same attachment-folder action as Objectives.

## 0.25.0 — Compact Overview

Adds a separate Overview tab with compact objective titles grouped by status in a wrapping grid. Search names, see matching counts, open objectives, assign People or change status from each row’s menu, and drag between groups. Archived objectives are excluded; existing archive access, People agenda opt-in and objective data are preserved.

## 0.24.0 — Choose a folder during objective capture

Native new-objective capture now shows an optional Save location on each draft card, using the existing searchable Programs and Areas picker with capture-specific wording. Cancel retains the current choice and Use Inbox restores the configured default. Creation writes the objective, update log and Files folder directly in the chosen destination, preserves People/project/source fields and agenda opt-in behavior, and avoids duplicate Inbox copies. Repeated titles receive separate workspaces, unavailable destinations are rejected, and failed batch writes remove created records and update logs.

## 0.23.4 — Recover existing objective conversions

When a standalone objective remains after it has already become an action, the conversion preview names its current parent. Choosing another parent moves the existing action and its attachment folder, preserving the action ID, notes, status, due date and history, then archives the remaining standalone objective. Choosing its current parent archives the standalone copy without duplicating the action. Ambiguous action copies and archived parents receive specific recovery guidance; failed moves roll back both parents, files and references.

Validation: focused conversion, collision preservation, same-parent cleanup, ambiguity and archive-failure rollback scenarios, production checks, and live Obsidian verification.

## 0.23.3 — Kanban People controls

Every Kanban card now has a compact People button, including unassigned objectives. It opens the existing multi-person picker and retains the separate Show on agendas choice. Assigned names remain visible with a full accessible label. The board no longer shows an Archived column; archived records and archive controls elsewhere remain available.

## 0.23.1 — Collapsible People groups

Each employee and No People now has a collapsed-by-default disclosure with an open-objective count. Expand only the people needed; expansion survives dashboard refreshes and tab switches while the dashboard remains open. Objective rows render only when their group is expanded.

## 0.23.0 — People and selected agenda objectives

Associate employees with an objective using People, browse open objectives grouped by person, and filter Home or Objectives by People. Choose Show on agendas to include an objective for each associated person. Existing project metadata and tags are preserved without being reclassified as people.

The plugin maintains a portable `_objectives.json` snapshot beside the existing agenda Markdown. Agenda Center merges it during folder refresh, retains normal agenda topics and browser notes, and removes completed, archived, or deselected objectives. Objective links open their canonical note in Obsidian. See `integrations/agenda-dashboard/README.md` for runtime deployment and refresh behavior.

Validation: 179 automated tests plus 8 mail-capture tests; typecheck, production build and release packaging; live Obsidian People controls and grouping; live Agenda Center import of a selected objective alongside an existing topic, followed by restoration of the real agenda folder.

## 0.21.5 — Objective and action file lists

Show each objective's own related files in a compact dashboard disclosure while keeping every action's attachment list beneath that action. Exclude all action attachment subtrees from the objective list to prevent duplicates, and preserve intentional objective links outside those subtrees.

Validation: focused ownership scenarios for objective files, explicit external links, and distinct multi-action attachments; full typecheck, automated tests, production build, live plugin reload, and dashboard inspection.

## 0.21.4 — Readable objective briefing

Regenerate the Objective Manager briefing around linked objective headings instead of project groups. Put actions directly beneath their objective, keep status, due date, project tag, ID, and updated date compact, and show only populated notes, sections, sources, related files, and recent updates. Exclude archived objectives from the briefing without changing their stored records.

Validation: focused briefing scenarios, full typecheck and automated test suite, production build, live plugin reload, exact live briefing regeneration, source-count comparison, and Obsidian outline inspection.

## 0.21.3 — Empty archive folder cleanup

After an objective archives successfully, remove its empty source folders and empty descendants. Preserve shared parent folders, remaining files (including hidden files), and failed-move rollback. Cleanup errors leave the archive successful. Applies to future archives; existing leftovers are unchanged.

Validation: focused archive cleanup scenarios, typecheck, automated tests, and production build.

## 0.21.2 — Audio readiness

Readiness now waits for a live, unmuted microphone, connected WebRTC transport and outgoing audio packet flow. Mobile sessions then allow a conservative 3.5-second warm-up before showing Ready. This mitigates the reported missing opening phrase; packet flow does not prove server recognition, and physical phone confirmation remains pending. End during warm-up closes the started session and cancels readiness.

Validation: automated lifecycle tests cover absent audio flow, mobile warm-up and cancellation; required builds and tests pass.

## 0.21.1 — Voice readiness

Voice panels now distinguish microphone off, connecting, and ready to speak. The Start button displays Connecting while waiting, and the prominent status turns green only after session.started. Playback restrictions cannot prematurely mark the session ready. Startup network latency is unchanged.

Validation: builds and automated checks passed; idle, connecting, ready, and error controls were checked in running Obsidian using simulated UI state transitions. Physical phone audio was not retested.

# 0.21.0

- Dashboard voice can create actions under an exact active parent objective, preserving requested notes, status and due date. Duplicate titles under the same parent, stale revisions and archived parents are rejected. Archiving remains manual.

# 0.18.0

- Add Move up and Move down controls for actions within an objective, with saved ordering and mobile touch targets. Action notes, status, due dates, IDs and attachment folders stay intact.

# Changelog

## Unreleased

## 0.17.0 — 2026-09-11

- Add Talk to dashboard with GPT-Live-1, a live transcript, microphone mute, and explicit end controls. Use the existing OpenAI key and a separately configurable Responses backend (default GPT-5.6 Terra).
- Apply clear spoken requests immediately through existing task operations: create an Inbox objective, change status or due date, rename, and append updates. Read objective IDs and revisions before editing; reject stale edits, duplicate creates, unsupported archive/delete actions, and writes outside configured active task roots.
- Deduplicate completed tool calls, serialize writes, and stop queued actions when the conversation ends. Release microphone tracks on errors, cancelled permission prompts, and shutdown. Do not automatically reconnect or replay writes.
- Add responsive voice controls with mobile touch targets. Physical phone audio and plugin synchronization require device verification.

- Hide the preserved notes/template block in expanded Actions to keep cards compact. Notes remain available in Edit and are preserved during promotion.

## 0.16.0 — 2026-09-07

- Rename the plugin interface to Objectives and Actions, including capture, conversion, promotion, commands, and objective briefing labels. Remove the dashboard's Projects section without deleting project metadata.
- Add a top-level Capture action button using the existing action form and a searchable, explicitly selected parent objective. Searching again clears the previous selection.
- Save new action fields together and create its attachment destination immediately. Preserve existing IDs, schema, command IDs, protocol routes, briefing filename, and task/subtask folder layout for compatibility.
- Keep all existing action file, copy-path, conversion, promotion, and parent-folder move controls.

## 0.15.0 — 2026-09-06

- Add collapsible subtasks to task and Kanban cards, with progress, status, due date, notes, files, and Copy path.
- Create dedicated subtask attachment folders relative to each parent's Files directory, preserving destinations through rename, relocation, archive and reopen.
- Add reviewed individual and bulk conversion of existing tasks, preserving notes and history, moving owned attachments, and archiving original records. Nested conversion is rejected.
- Add promotion to a full task with files and preserved context, and include subtasks in dashboard search and Task Manager Briefing.
- Preserve nested subtask attachment paths during archiving and correct detection of archived task-folder layouts.

## 0.14.1 — 2026-08-31

### Fixed

- Make **Move folder** relocate the complete task-owned workspace boundary,
  including user-created notes and nested folders beside the generated task
  files. Keep unrelated project-level siblings in place, rewrite other task
  references into the moved bundle, and preserve task metadata and history.

## 0.14.0 — 2026-08-30

### Added

- Add a project-detail **Rename Project** action with path-safe name validation,
  active/archive collision checks, synchronized project and task metadata, and
  rollback if any folder or metadata update fails.
- Add a task-row **Rename** action that safely renames standard task, update,
  and file folders or a relocated task bundle; synchronize title, location,
  heading, and related-file paths; and roll back every move on failure.
- Move a task's complete workspace when its project changes: standard
  `Tasks`, `Files`, and optional `Updates` task folders move as one unit, while
  relocated bundles return to that standard project layout. Validate project
  availability and destination collisions, update related-file references,
  and roll back both storage and metadata on failure.

## 0.13.1 — 2026-08-28

### Added

- Add a system-wide macOS Shortcut handoff that prefills the native unified
  review launcher from selected text or the clipboard without a shell script or
  custom-URL dispatch.
- Support selected text from a Quick Action, clipboard text from a global
  keyboard invocation, and manual text when neither source is available.
- Restore the readable source text after Task Manager consumes the one-time
  clipboard marker, and keep every branch review-first.

## 0.13.0 — 2026-08-28

### Added

- Add a native **Capture Task, Agenda, or Update** command and ribbon action.
- Accept typed text or an explicit clipboard paste, then route to the existing
  reviewed new-task flow, Agenda Capture form, or authoritative-catalog task
  update picker without writing from the launcher.

### Changed

- Replace the three Mail Intelligence services and their Mail-only protocol
  adapters with the unified in-Obsidian workflow.
- Keep the separate **Save Mail to FJG Vault** archive workflow and its tested
  Apple Mail capture integration unchanged.

## 0.12.0 — 2026-08-27

### Added

- Add three Apple Mail Quick Actions for drafting a new task, an update to an
  existing task, or an agenda item from one selected/open Mail message.
- Use Apple's on-device Foundation Models framework with no cloud API, while
  capturing Mail subject, sender, recipients, dates, Message-ID, readable body,
  and attachment names.
- Let the user explicitly choose the complete email or a copied excerpt, and
  open structured review-first Obsidian forms instead of writing automatically.
- Add a structured `fjg-mail-task` protocol that prefills title, details,
  status, project, due date, delegation, and email source metadata.

### Safety and validation

- Constrain status values and require project, roster, delegation, and due-date
  output to be supported by current vault data or explicit email evidence.
- Remove common prompt-injection sentences before model input and keep all
  generated fields editable before the user confirms a write.
- Add Swift, TypeScript, installer, live-model, and installed workflow coverage
  for valid, ambiguous, untrusted, long, empty, and cancellation paths.
- Package the native helper as a registered foreground macOS app so the scope
  chooser and actionable errors reliably appear over Mail when invoked through
  the installed Service, including in Automator Runner's runtime.

## 0.11.3 — 2026-08-23

### Fixed

- Create matching `Tasks/<task>/task.md`, `Updates/<task>/updates.md`, and
  `Files/<task>/` workspaces together for every standard or Quick Capture task,
  replacing the prior lazy Files-folder behavior.
- Ensure **Copy Task Folder Path** materializes an older missing destination
  before copying, while keeping the compatibility helper idempotent.
- Add a dry-run-first, non-destructive backfill for active canonical tasks that
  are missing only their task-specific Files directory.
- Offer a confirmed **Create Folder and Save** path when only the final Task Manager `Files` destination is missing, while rejecting missing parent levels and canonical or symlink escapes outside the FJG Vault.
- Accept Obsidian-style vault-relative destination paths, foreground actionable capture errors without a duplicate Automator failure, record local stage diagnostics, and remove any files created by a failed partial capture.
- Use `NSFileManager`'s direct directory flag instead of interpreting an attributes dictionary, avoiding the Automator Runner bridge mismatch that rejected valid pasted destination folders at runtime.
- Replace the unreliable Command-Shift-G/Command-V interaction inside the Mail Quick Action's folder panel with an explicit **Paste Folder Path** action that reads one full path directly from the clipboard, while retaining **Browse Folders** and all canonical-vault safety checks.

### Added

- Add a macOS-native Apple Mail Quick Action that saves one selected message as readable Markdown in any chosen existing FJG Vault folder, with sender/recipient/date/subject metadata, complete Mail-readable body text, and same-folder attachment links.
- Save every Apple Mail attachment beside the note with collision-safe filenames, support direct folder arguments for other automations, and reject destinations outside the canonical FJG Vault.
- Add a searchable **Move folder** action for active tasks with destinations restricted to existing subfolders of `02 Programs` and `03 Areas`.
- Create a readable task collection named after the selected destination (for example, `Basic Needs Tasks/`), then keep each task's `task.md`, `updates.md`, and `Files/` together in its own child folder while preserving stable IDs, task metadata, project assignment, and references.
- Keep relocated tasks indexed by the dashboard and roll back content and file paths together when any part of a relocation fails.

### Validation

- Cover filename safety, collision handling, vault boundaries, Markdown rendering, and explicit folder arguments; verify the native Quick Action registers in Mail and exercise body and attachment access with the Roberto Marin August agenda message.
- Cover destination restrictions, Inbox and project task relocation, task-owned and shared files, preserved metadata and history, external indexing, and simulated rollback failures.

## 0.11.2 — 2026-08-18

### Added

- Keep the desktop **Open in Finder** action and add a separate **Show in File
  Focus** action beside it in each task card.
- Reveal the canonical task-specific Files destination inside FJG File Focus,
  using `Inbox/Files/<task>` for unassigned tasks and
  `Projects/<project>/Files/<task>` for assigned tasks.
- Create the destination on demand before navigating, matching the existing
  Finder action's storage rules.

### Changed

- Rename the Finder-facing label from **Open file location** to **Open in
  Finder** so its external behavior is unambiguous.

## 0.11.1 — 2026-08-18

### Added

- Add a clearly labeled **Open file location** action immediately beside each
  task card's existing **Open folder** action on desktop.
- Open the task-specific `Files` folder in Finder, using the canonical Inbox
  destination for unassigned tasks and the matching project destination for
  assigned tasks.
- Create the task-specific Files folder on demand when it does not yet exist.

### Validation

- Cover on-demand Inbox and project Files-folder creation with regression tests.
- Verify the live dashboard renders the labeled action and opens the expected
  Finder location for both storage models.

## 0.10.0 — 2026-08-10

### Changed

- Replace one-folder-per-task storage with project-centered workspaces that
  contain shared `Tasks`, `Updates`, and `Files` areas.
- Store tasks without a project under `08 Tasks/Inbox` using the same layout.
- Make project changes in the dashboard physically relocate the task note and
  update log; choosing No project returns the task to Inbox.
- Copy the project or Inbox `Files` path for Obsidian Web Clipper and place
  dashboard/Gmail files in that shared area.
- Keep Inbox files task-specific with a readable task-title prefix while
  continuing to expose project files as shared project resources.
- Route reopened tasks back to an active project when possible, or to Inbox
  with a cleared stale project assignment when the project no longer exists.

### Migration and validation

- Add a dry-run-first, manifest-backed project-layout migration for existing
  active task workspaces.
- Preserve every stable task ID, update log, and related file while leaving
  empty legacy directories untouched.
- Add path regression coverage and staged-vault checks for Inbox routing,
  project routing, duplicate titles, update logs, and unique task IDs.

## 0.9.2 — 2026-08-03

### Fixed

- Make **Copy path** copy the portable vault-relative task workspace path on
  desktop and mobile instead of adding the desktop vault's absolute system path.
- Keep forward-slash separators so the copied value works directly in Obsidian
  Web Clipper's folder field.

### Validation

- Add regression coverage for the reported `Fw MIS inputs for Summer 2026`
  workspace path, leading/trailing separators, and Windows-style separators.
- Confirm the live Obsidian action copies
  `08 Tasks/Workspaces/Fw MIS inputs for Summer 2026` exactly.

## 0.9.0 — 2026-07-31

### Added

- Import status-prefixed Gmail captures into canonical FJG Task Manager task
  workspaces after the email note synchronizes into `AI Team/Mira Emails`.
- Map `[Inbox]`, `[Do First]`, `[Do Soon]`, `[Delegate]`, `[Waiting]`, and
  `[On Hold]` to the corresponding native task statuses.
- Use deterministic Gmail-derived task IDs and write the created task ID back
  to the email note so synchronization and plugin restarts cannot create a
  duplicate task.
- Add configurable Gmail intake enablement and a vault-relative intake folder
  in FJG Task Manager settings.

### Changed

- Replace the Gmail Apps Script's Netlify Taskboard mutation with FJG Task
  Manager intake metadata. Ordinary Gmail captures without a status prefix
  remain email notes and do not become tasks.

### Validation

- Add intake parsing, status validation, deterministic ID, ordinary-note, and
  processed-marker tests.

## 0.8.4 — 2026-07-30

### Fixed

- Restore the Inbox task view after it was mistakenly removed in v0.8.3.
- Keep Inbox for tasks explicitly assigned the `inbox` status.
- Keep Unassigned as a separate validation view for task files whose source
  status is missing or unrecognized.
- Prevent an unassigned task that normalized to Inbox internally from appearing
  in both views.

### Validation

- Confirm the dashboard shows both Inbox and Unassigned while Completed remains
  removed.
- Confirm the three current explicit Inbox tasks appear only in Inbox.
- Confirm a test task with an unrecognized source status appears only in
  Unassigned.
- Pass all automated tests, TypeScript validation, production builds, live
  Obsidian verification, and release packaging.

## 0.8.3 — 2026-07-29

### Changed

- Remove the repeated task title and list icon from each task's own Recent
  Updates cards.
- Keep only the update date, actor, and update text in the per-task preview,
  since the parent task header already supplies the task context.
- Preserve the full-card click target and its accessible task label.
- Replace the Completed dashboard view with Unassigned, which collects tasks
  whose missing or unrecognized source status was normalized to Inbox.
- Remove the separate Inbox view so Unassigned is the single, non-duplicative
  place for tasks that still need a workflow status.

### Validation

- Confirm both updates for `Manage Leyla's Out of Class arrangements` render
  without repeated task-name rows.
- Confirm the date, actor, and complete update text remain visible and the
  update cards remain clickable.
- Confirm Unassigned lists the three current Inbox/default-status tasks and
  that Completed and Inbox no longer appear as task-view tiles.
- Pass all automated tests, TypeScript validation, and production builds.

## 0.8.2 — 2026-07-28

### Fixed

- Let Recent Updates cards grow to their natural content height instead of
  allowing the date and update text to spill beneath the task workspace card.
- Keep update titles, metadata, and multiline update text contained inside the
  clickable update surface.
- Preserve clean separation between a task with updates and the task card that
  follows it.

### Validation

- Reproduce the issue with `Immediate CalWORKs Termination of Work Study
  student` in the live Delegated view.
- Confirm the title, date, actor, and full status-change text remain inside the
  task card with the following Onboarding task visible below.
- Pass all automated tests, TypeScript validation, and production builds.

## 0.8.1 — 2026-07-28

### Fixed

- Let long task-title callouts grow to their natural wrapped height instead of
  clipping text or overlapping the status row.
- Slightly reduce task-title text size and line spacing for easier scanning.
- Top-align task actions with the title so long and short cards share a clean,
  consistent header.

### Validation

- Compare the requested furniture and A2MEND examples against the corrected
  live Obsidian dashboard.
- Confirm both titles remain inside their callout, status metadata stays below
  the title, and action controls remain aligned.
- Pass all automated tests, TypeScript validation, and production builds.

## 0.8.0 — 2026-07-28

### Added

- Add **Copy path** between **Add file** and **Open folder** on every task card.
- Copy the task workspace's absolute system folder path on desktop and its
  vault-relative folder path on mobile.
- Add **FJG Task Manager: Copy Task Folder Path** for an active task note or
  related task document.

### Validation

- Add macOS, Windows, trailing-separator, and mobile path tests.
- Confirm the live dashboard renders **Copy path** in the requested Related
  files action row.
- Confirm the screenshot task copies its complete absolute folder path.

## 0.7.0 — 2026-07-28

### Added

- Draft up to 20 distinct tasks from one typed or dictated capture.
- Show every AI draft as a separate editable review card with its own title,
  status, project, due date, details, delegation, and remove action.
- Create all approved drafts together with rollback protection if any workspace
  write fails.
- Show the associated task title on every Recent Updates card and open that task
  when the card is selected.

### Fixed

- Prevent AI drafting from merging independent actions into one task.
- Keep the due date empty unless the capture explicitly states a date, deadline,
  or relative time.

### Validation

- Pass all 54 automated tests, TypeScript validation, and production builds.
- Confirm the exact two-action CalWORKs/BSSP capture produces two review cards
  with empty due dates and creates no task before approval.
- Confirm Recent Updates cards display their task title and navigate to the
  corresponding `task.md`.

### Migration safety

- Stage legacy tasks in readable title-based folders with deterministic numeric suffixes instead of exposing internal IDs.
- Stage project workspaces for both the managed project list and project names referenced only by tasks.
- Use an explicit unknown-date sentinel for missing creation dates and keep excluded legacy tags visible in the manifest.
- Add a source-to-staging audit that verifies every task record, complete update history, attachments folder, and project record.
- Share the project workspace contract between the plugin and migration tool so staged projects use the same lifecycle schema as live projects.

## 0.6.1 — 2026-07-28

### Fixed

- Recover an OpenAI key saved in the older Task Capture plugin when FJG Task
  Manager has no key of its own.
- Reload the current plugin's saved credential before reporting that the key is
  missing, which protects mobile capture from stale in-memory settings.
- Add a mobile-friendly **Save & Test** action that persists the value visible
  in the password field before testing it.

### Validation

- Add settings-migration coverage and pass all 53 automated tests, TypeScript
  validation, and production builds.

## 0.6.0 — 2026-07-28

### Added

- Add an **Archived** task view that lists task workspaces from the task archive and provides **Reopen to Do First**.
- Add Active Projects and Archived Projects lists without adding another top-level dashboard section.
- Add a guarded **Archive Project** action only for registered projects with zero open tasks.
- Move a finished project's completed tasks to `08 Tasks/Archive/` and its project workspace to `08 Tasks/Project Archive/` after explicit confirmation.
- Add **Reopen** for archived projects while intentionally leaving their tasks archived for separate review.
- Add a configurable project archive root and synchronized project lifecycle properties.

### Safety

- Project archiving is rejected by the workspace service whenever an open task remains, even if invoked outside the dashboard.
- Project and task files are moved, never deleted; updates, related documents, attachments, and project notes remain intact.
- Existing project files without lifecycle properties continue to load as active projects.

### Validation

- Add archive-view, project-eligibility, legacy-project, body-preservation, archive-transition, and reopen-transition tests.

## 0.5.0 — 2026-07-28

### Added

- Add a touch-friendly **New Project** action directly to the dashboard Projects screen.
- Persist projects as synchronized vault workspaces under `08 Tasks/Projects/<Project Name>/project.md`.
- Keep newly created projects visible with zero tasks and make them immediately available in dashboard filters, Quick Capture, AI drafting, and the Chrome clipper.
- Add the **FJG Task Manager: Create Project** command and a configurable project-workspace root.

### Validation

- Add project-definition parsing tests and verify that registered empty projects remain visible in project summaries.

## 0.4.1 — 2026-07-27

### Fixed

- Make **Open folder** use the plugin's deterministic task-folder browser on every device.
- Avoid false-success navigation when a customized Obsidian sidebar intercepts the standard file-explorer view.
- Keep the dashboard visible behind the folder browser and provide direct access to `task.md`, `updates.md`, attachments, and all related documents.

### Validation

- Reloaded the installed plugin in Obsidian and visually confirmed the final folder browser on the live dashboard without creating or changing task data.

## 0.4.0 — 2026-07-27

### Added

- Add a Related files section to each dashboard task with compact previews for Markdown notes, image thumbnails, file type, size, and task-relative location.
- Add a polished Add file flow with separate options to create and open a new task note or import one or more existing supporting files.
- Store imported files inside the task workspace's `attachments/` folder and keep new Markdown notes at the task workspace root.
- Add Open folder controls that open a complete in-plugin task-folder browser for consistent desktop and mobile access, including vaults that replace Obsidian's standard file explorer.
- Add active-task commands for Add File to Task Workspace and Open Task Folder.
- Add collision-safe related-file naming so existing files are never overwritten.

### Validation

- Add focused tests for related-file classification, Markdown preview cleanup, file sizes, reserved workspace documents, and safe filenames.

## 0.3.1 — 2026-07-27

### Changed

- Hide internal task IDs from dashboard task cards.
- Name live task workspace folders from the readable task title instead of prefixing the title with `tsk_…`.
- Preserve `task_id` in `task.md` as the stable internal identity for linking, browser updates, CLI operations, and duplicate-title handling.
- Add unobtrusive numeric folder suffixes such as `(2)` only when two tasks have the same sanitized title.
- Normalize existing live and archived workspace folder names when the updated plugin loads.
- Keep the protected legacy migration staging layout unchanged until Franklin approves a new cutover review.

## 0.3.0 — 2026-07-27

### Added

- Add a touch-friendly Quick Capture modal modeled on the iOS Taskboard capture flow.
- Add typed capture, in-plugin microphone recording, OpenAI speech-to-text, and structured AI task drafting.
- Populate reviewable title, details, status, project, due date, and optional delegation fields before creation.
- Add a Quick Capture command, circle-plus ribbon action, dashboard Capture Task action, Advanced URI command, and prefilled custom URI.
- Add plugin settings for the OpenAI API key, task drafting model, transcription model, automatic drafting after dictation, and a safe connection test.
- Show the two newest non-creation updates directly below every task, with a View all link to the complete update log.
- Add update-log parsing and automatic dashboard refresh support for update-file changes.
- Add current-run visual validation against the iOS capture and update references.

### Fixed

- Fix Chrome Generate Title by parsing the nested text shape returned by the OpenAI Responses REST API.
- Make task-root initialization resilient when the vault folders exist on disk before Obsidian's file cache is fully ready.
- Make the dashboard Refresh action visibly reload recent task updates.

### Validation

- 37 automated tests pass across nine test files.
- TypeScript validation and all production builds pass.
- A live API smoke test returned a valid strict structured task draft.
- The installed plugin loads without FJG Task Manager console errors and renders both update cards and the Quick Capture modal.

## 0.2.0 — 2026-07-27

### Added

- Add a simple Tasks/Projects dashboard switcher modeled on the iOS Taskboard's separation between working views and project organization.
- Add navigable task views for Do First, Do Soon, Waiting, Delegated, Inbox, On Hold, Due or Overdue, All Open, and Completed.
- Add a searchable project overview with per-project open and total task counts.
- Add project drill-down that opens the project's All Open view and scopes every view count to that project.
- Add an explicit No project group so unassigned work remains visible without becoming a named project.
- Add status labels, status accents, accessible control labels, keyboard focus styling, and responsive layouts.
- Add unit tests for dashboard view rules, due-date behavior, project filtering, and project summaries.

## 0.1.1 — 2026-07-27

### Fixed

- Load the desktop catalog through Electron's Node runtime while retaining the test-environment fallback.
- Persist normalized first-run settings and the Chrome pairing token immediately.
- Log catalog startup failures to the developer console for actionable diagnostics.

## 0.1.0 — 2026-07-27

Initial private-use release of the folder-based FJG Task Manager system.

### Included

- Native Obsidian dashboard with Do First as the default view.
- Folder-based task workspaces with stable IDs, canonical YAML, append-only updates, and physical archive moves.
- Chrome Manifest V3 clipper for Create Task and Add Update from highlighted text.
- Authenticated, loopback-only, read-only desktop catalog with live task search.
- Protocol v3 with compatibility normalization for legacy v2 requests.
- Configurable `taskctl` CLI for safe agent and Codex operations.
- Dry-run-first, repeat-safe legacy Taskboard migration tooling.
- BRAT-compatible root plugin files and packaged Obsidian and Chrome release archives.
