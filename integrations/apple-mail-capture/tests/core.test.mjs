import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const core = require("../src/core.js");

test("sanitizes subjects into readable macOS-safe filenames", () => {
  assert.equal(
    core.sanitizeFileName("Protect and Progress Meeting: August Agenda"),
    "Protect and Progress Meeting - August Agenda"
  );
  assert.equal(core.sanitizeFileName("[Final] Agenda #1.pdf"), "- Final - Agenda - 1.pdf");
  assert.equal(core.sanitizeFileName("../../"), "- -");
});

test("allocates non-overwriting note and attachment names", () => {
  const taken = new Set(["Agenda.pdf", "Agenda (2).pdf", "Meeting.md"]);
  assert.equal(core.availableFileName("Agenda.pdf", (name) => taken.has(name)), "Agenda (3).pdf");
  assert.equal(core.availableFileName("Meeting.md", (name) => taken.has(name)), "Meeting (2).md");
});

test("accepts the vault root and descendants but rejects sibling prefixes", () => {
  const root = "/Users/franklingarrett/FJG Vault";
  assert.equal(core.isInsideVault(root, root), true);
  assert.equal(core.isInsideVault(root, `${root}/08 Tasks/Projects/Meeting/Files`), true);
  assert.equal(core.isInsideVault(root, "/Users/franklingarrett/FJG Vault Old"), false);
});

test("permits exactly one missing final directory beneath an existing parent", () => {
  const parent = "/Users/franklingarrett/FJG Vault/08 Tasks/Projects/Meeting/Files";
  assert.equal(core.isSingleChild(parent, `${parent}/Presentation`), true);
  assert.equal(core.isSingleChild(parent, `${parent}/Presentation/Assets`), false);
  assert.equal(core.isSingleChild(parent, parent), false);
  assert.equal(core.isSingleChild(parent, `${parent} Old/Presentation`), false);
  assert.equal(core.isSingleChild(parent, `${parent}/..`), false);
});

test("reads one pasted full folder path and rejects empty or multiline clipboard text", () => {
  const path = "/Users/franklingarrett/FJG Vault/08 Tasks/Projects/Meeting/Files";
  assert.equal(core.folderPathFromClipboard(`  ${path}\n`), path);
  assert.equal(core.folderPathFromClipboard(`"${path}"`), path);
  assert.throws(() => core.folderPathFromClipboard("   "), /clipboard is empty/i);
  assert.throws(() => core.folderPathFromClipboard(`${path}\n${path}`), /one folder path/i);
});

test("resolves Obsidian vault-relative paths against the canonical vault", () => {
  const root = "/Users/franklingarrett/FJG Vault";
  const relative = "08 Tasks/Projects/City CE Transfer Day/Files";
  assert.equal(core.resolveFolderPath(root, relative), `${root}/${relative}`);
  assert.equal(core.resolveFolderPath(root, `FJG Vault/${relative}`), `${root}/${relative}`);
  assert.equal(core.resolveFolderPath(root, `${root}/${relative}`), `${root}/${relative}`);
  assert.equal(core.resolveFolderPath(root, "FJG Vault"), root);
});

