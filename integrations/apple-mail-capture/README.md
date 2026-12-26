# Apple Mail capture for FJG Vault

`Save Mail to FJG Vault` is a macOS Quick Action for one message selected or
open in Apple Mail. Search Objective Manager, use AI Search, paste a path, or browse folders.
The action saves a readable Markdown note and every Mail attachment together
in the destination you choose.

The capture does not create or use a generic mail archive. It never replaces an
existing note or attachment: filename conflicts receive `(2)`, `(3)`, and so
on. The Markdown note contains the subject, sender, To and Cc recipients, sent
and received dates, message ID, complete readable body returned by Apple Mail,
and same-folder Obsidian links for attachments.

## Install

Install on each Mac with Node.js 20 or later, the repository dependencies
(`npm ci` at the repository root), and Xcode Command Line Tools with a macOS 26 or later SDK. The Apple Intelligence option requires a compatible OS and enabled on-device model. Run this
command from the repository root.

```bash
integrations/apple-mail-capture/scripts/install.sh
```

The installer builds the native FJG Mail Picker and bundles the Objective
Manager search code beside the capture script. Saving mail works locally
without Node.js or an open Obsidian window. Reinstall to pick up future
changes to the plugin's search logic. The default vault is `~/FJG Vault`.
Set `FJG_VAULT_ROOT` in the calling environment to use another location.

The capture script is installed here.

```text
~/Library/Application Support/FJG Task Manager/Mail Capture/capture-mail.js
```

The Mail Quick Action is installed here.

```text
~/Library/Services/Save Mail to FJG Vault.workflow
```

## Use from Mail

1. Open Apple Mail and select or open exactly one message.
2. Choose **Mail > Services > Save Mail to FJG Vault**.
3. Choose **Search Objectives and Actions…** or press Return. Search by objective title,
   person, action, project, or tag. Each matching action with a registered
   attachment folder appears separately, with its parent objective and status.
   Use the arrow keys or click a result. Check the destination under the list,
   then press Return or choose **Save to Action** / **Save to Objective**. Double-clicking a result also saves. Cancel leaves the
   message and vault untouched.
4. Choose **AI Search…** to describe the folder or objective in ordinary
   language. **Apple Intelligence · Local** is selected by default and runs
   entirely on-device on a supported Mac with Apple Intelligence enabled.
   **OpenAI · Deeper** reuses the existing Objective Manager OpenAI API key
   and model; only the entered search and a bounded shortlist of candidate
   folder names/paths are sent to OpenAI, never the selected email, attachments
   or note body. It uses API credits. Press Search, review the ranked suggestions
   and choose **Save to Selected Folder**. No AI result is allowed to create or
   select an arbitrary path; only locally indexed destinations can be selected.
   If AI is unavailable, matching local keyword results are clearly labeled;
   there is no automatic switch to OpenAI. Search spans visible vault folders
   and valid Objective Manager destinations. A multiword search prioritizes
   destinations that match every search term across the title and full path,
   with at least one term in the title. For example, “basic needs funding”
   matches “Basic-Needs/Budgets and Funding” ahead of partial title matches.
   AI ranks results within each group. Search does not read email or note
   bodies to rank destinations.
5. To use an exact path, copy the full folder path before invoking the command,
   then choose **Paste Folder Path**. The workflow reads the clipboard directly;
   there is no need to press Command-V in the macOS folder panel. Paths copied
   from Obsidian may be vault-relative (for example,
   `08 Tasks/Projects/Meeting/Files`) or absolute.
6. Alternatively, choose **Browse Folders…** and select a destination in the
   actual FJG Vault hierarchy. For a Task Manager item, choose that task
   workspace's `Files` folder.

Search reads saved objective records each time it opens. It uses Objective
Manager’s Home search and ranking, including completed objectives. It
excludes archived and converted records, conflicting IDs, and unrelated
folders. The folder preview follows the workspace layout, including Inbox,
projects, relocated objectives, and legacy attachments folders. The picker
checks the selected record again before handing its path to Mail. Action destinations
are the exact registered `Subtasks/...` folders under the objective’s files folder;
missing/unassigned or duplicate mappings are not guessed. Actions without a
registered folder still help match the parent objective.

An empty clipboard, multiple clipboard lines, or a folder outside the canonical
FJG Vault is rejected before the email or any attachment is written. If exactly
the final destination folder is missing beneath an existing in-vault parent,
Mail offers **Create Folder and Save** or **Cancel**; it never creates multiple
missing levels. Both the existing parent and the new folder are canonicalized
and checked against the vault boundary. Errors are brought to the foreground
with the failed stage and the local diagnostics path. The stage log is stored at
`~/Library/Logs/FJG Task Manager/mail-capture.log`; it never contains the email
body.

On first use, macOS may ask whether the Quick Action, Automator Runner, or
`osascript` may control Mail. Allow that Automation request in **System
Settings > Privacy & Security > Automation**. The workflow cannot read the
selected message until this Apple automation permission is granted.

## Assign a keyboard shortcut

1. Open **System Settings > Keyboard > Keyboard Shortcuts**.
2. Open **Services**, then the **General** section.
3. Find **Save Mail to FJG Vault** and assign an unused shortcut, such as
   `Control-Option-Command-S`.
4. Return to Mail, open one message, and press the shortcut.

If the Quick Action is not immediately listed, log out and back in or restart
the Mac after installation so Launch Services refreshes its Services menu.

## Pass a destination folder directly

An automation that already has an exact folder can bypass the chooser without
changing the capture model:

```bash
/usr/bin/osascript -l JavaScript \
  "$HOME/Library/Application Support/FJG Task Manager/Mail Capture/capture-mail.js" \
  -- --folder "/Users/franklingarrett/FJG Vault/08 Tasks/Projects/Example/Files"
```

The script canonicalizes the path and rejects destinations outside the configured vault.

## Known boundaries

- Capture is one selected Apple Mail message at a time.
- The body is Mail's complete readable `content` value (plain readable text),
  not a pixel-perfect HTML export.
- Mail may need to download a remote body or attachment before the save can
  finish. Exchange latency is controlled by Mail and can delay the Quick Action.
- Calendar invitation MIME parts that Mail renders as an event banner are not
  exposed by Mail as ordinary `mail attachments`; only attachments in Mail's
  scripting attachment collection are saved as separate files.
- Inline signature images exposed by Mail as attachments are saved and linked
  like other attachments.