test("renders complete readable mail metadata, body, and attachment links", () => {
  const markdown = core.renderMarkdown({
    subject: "Protect and Progress Meeting: August Agenda",
    sender: "Roberto Marin <rmarin@example.edu>",
    to: ["Franklin Garrett <fgarrett@example.edu>"],
    cc: [],
    dateSent: "2026-08-22 09:30:00 PDT",
    dateReceived: "2026-08-22 09:31:00 PDT",
    messageId: "example-message-id",
    body: "Franklin,\r\n\r\nHere is the complete August agenda.\r\n\r\nRoberto"
  }, ["Protect and Progress August Agenda.pdf"]);

  assert.match(markdown, /^# Protect and Progress Meeting: August Agenda/m);
  assert.match(markdown, /\*\*From:\*\* Roberto Marin/);
  assert.match(markdown, /\*\*To:\*\* Franklin Garrett/);
  assert.match(markdown, /\[\[Protect and Progress August Agenda\.pdf\]\]/);
  assert.match(markdown, /Here is the complete August agenda\./);
  assert.ok(markdown.endsWith("\n"));
});

test("parses an explicit destination folder cleanly", () => {
  assert.deepEqual(core.parseArguments(["--folder", "/tmp/FJG Vault/Files"]), {
    folder: "/tmp/FJG Vault/Files",
    pasteFolder: false
  });
  assert.deepEqual(core.parseArguments(["--", "--paste-folder"]), { folder: "", pasteFolder: true });
  assert.throws(() => core.parseArguments(["--folder"]), /requires an absolute folder path/);
  assert.throws(
    () => core.parseArguments(["--folder", "/tmp/FJG Vault/Files", "--paste-folder"]),
    /either --folder or --paste-folder/
  );
  assert.throws(() => core.parseArguments(["--unexpected"]), /Unknown argument/);
});

// Exercise the browser bundle in an isolated JS context, like the macOS picker.
import { build } from "esbuild";
import { runInNewContext } from "node:vm";
import { fileURLToPath } from "node:url";

const bundle = await build({
  entryPoints: [fileURLToPath(new URL("../src/objectives.mjs", import.meta.url))],
  bundle: true, platform: "browser", format: "iife", globalName: "FJGObjectives", write: false
});
const { catalog } = runInNewContext(bundle.outputFiles[0].text + "\nFJGObjectives");
function note(id, title, fields = {}) {
  const created = "2026-01-01T12:00:00Z";
  return "---\n" + JSON.stringify({ task_id: id, title, created_at: created, updated_at: created,
    status: "waiting", ...fields }) + "\n---\n";
}

test("matches Home ranking and searches people, projects, tags and active actions", () => {
  const c = catalog({});
  c.add("02 Programs/A/task.md", note("a", "Café", {status: "completed", due: "2026-02-01"}));
  c.add("03 Areas/B/task.md", note("b", "Launch", { people: ["Café"], tags: ["review"], project: "Demo",
    subtasks: [{title: "Invite guests"}, {title: "Hidden", status: "archived"}] }));
  c.add("03 Areas/C/task.md", note("c", "Cafe"));
  c.finish();
  const {rows} = c.search("CAFE");
  assert.equal(rows.map(row => row.id).join(), "c,a,b");
  assert.equal(rows[1].detail, "Objective · Completed · Due 2026-02-01");
  assert.equal(c.search("demo review cafe invite").rows[0].id, "b");
  for (const query of ["", "  ", "missing", "hidden"]) assert.equal(c.search(query).count, 0);
});

test("routes by saved path across layouts and distinguishes identical titles", () => {
  const c = catalog({inboxRoot: "Intake"});
  const samples = [
    ["Intake/Tasks/Original/task.md", "Intake/Files/Original"],
    ["Intake/Files/Bundle/task.md", "Intake/Files/Bundle/Files"],
    ["02 Programs/A/One - Objective.md", "02 Programs/A/Files"],
    ["03 Areas/A/Tasks/Two/Two - Objective.md", "03 Areas/A/Files/Two"],
    ["08 Tasks/Workspaces/Three/task.md", "08 Tasks/Workspaces/Three/attachments"],
    ["08 Tasks/Projects/P/Tasks/Four.md", "08 Tasks/Projects/P/Files"]
  ];
  samples.forEach(([path], i) => c.add(path, note(String(i), "Example")));
  c.finish();
  const result = c.search("example");
  assert.equal(result.count, samples.length);
  for (const row of result.rows) {
    assert.equal(row.folder, samples[Number(row.id)][1]);
    assert.equal(c.current(row.path, row.id, note(row.id, row.title)), true);
    assert.equal(c.current(row.path, row.id, note("changed", row.title)), false);
  }
});

test("excludes unrelated, ambiguous, converted, invalid and archived records", () => {
  const c = catalog({});
  c.add("02 Programs/Test/Subtasks/A/task.md", note("x", "Test"));
  c.add("Elsewhere/task.md", note("y", "Test"));
  c.add("02 Programs/A/task.md", note("dup", "Test"));
  c.add("02 Programs/B/task.md", note("dup", "Test"));
  c.add("02 Programs/C/task.md", note("old", "Test", {status: "archived"}));
  c.add("03 Areas/D/task.md", note("child", "Test"));
  c.add("03 Areas/E/task.md", note("parent", "Parent", {subtasks: [{title: "Action", source_task_id: "child"}]}));
  c.add("03 Areas/F/task.md", "broken");
  c.finish();
  assert.equal(c.search("test").count, 0);
  assert.equal(c.search("parent").count, 1);
});

test("AI catalogue includes valid objective destinations, not archived or converted records", () => {
  const c = catalog({});
  c.add("02 Programs/A/task.md", note("a", "Parent support", {status: "waiting"}));
  c.add("02 Programs/B/task.md", note("b", "Old support", {status: "archived"}));
  c.add("03 Areas/C/task.md", note("c", "Other support", {status: "completed"}));
  c.finish();
  const rows = c.allForAI();
  assert.equal(rows.map(row => row.id).sort().join(), "a,c");
  assert.equal(rows[0].folder, "02 Programs/A/Files");
  assert.equal(Object.hasOwn(rows[0], "body"), false);
});

test("searches separate action destinations across objectives, preserving parent matches", () => {
  const c = catalog({});
  const path = "02 Programs/Support/Tasks/Arrange Coverage/task.md";
  const fields = {status: "do-first", subtasks: [
    {id:"notify", title:"Notify Team", attachment_folder:"Subtasks/Notify Team", due:"2026-12-18"},
    {id:"prepare", title:"Prepare Coverage", attachment_folder:"Subtasks/Old Folder (2)"},
    {id:"legacy", title:"Legacy Action"},
    {id:"archived", title:"Notify Team Archived", status:"archived", attachment_folder:"Subtasks/Archive"}
  ]};
  c.add(path, note("coverage", "Arrange Coverage", fields));
  c.add("03 Areas/Support/Tasks/Transfer/task.md", note("transfer", "Transfer", {subtasks:[
    {id:"notify", title:"Notify Team", completed:true, attachment_folder:"Subtasks/Notify Team"}
  ]}));
  c.finish();
  const result = c.search("notify team");
  assert.equal(result.count, 4);
  const [first, second] = result.rows;
  assert.equal(first.kind, "action");
  assert.equal(first.id, "coverage");
  assert.equal(first.actionId, "notify");
  assert.equal(first.folder, "02 Programs/Support/Files/Arrange Coverage/Subtasks/Notify Team");
  assert.match(first.detail, /^Action · Arrange Coverage · .*Due 2026-12-18$/);
  assert.equal(second.kind, "action");
  assert.equal(second.id, "transfer");
  assert.equal(result.rows.filter(row => row.kind === "objective").length, 2);
  assert.equal(c.search("coverage notify").rows[0].actionId, "notify");
  assert.equal(c.search("old folder").rows[0].actionId, "prepare");
  assert.equal(c.search("legacy action").rows[0].kind, "objective");
  assert.equal(c.search("notify team archived").count, 0);
  const verify = (patched = fields, destination = first.folder, id = first.actionId) =>
    c.current(first.path, first.id, note("coverage", "Arrange Coverage", patched), id, destination);
  assert.equal(verify(), true);
  assert.equal(verify(fields, first.folder + "/wrong"), false);
  assert.equal(verify(fields, first.folder, "missing"), false);
  assert.equal(verify({...fields, subtasks:fields.subtasks.map(a => a.id === "notify" ? {...a, attachment_folder:"Subtasks/Renamed"} : a)}), false);
  assert.equal(verify({...fields, subtasks:fields.subtasks.filter(a => a.id !== "notify")}), false);
  assert.equal(verify({...fields, subtasks:fields.subtasks.map(a => a.id === "notify" ? {...a, status:"archived"} : a)}), false);
  assert.equal(verify({...fields, subtasks:[...fields.subtasks,{id:"duplicate", title:"Other", attachment_folder:"Subtasks/NOTIFY TEAM"}]}), false);
});

test("rejects ambiguous, invalid and unowned action folders, preserving original objective layouts", () => {
  const c = catalog({});
  c.add("08 Tasks/Workspaces/Example/task.md", note("legacy", "Example", {subtasks:[
    {id:"one", title:"Duplicates", attachment_folder:"Subtasks/Conflicted"},
    {id:"two", title:"Duplicates", attachment_folder:"Subtasks/conflicted"},
    {id:"escape", title:"Escape Test", attachment_folder:"Subtasks/.."},
    {id:"backslash", title:"Unsafe Folder", attachment_folder:"Subtasks/Bad\\Path"},
    {id:"nested", title:"Nested Folder", attachment_folder:"Subtasks/Other/Folder"},
    {id:"real", title:"Valid Action", attachment_folder:"Subtasks/Registered"}
  ]}));
  c.finish();
  for (const query of ["duplicates", "escape test", "unsafe folder", "nested folder"]) {
    assert.equal(c.search(query).rows.filter(row => row.kind === "action").length, 0);
  }
  assert.equal(c.search("valid action").rows[0].folder, "08 Tasks/Workspaces/Example/attachments/Subtasks/Registered");
});
