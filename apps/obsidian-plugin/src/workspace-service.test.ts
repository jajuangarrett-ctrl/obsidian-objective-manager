import { ObjectiveSelection } from "./objective-selection";
import { matchesHomeScope, filterHomeTasks } from "./home-model";
import { taskMatchesView, countTasksForView } from "./dashboard-model";
import { describe, expect, it, vi } from "vitest";

const obsidianMock = vi.hoisted(() => {
  function normalizePath(value: string): string {
    return String(value || "")
      .replace(/\\/g, "/")
      .replace(/\/+/g, "/")
      .replace(/^\/+|\/+$/g, "");
  }

  class MockTFolder {
    path: string;
    name: string;
    parent: { path: string } | null;

    constructor(value: string) {
      this.path = normalizePath(value);
      this.name = this.path.split("/").pop() || "";
      const parent = this.path.includes("/") ? this.path.slice(0, this.path.lastIndexOf("/")) : "";
      this.parent = parent ? { path: parent } : null;
    }
  }

  class MockTFile {
    path: string;
    name: string;
    basename: string;
    extension: string;
    parent: { path: string } | null;
    stat: { mtime: number; size: number };
    content: string;

    constructor(value: string, content: string) {
      this.path = "";
      this.name = "";
      this.basename = "";
      this.extension = "";
      this.parent = null;
      this.stat = { mtime: Date.now(), size: content.length };
      this.content = content;
      this.setPath(value);
    }

    setPath(value: string): void {
      this.path = normalizePath(value);
      this.name = this.path.split("/").pop() || "";
      const dot = this.name.lastIndexOf(".");
      this.basename = dot > 0 ? this.name.slice(0, dot) : this.name;
      this.extension = dot > 0 ? this.name.slice(dot + 1) : "";
      const parent = this.path.includes("/") ? this.path.slice(0, this.path.lastIndexOf("/")) : "";
      this.parent = parent ? { path: parent } : null;
    }
  }

  return { normalizePath, MockTFile, MockTFolder };
});

vi.mock("obsidian", () => ({
  App: class {},
  Platform: { isDesktopApp: false },
  TAbstractFile: class {},
  TFile: obsidianMock.MockTFile,
  TFolder: obsidianMock.MockTFolder,
  normalizePath: obsidianMock.normalizePath
}));

import { normalizeProtocolPayload } from "@fjg/task-protocol";
import { TaskWorkspaceService } from "./workspace-service";
import { LiveTaskTools } from "./live-tools";
import { REVIEW_STORE_FOLDER, REVIEW_STORE_SUFFIX } from "./objective-file-review-vault";
import { createTaskRecord, parseTaskMarkdown, renderTaskMarkdown, renderUpdatesMarkdown, updateTaskFields } from "@fjg/task-core";

class MockVault {
  private readonly entries = new Map<string, InstanceType<typeof obsidianMock.MockTFile> | InstanceType<typeof obsidianMock.MockTFolder>>();
  failNextRenameTarget = "";
  linkAwareRenames: Array<{from: string; to: string}> = [];
  autoUpdateLinks = true;
  getConfig(key: string) { return key === "alwaysUpdateLinks" ? this.autoUpdateLinks : undefined; }
  failNextWriteTarget = "";
  failNextFolderTarget = "";
  failRemovePath = "";
  readonly hiddenFiles = new Set<string>();

  readonly adapter = {
    list: async (value: string) => {
      const prefix = `${obsidianMock.normalizePath(value)}/`;
      const children = [...this.entries.values()].filter((entry) =>
        entry.path.startsWith(prefix) && !entry.path.slice(prefix.length).includes("/"));
      return {
        files: children.filter((entry) => entry instanceof obsidianMock.MockTFile).map((entry) => entry.path),
        folders: children.filter((entry) => entry instanceof obsidianMock.MockTFolder).map((entry) => entry.path)
      };
    },
    rmdir: async (value: string, recursive: boolean) => {
      expect(recursive).toBe(false);
      const root = obsidianMock.normalizePath(value);
      if (root === this.failRemovePath) throw new Error("Simulated locked folder");
      if ([...this.entries.keys(), ...this.hiddenFiles].some((path) => path.startsWith(`${root}/`))) {
        throw new Error("Directory not empty");
      }
      this.entries.delete(root);
    },
    stat: async (value: string) => {
      const entry = this.entries.get(obsidianMock.normalizePath(value));
      if (!entry) return null;
      return { type: entry instanceof obsidianMock.MockTFolder ? "folder" : "file" };
    }
  };

  getAbstractFileByPath(value: string) {
    return this.entries.get(obsidianMock.normalizePath(value)) || null;
  }

  getMarkdownFiles() {
    return this.getFiles().filter((file) => file.extension === "md");
  }

  getFiles() {
    return [...this.entries.values()].filter((entry): entry is InstanceType<typeof obsidianMock.MockTFile> => {
      return entry instanceof obsidianMock.MockTFile;
    });
  }

  getAllLoadedFiles() {
    return [...this.entries.values()];
  }

  async createFolder(value: string) {
    if (value === this.failNextFolderTarget) { this.failNextFolderTarget = ""; throw new Error("Simulated folder failure"); }
    const folder = new obsidianMock.MockTFolder(value);
    if (this.entries.has(folder.path)) throw new Error(`Already exists: ${folder.path}`);
    this.entries.set(folder.path, folder);
    return folder;
  }

  async create(value: string, content: string) {
    const file = new obsidianMock.MockTFile(value, content);
    if (file.path === this.failNextWriteTarget) {
      this.failNextWriteTarget = "";
      throw new Error(`Simulated write failure: ${file.path}`);
    }
    if (this.entries.has(file.path)) throw new Error(`Already exists: ${file.path}`);
    this.entries.set(file.path, file);
    return file;
  }

  async createBinary(value: string, content: ArrayBuffer) {
    return this.create(value, Buffer.from(content).toString("binary"));
  }

  async cachedRead(file: InstanceType<typeof obsidianMock.MockTFile>) {
    return file.content;
  }

  async read(file: InstanceType<typeof obsidianMock.MockTFile>) {
    return file.content;
  }

  async process(file: InstanceType<typeof obsidianMock.MockTFile>, update:(text:string)=>string) { const next=update(await this.read(file)); await this.modify(file,next); return next; }

  async modify(file: InstanceType<typeof obsidianMock.MockTFile>, content: string) {
    if (file.path === this.failNextWriteTarget) {
      this.failNextWriteTarget = "";
      throw new Error(`Simulated write failure: ${file.path}`);
    }
    file.content = content;
    file.stat = { mtime: Date.now(), size: content.length };
  }

  async delete(entry: InstanceType<typeof obsidianMock.MockTFile> | InstanceType<typeof obsidianMock.MockTFolder>) {
    this.entries.delete(entry.path);
  }

  async rename(entry: InstanceType<typeof obsidianMock.MockTFolder>, target: string) {
    const oldPath = entry.path;
    const normalizedTarget = obsidianMock.normalizePath(target);
    if (normalizedTarget === this.failNextRenameTarget) {
      this.failNextRenameTarget = "";
      throw new Error(`Simulated rename failure: ${normalizedTarget}`);
    }
    if (this.entries.has(normalizedTarget)) throw new Error(`Already exists: ${normalizedTarget}`);
    const descendants = [...this.entries.entries()].filter(([key]) => key === oldPath || key.startsWith(`${oldPath}/`));
    for (const [key] of descendants) this.entries.delete(key);
    for (const [key, child] of descendants) {
      const nextPath = `${normalizedTarget}${key.slice(oldPath.length)}`;
      if (child instanceof obsidianMock.MockTFile) child.setPath(nextPath);
      else {
        child.path = nextPath;
        child.name = nextPath.split("/").pop() || "";
      }
      this.entries.set(nextPath, child);
    }
  }

  async renameFile(file: InstanceType<typeof obsidianMock.MockTFile>, target: string) {
    const oldPath = file.path;
    const nextPath = obsidianMock.normalizePath(target);
    if (nextPath === this.failNextRenameTarget) {
      this.failNextRenameTarget = "";
      throw new Error(`Simulated rename failure: ${nextPath}`);
    }
    if (this.entries.has(nextPath)) throw new Error(`Already exists: ${nextPath}`);
    this.entries.delete(oldPath);
    file.setPath(nextPath);
    this.entries.set(nextPath, file);
  }
}

function createService(readableForNewObjectives = false) {
  const vault = new MockVault();
  const app = {
    vault,
    fileManager: {
      renameFile: async (file: InstanceType<typeof obsidianMock.MockTFile> | InstanceType<typeof obsidianMock.MockTFolder>, target: string) => {
        vault.linkAwareRenames.push({from: file.path, to: target});
        return file instanceof obsidianMock.MockTFolder ? vault.rename(file, target) : vault.renameFile(file, target);
      }
    }
  };
  const settings = {
    activeRoot: "08 Tasks/Workspaces",
    inboxRoot: "08 Tasks/Inbox",
    archiveRoot: "08 Tasks/Archive",
    projectRoot: "08 Tasks/Projects",
    projectArchiveRoot: "08 Tasks/Project Archive"
  };
  return {
    vault, app, settings,
    service: new TaskWorkspaceService(app as never, () => settings as never, readableForNewObjectives)
  };
}

describe("Workspace refresh scope", () => {
  it("ignores unrelated files while accepting new objective records and roster changes", () => {
    const { service } = createService();
    expect(service.affectsWorkspace("Wiki/Ordinary note.md")).toBe(false);
    expect(service.affectsWorkspace("03 Areas/Fiscal/Statement.pdf")).toBe(false);
    expect(service.affectsWorkspace("08 Tasks/Inbox-old/Notes.md")).toBe(false);
    expect(service.affectsWorkspace("08 Tasks/Inbox/Files/New/task.md")).toBe(true);
    expect(service.affectsWorkspace("03 Areas/Fiscal/Fiscal Tasks/New/task.md")).toBe(true);
    expect(service.affectsWorkspace("05 People/Agenda Items/_roster.json")).toBe(true);
  });

  it("keeps relocated updates, attachments, parent moves, and external references fresh", async () => {
    const { service, vault } = createService(); await service.initialize();
    const task = await service.createTask({ title: "Scoped refresh" });
    await vault.createFolder("02 Programs/Basic-Needs");
    await service.relocateTask(task.record.task_id, "02 Programs/Basic-Needs");
    const moved = service.getById(task.record.task_id);
    expect(service.affectsWorkspace(moved.updatesFile!.path)).toBe(true);
    expect(service.affectsWorkspace(`${moved.folderPath}/Files/Subtasks/Review/New.pdf`)).toBe(true);
    expect(service.affectsWorkspace("02 Programs/Basic-Needs")).toBe(true);
    expect(service.affectsWorkspace(`${moved.folderPath}-other/notes.md`)).toBe(false);
    moved.record.related_files.push("Wiki/External reference.md");
    expect(service.affectsWorkspace("Wiki/External reference.md")).toBe(true);
    expect(service.affectsWorkspace("Wiki/Unrelated.md")).toBe(false);
  });
});

describe("Live voice writes to authoritative task Markdown", () => {
  it("creates one editable Start Here note on demand and retains it through relocation", async () => {
    const { service, vault } = createService();
    await service.initialize();
    const task = await service.createTask({ title: "Brief objective" });
    const id = task.record.task_id;
    expect(service.startHereFile(id)).toBeNull();
    const [first, second] = await Promise.all([service.ensureStartHereNote(id), service.ensureStartHereNote(id)]);
    expect(first.path).toBe(second.path);
    const body = await vault.read(first as never);
    expect(body).toContain("## Outcome");
    expect(body).toContain("## Open questions / waiting");
    expect(body).toContain("## Next action");
    expect(body).toContain("## Current status");
    expect(body).toContain("## Key files");
    await vault.createFolder("02 Programs/Basic-Needs");
    await service.relocateTask(id, "02 Programs/Basic-Needs");
    const moved = service.startHereFile(id)!;
    expect(moved.path).toContain("02 Programs/Basic-Needs");
    expect(await service.ensureStartHereNote(id)).toBe(moved);
  });

  it("creates a voice action under an exact parent with persisted fields and attachment folder", async () => {
    const {service,vault}=createService();await service.initialize();
    const parent=await service.createTask({title:"Work Study"});
    const other=await service.createTask({title:"Work Study follow-up"});
    const changed=vi.fn();let active=true;
    const tools=new LiveTaskTools(service,()=>({activeRoot:"08 Tasks/Workspaces",inboxRoot:"08 Tasks/Inbox",projectRoot:"08 Tasks/Projects"}) as never,changed,()=>active);
    const read=()=>tools.execute("read_task",JSON.stringify({task_id:parent.record.task_id}),"read") as Promise<any>;
    let current=await read();
    const args={task_id:parent.record.task_id,expected_revision:current.revision,title:"Review invoices",notes:"Check the supporting receipts",due:"2026-09-20",status:"waiting"};
    await expect(tools.execute("create_action",JSON.stringify({...args,expected_revision:"stale"}),"stale")).rejects.toThrow("changed since");
    const result=await tools.execute("create_action",JSON.stringify(args),"create-action") as any;
    expect(result.saved).toBe(true);expect(result.parent.task_id).toBe(parent.record.task_id);
    expect(result.action).toMatchObject({title:args.title,notes:args.notes,due:args.due,status:"waiting"});
    expect(service.getById(other.record.task_id).record.subtasks).toEqual([]);
    const stored=parseTaskMarkdown(await vault.read(service.getById(parent.record.task_id).taskFile as never));
    expect(stored.record.subtasks).toEqual([result.action]);
    expect(await vault.adapter.stat(service.subtaskFolder(parent.record.task_id,result.action.id))).toEqual({type:"folder"});
    current=await read();expect(current.actions[0].id).toBe(result.action.id);
    const duplicate=await tools.execute("create_action",JSON.stringify({...args,expected_revision:current.revision}),"duplicate") as any;
    expect(duplicate.error).toContain("already has");expect(changed).toHaveBeenCalledTimes(1);
    active=false;await expect(tools.execute("create_action",JSON.stringify(args),"cancelled")).rejects.toThrow("ended");
    active=true;await service.changeStatus(parent.record.task_id,"archived");current=await read();
    await expect(tools.execute("create_action",JSON.stringify({...args,expected_revision:current.revision,title:"Another"}),"completed")).resolves.toMatchObject({saved:true});
  });

  it.each(["03 Areas/Admin-leadership", "02 Programs/Example"])(
    "persists a voice-created action after relocating its objective to %s", async (destination) => {
      const { service, vault } = createService();
      await service.initialize();
      const parent = await service.createTask({ title: "Review evaluation" });
      const sibling = await service.createTask({ title: "Review evaluation follow-up" });
      await service.createRelatedNote(parent.record.task_id, "Supporting note", "Leave this content unchanged.");
      await vault.createFolder(destination);
      const moved = await service.relocateTask(parent.record.task_id, destination);
      const pathBefore = moved.taskFile.path;
      const tools = new LiveTaskTools(service, () => settings as never, vi.fn(), () => true);
      const read = await tools.execute("read_task", JSON.stringify({ task_id: parent.record.task_id }), "read") as any;
      const result = await tools.execute("create_action", JSON.stringify({ task_id: parent.record.task_id,
        expected_revision: read.revision, title: "Prepare checklist", notes: "Use the current template",
        due: "2026-12-01", status: "do-soon" }), "relocated-action") as any;
      expect(result).toMatchObject({ saved: true, parent: { task_id: parent.record.task_id } });
      const saved = service.getById(parent.record.task_id);
      expect(saved.taskFile.path).toBe(pathBefore);
      const document = parseTaskMarkdown(await vault.read(saved.taskFile as never));
      expect(document.record.subtasks).toEqual([result.action]);
      expect(result.action).toMatchObject({ title: "Prepare checklist", notes: "Use the current template", due: "2026-12-01", status: "do-soon" });
      expect(await vault.adapter.stat(`${saved.folderPath}/Files/${result.action.attachment_folder}`)).toEqual({ type: "folder" });
      const supporting = vault.getAbstractFileByPath(`${saved.folderPath}/Files/Supporting note.md`);
      expect(await vault.read(supporting as never)).toContain("Leave this content unchanged.");
      expect(service.getById(sibling.record.task_id).record.subtasks).toEqual([]);
    }
  );

  it.each([["03 Areas/Example", "task.md"], ["02 Programs/Example", "task.md"], ["03 Areas/Example", "Task.md"]])(
    "persists a voice-created action in the older split relocation layout at %s with %s", async (root, filename) => {
      const { service, vault } = createService();
      await service.initialize();
      const record = createTaskRecord({ title: "Review evaluation", status: "do-first" });
      const taskPath = `${root}/Tasks/Review evaluation/${filename}`;
      const updatesPath = `${root}/Updates/Review evaluation/updates.md`;
      await vault.create(taskPath, renderTaskMarkdown(record));
      await vault.create(updatesPath, renderUpdatesMarkdown());
      await service.refresh();
      const tools = new LiveTaskTools(service, () => settings as never, vi.fn(), () => true);
      const read = await tools.execute("read_task", JSON.stringify({ task_id: record.task_id }), "read") as any;
      const result = await tools.execute("create_action", JSON.stringify({ task_id: record.task_id,
        expected_revision: read.revision, title: "Prepare checklist", notes: "", due: "", status: "do-soon" }), "split-action") as any;
      expect(result.saved).toBe(true);
      const saved = service.getById(record.task_id);
      expect(saved.taskFile.path).toBe(taskPath);
      expect(saved.updatesFile?.path).toBe(updatesPath);
      expect(parseTaskMarkdown(await vault.read(saved.taskFile as never)).record.subtasks).toEqual([result.action]);
      expect(await vault.adapter.stat(`${root}/Files/Review evaluation/${result.action.attachment_folder}`)).toEqual({ type: "folder" });
    }
  );

  it("searches all indexed notes, updates and nested actions with ranked non-phrase matching", async () => {
    const {service}=createService();await service.initialize();
    const task=await service.createTask({title:"Late folder item",details:"Student enrollment budget planning"});
    await service.addSubtask(task.record.task_id,"Staffing review",{notes:"Counselor schedules"});
    await service.appendUpdate(task.record.task_id,{text:"Quarterly grant renewal",actor:"Test"});
    const coverage=vi.fn();const tools=new LiveTaskTools(service,()=>({}) as never,vi.fn(),()=>true,coverage);
    for(const query of ["budget student","counselor schedules","grant quarterly"]){
      const result=await tools.execute("find_tasks",JSON.stringify({query,status:"",offset:0}),"search") as any;
      expect(result.tasks[0].task_id).toBe(task.record.task_id);expect(result.scanned_tasks).toBe(1);expect(result.search_complete).toBe(true);
    }
    expect(coverage).toHaveBeenCalled();
  });

  const settings = { activeRoot: "08 Tasks/Workspaces", inboxRoot: "08 Tasks/Inbox", projectRoot: "08 Tasks/Projects" };
  it("creates, updates due date, appends an update, and completes the same task with persisted data", async () => {
    const { service, vault } = createService(); await service.initialize();
    const saved = vi.fn(); const tools = new LiveTaskTools(service, () => settings as never, saved, () => true);
    const result = await tools.execute("create_task", JSON.stringify({ title: "Voice fixture", details: "Test only", status: "do-first", due: "2026-09-15" }), "create-1") as any;
    let task = result.task;
    for (const [operation, value] of [["due", "2026-09-20"], ["update", "Reviewed the draft"], ["status", "completed"]]) {
      const result = await tools.execute("change_task", JSON.stringify({ task_id: task.task_id, expected_revision: task.revision, operation, value }), operation) as any;
      expect(result.saved).toBe(true); task = result.task;
    }
    const indexed = service.getById(task.task_id);
    const markdown = parseTaskMarkdown(await vault.read(indexed.taskFile as never));
    expect(markdown.record.status).toBe("completed"); expect(markdown.record.due).toBe("2026-09-20");
    expect(markdown.record.task_id).toBe(task.task_id);
    expect(await vault.read(indexed.updatesFile as never)).toContain("Reviewed the draft");
    expect(saved).toHaveBeenCalledTimes(4);
  });
  it("rejects stale revisions, invalid dates, archive, unknown IDs, and cancelled writes", async () => {
    const { service } = createService(); await service.initialize();
    const task = await service.createTask({ title: "Original" });
    let active = true;
    const tools = new LiveTaskTools(service, () => settings as never, vi.fn(), () => active);
    const read = await tools.execute("read_task", JSON.stringify({ task_id: task.record.task_id }), "read") as any;
    const change = (operation: string, value: string, rev = read.revision) => tools.execute("change_task", JSON.stringify({ task_id: task.record.task_id, expected_revision: rev, operation, value }), "change");
    await expect(change("due", "2026-02-30")).rejects.toThrow("valid due date");
    await expect(change("status", "archived")).rejects.toThrow("cannot archive");
    await expect(change("rename", "Changed", "stale")).rejects.toThrow("changed since");
    await expect(tools.execute("read_task", '{"task_id":"missing"}', "read2")).rejects.toThrow("No task");
    active = false; await expect(change("update", "Should not save")).rejects.toThrow("ended");
    expect(service.getById(task.record.task_id).record.title).toBe("Original");
  });
  it("returns ambiguous candidates, avoids duplicate creation, and rejects writes outside configured roots", async () => {
    const { service } = createService(); await service.initialize();
    const a = await service.createTask({ title: "Budget review" });
    await service.createTask({ title: "Budget review" });
    const tools = new LiveTaskTools(service, () => settings as never, vi.fn(), () => true);
    const matches = await tools.execute("find_tasks", '{"query":"Budget review","status":"","offset":0}', "search") as any;
    expect(matches.tasks).toHaveLength(2);
    const duplicate = await tools.execute("create_task", '{"title":"Budget review","details":"","due":"","status":"do-first"}', "create") as any;
    expect(duplicate.error).toContain("already exists"); expect(service.list()).toHaveLength(2);
    const blocked = new LiveTaskTools(service, () => ({ activeRoot: "Other", inboxRoot: "Other", projectRoot: "Other" }) as never, vi.fn(), () => true);
    await expect(blocked.execute("change_task", JSON.stringify({ task_id: a.record.task_id, expected_revision: matches.tasks.find((t: any) => t.task_id === a.record.task_id).revision, operation: "update", value: "blocked" }), "write")).rejects.toThrow("outside");
  });
});

describe("TaskWorkspaceService project-centered moves", () => {
  it("persists action order by ID while keeping fields, attachments and sibling objectives intact", async () => {
    const { service, vault } = createService(); await service.initialize();
    const parent = await service.createTask({ title: "Ordered objective", status: "do-first" });
    const other = await service.createTask({ title: "Unchanged objective", status: "do-first" });
    const id = parent.record.task_id;
    const a = await service.addSubtask(id, "Same title", { notes: "Preserve me", due: "2026-09-25", status: "waiting" });
    const b = await service.addSubtask(id, "Same title");
    const c = await service.addSubtask(id, "Last action");
    const folder = service.subtaskFolder(id, a.id);
    await vault.create(`${folder}/Evidence.md`, "Keep attachment");
    await service.moveSubtask(id, b.id, "up"); await service.refresh();
    expect(service.getById(id).record.subtasks).toEqual([b, a, c]);
    await service.moveSubtask(id, b.id, "up");
    expect(service.getById(id).record.subtasks).toEqual([b, a, c]);
    await service.moveSubtask(id, a.id, "down"); await service.refresh();
    expect(service.getById(id).record.subtasks).toEqual([b, c, a]);
    expect(service.subtaskFolder(id, a.id)).toBe(folder);
    expect(service.subtaskFiles(id, a.id).map(f => f.path)).toEqual([`${folder}/Evidence.md`]);
    expect(service.getById(other.record.task_id).record.subtasks).toEqual([]);
    await expect(service.moveSubtask(id, "missing", "up")).rejects.toThrow("Action not found");
    expect(service.getById(id).record.subtasks).toEqual([b, c, a]);
    await service.changeStatus(id, "archived");
    await expect(service.moveSubtask(id, a.id, "up")).resolves.toBeUndefined();
  });

  it("reorders visible action slots atomically, preserving hidden actions, custom YAML, and attachments", async () => {
    const { service, vault } = createService(); await service.initialize();
    const parent = await service.createTask({ title: "Reorder Objective", status: "do-first" });
    const id = parent.record.task_id;
    const a = await service.addSubtask(id, "Identical title", { due: "2026-12-07", notes: "Note A" });
    const hidden = await service.addSubtask(id, "Hidden", { status: "delegate" });
    const b = await service.addSubtask(id, "Identical title", { status: "waiting" });
    const c = await service.addSubtask(id, "Other");
    const order = [a.id, hidden.id, b.id, c.id];
    const fresh = service.getById(id);
    const path = fresh.taskFile.path;
    const folder = service.subtaskFolder(id, a.id);
    await vault.create(`${folder}/Existing.md`, "Untouched file");
    await vault.process(fresh.taskFile as never, text => text.replace("    notes: Note A", "    notes: Note A\n    custom_action_label: keep # keep comment"));
    expect(await vault.read(fresh.taskFile as never)).toContain("custom_action_label");
    await service.reorderChecklistActions(id, path, order, [c.id, a.id, b.id]);
    expect(service.getById(id).record.subtasks).toEqual([c, hidden, a, b]);
    const saved = await vault.read(fresh.taskFile as never);
    expect(saved).toContain("custom_action_label: keep # keep comment");
    expect(service.subtaskFolder(id, a.id)).toBe(folder);
    expect(service.subtaskFiles(id, a.id).map(f=>f.path)).toEqual([`${folder}/Existing.md`]);
    await expect(service.reorderChecklistActions(id, path, order, [a.id, c.id, b.id])).rejects.toThrow("checklist changed");
    await expect(service.reorderChecklistActions(id, path, [c.id, hidden.id, a.id, b.id], [a.id, "missing"])).rejects.toThrow("checklist changed");
    await expect(service.reorderChecklistActions(id, path+"-old", [c.id, hidden.id, a.id, b.id], [a.id, b.id])).rejects.toThrow("checklist changed");
    expect(await vault.read(fresh.taskFile as never)).toBe(saved);
  });

  it("captures a complete action under the exact objective with a ready attachment folder", async () => {
    const { service, vault } = createService();
    await service.initialize();
    const parent = await service.createTask({ title: "Action capture objective", status: "do-first" });
    const other = await service.createTask({ title: "Other objective", status: "do-first" });
    const action = await service.addSubtask(parent.record.task_id, "Review proposal", { status: "waiting", due: "2026-09-20", notes: "Ask for the revised budget." });
    await service.refresh();
    const stored = service.getById(parent.record.task_id);
    expect(stored.record.subtasks).toEqual([action]);
    expect(action).toMatchObject({ status: "waiting", due: "2026-09-20", notes: "Ask for the revised budget.", completed: false });
    expect(await vault.adapter.stat(service.subtaskFolder(parent.record.task_id, action.id))).toEqual({ type: "folder" });
    expect(service.getById(other.record.task_id).record.subtasks).toEqual([]);
    expect(await vault.read(stored.taskFile as never)).toContain("task_id:");
    await expect(service.addSubtask(parent.record.task_id, "  ")).rejects.toThrow("Enter an action title");
    await service.changeStatus(parent.record.task_id, "archived");
    await expect(service.addSubtask(parent.record.task_id, "Allowed completed action")).resolves.toMatchObject({title:"Allowed completed action"});
  });
  it("sets or clears one action deadline atomically and preserves the parent and sibling", async () => {
    const { service } = createService();
    await service.initialize();
    const parent = await service.createTask({ title: "Voice deadline fixture", due: "2026-12-28", status: "do-first" });
    const id = parent.record.task_id;
    const first = await service.addSubtask(id, "First action", { status: "waiting", due: "2026-12-07", notes: "Keep these notes" });
    const other = await service.addSubtask(id, "Other action", { due: "2026-12-09" });
    const observed = service.getById(id);
    const result = await service.setActionDueFromVoice(observed, first, "2026-12-11", () => true);
    expect(result.action).toEqual({ ...first, due: "2026-12-11" });
    expect(result.parent.record.due).toBe("2026-12-28");
    expect(result.parent.record.subtasks).toEqual([result.action, other]);
    await expect(service.setActionDueFromVoice(observed, first, "2026-12-15", () => true)).rejects.toThrow(/changed/);
    await expect(service.setActionDueFromVoice(result.parent, result.action, "", () => false)).rejects.toThrow(/session has ended/);
    const cleared = await service.setActionDueFromVoice(result.parent, result.action, "", () => true);
    expect(cleared.action).toEqual({ ...first, due: "" });
    expect(cleared.parent.record.due).toBe("2026-12-28");
  });

  it("keeps subtask destinations and captured emails through parent rename, relocation and archive/reopen", async () => {
    const { service, vault } = createService();
    await service.initialize();
    const parent = await service.createTask({ title: "Subtask parent", status: "do-first" });
    const id = parent.record.task_id;
    const sub = await service.addSubtask(id, "Review email");
    const firstPath = service.subtaskFolder(id, sub.id);
    await vault.create(`${firstPath}/Email.md`, "Captured email");
    await service.refresh();
    await service.updateSubtask(id, sub.id, { status: "completed", due: "2026-09-20" });
    await service.renameTask(id, "Renamed parent");
    expect(service.subtaskFiles(id, sub.id)).toHaveLength(1);
    expect(service.subtaskFolder(id, sub.id)).not.toBe(firstPath);
    await vault.createFolder("02 Programs/Test");
    await service.relocateTask(id, "02 Programs/Test");
    expect(service.subtaskFolder(id, sub.id)).toContain("02 Programs/Test/");
    expect(service.subtaskFiles(id, sub.id)[0].name).toBe("Email.md");
    await service.changeStatus(id, "archived");
    expect(service.subtaskFiles(id, sub.id)).toHaveLength(1);
    await service.changeStatus(id, "do-first");
    expect(service.subtaskFiles(id, sub.id)).toHaveLength(1);
    expect(service.getById(id).record.subtasks[0]).toMatchObject({ completed: true, due: "2026-09-20" });
  });

  it("converts existing work with files and history, then promotes it without stranding attachments", async () => {
    const { service, vault } = createService();
    await service.initialize();
    const parent = await service.createTask({ title: "Parent" });
    const source = await service.createTask({ title: "Existing work", details: "Keep the context", due: "2026-09-19", status: "waiting" });
    await service.addSubtask(parent.record.task_id, "Other action");
    await service.createRelatedNote(source.record.task_id, "Email", "Keep the email");
    await service.appendUpdate(source.record.task_id, { actor: "Franklin", text: "Approval requested" });
    await service.convertTaskToSubtask(source.record.task_id, parent.record.task_id);
    const sub = service.getById(parent.record.task_id).record.subtasks.find((item) => item.source_task_id === source.record.task_id)!;
    expect(sub.notes).toContain("Keep the context");
    expect(sub.history).toContain("Approval requested");
    expect(sub.status).toBe("waiting");
    expect(service.getById(source.record.task_id).record.status).toBe(source.record.status);
    expect(service.subtaskFiles(parent.record.task_id, sub.id)).toHaveLength(1);
    const promoted = await service.promoteSubtask(parent.record.task_id, sub.id);
    expect(promoted.record).toMatchObject({ status: "waiting", due: "2026-09-19" });
    expect(promoted.relatedFiles.some((file) => file.file.name === "Email.md")).toBe(true);
    expect(service.getById(parent.record.task_id).record.subtasks).toHaveLength(1);
    expect(await vault.read(promoted.updatesFile as never)).toContain("Approval requested");
  });

  it("moves a previously converted action with its history, files and references instead of duplicating it", async () => {
    const { service, vault } = createService(); await service.initialize();
    const previous = await service.createTask({ title: "Previous parent" });
    const parent = await service.createTask({ title: "New parent" });
    const source = await service.createTask({ title: "Existing converted source" });
    const action = await service.addSubtask(previous.record.task_id, source.record.title, { status: "waiting", due: "2026-10-25", notes: "Retain action edits" });
    const previousDocument = parseTaskMarkdown(await vault.read(previous.taskFile as never));
    await vault.modify(previous.taskFile as never, renderTaskMarkdown(updateTaskFields(previousDocument.record, {
      subtasks: [{ ...action, source_task_id: source.record.task_id, history: "Original update history" }]
    }), previousDocument.body));
    const from = service.subtaskFolder(previous.record.task_id, action.id);
    const evidence = await vault.create(`${from}/Email.md`, "Keep the email");
    const sourceDocument = parseTaskMarkdown(await vault.read(source.taskFile as never));
    await vault.modify(source.taskFile as never, renderTaskMarkdown(updateTaskFields(sourceDocument.record, { related_files: [evidence.path] }), sourceDocument.body));
    // An existing action directory must survive, even when the title matches.
    const sibling = await service.addSubtask(parent.record.task_id, action.title);
    await vault.create(`${service.subtaskFolder(parent.record.task_id, sibling.id)}/Other.md`, "Keep sibling");
    await service.refresh();
    await service.convertTaskToSubtask(source.record.task_id, parent.record.task_id);
    const stored = service.getById(parent.record.task_id).record.subtasks;
    expect(stored).toHaveLength(2);
    expect(stored[1]).toMatchObject({ ...action, source_task_id: source.record.task_id, history: "Original update history", attachment_folder: `Subtasks/${action.title} (2)` });
    expect(service.getById(previous.record.task_id).record.subtasks).toEqual([]);
    expect(service.subtaskFiles(parent.record.task_id, action.id).map((file) => file.name)).toEqual(["Email.md"]);
    expect(service.getById(source.record.task_id).record.status).toBe(source.record.status);
    expect(service.getById(source.record.task_id).record.related_files).toContain(`${service.subtaskFolder(parent.record.task_id, action.id)}/Email.md`);
    expect(service.subtaskFiles(parent.record.task_id, sibling.id).map((file) => file.name)).toEqual(["Other.md"]);
  });

  it("marks a remaining standalone copy converted when its action is already in the selected parent", async () => {
    const { service, vault } = createService(); await service.initialize();
    const parent = await service.createTask({ title: "Existing parent" });
    const source = await service.createTask({ title: "Remaining standalone copy" });
    const action = await service.addSubtask(parent.record.task_id, source.record.title);
    const document = parseTaskMarkdown(await vault.read(parent.taskFile as never));
    await vault.modify(parent.taskFile as never, renderTaskMarkdown(updateTaskFields(document.record, {
      subtasks: [{ ...action, source_task_id: source.record.task_id }]
    }), document.body));
    await service.refresh();
    await service.convertTaskToSubtask(source.record.task_id, parent.record.task_id);
    expect(service.getById(parent.record.task_id).record.subtasks).toHaveLength(1);
    expect(service.getById(source.record.task_id).record.status).toBe(source.record.status);
  });

  it("restores both parents, attachments and references when archiving after an action move fails", async () => {
    const { service, vault } = createService(); await service.initialize();
    const previous = await service.createTask({ title: "Move rollback previous" });
    const parent = await service.createTask({ title: "Move rollback target" });
    const source = await service.createTask({ title: "Move rollback source" });
    const action = await service.addSubtask(previous.record.task_id, source.record.title);
    const document = parseTaskMarkdown(await vault.read(previous.taskFile as never));
    await vault.modify(previous.taskFile as never, renderTaskMarkdown(updateTaskFields(document.record, {
      subtasks: [{ ...action, source_task_id: source.record.task_id }]
    }), document.body));
    const original = `${service.subtaskFolder(previous.record.task_id, action.id)}/Evidence.md`;
    await vault.create(original, "Keep evidence");
    await service.refresh();
    const before = await vault.read(previous.taskFile as never);
    vault.failNextWriteTarget = source.taskFile.path;
    await expect(service.convertTaskToSubtask(source.record.task_id, parent.record.task_id)).rejects.toThrow();
    expect(await vault.read(previous.taskFile as never)).toBe(before);
    expect(service.getById(parent.record.task_id).record.subtasks).toEqual([]);
    expect(service.getById(source.record.task_id).archived).toBe(false);
    expect(vault.getAbstractFileByPath(original)).not.toBeNull();
  });

  it("blocks ambiguous converted actions without moving either copy", async () => {
    const { service, vault } = createService(); await service.initialize();
    const source = await service.createTask({ title: "Ambiguous source" });
    const parent = await service.createTask({ title: "Ambiguous target" });
    for (const title of ["First existing parent", "Second existing parent"]) {
      const existing = await service.createTask({ title });
      const action = await service.addSubtask(existing.record.task_id, source.record.title);
      const document = parseTaskMarkdown(await vault.read(existing.taskFile as never));
      await vault.modify(existing.taskFile as never, renderTaskMarkdown(updateTaskFields(document.record, { subtasks: [{ ...action, source_task_id: source.record.task_id }] }), document.body));
    }
    await service.refresh();
    await expect(service.convertTaskToSubtask(source.record.task_id, parent.record.task_id)).rejects.toThrow("multiple actions");
    expect(service.getById(parent.record.task_id).record.subtasks).toEqual([]);
    expect(service.getById(source.record.task_id).archived).toBe(false);
  });

  it("rolls conversion back if writing the original fails", async () => {
    const { service, vault } = createService();
    await service.initialize();
    const parent = await service.createTask({ title: "Rollback parent" });
    const source = await service.createTask({ title: "Rollback source" });
    const file = await service.createRelatedNote(source.record.task_id, "Evidence", "Keep me");
    const original = file.path;
    vault.failNextWriteTarget = source.taskFile.path;
    await expect(service.convertTaskToSubtask(source.record.task_id, parent.record.task_id)).rejects.toThrow();
    expect(service.getById(parent.record.task_id).record.subtasks).toHaveLength(0);
    expect(service.getById(source.record.task_id).archived).toBe(false);
    expect(vault.getAbstractFileByPath(original)).not.toBeNull();
  });

  it("shows blank legacy action folders as empty and safely provisions a unique folder on demand", async () => {
    const { service, vault } = createService();
    await service.initialize();
    const parent = await service.createTask({ title: "Legacy checklist" });
    const id = parent.record.task_id;
    const legacy = await service.addSubtask(id, "Existing title", { status: "waiting", notes: "Keep these notes" });
    const oldFolder = service.subtaskFolder(id, legacy.id);
    await vault.create(`${oldFolder}/Unassigned.md`, "Leave this untouched");
    const text = (await vault.read(parent.taskFile as never))
      .replace(/attachment_folder: Subtasks\/Existing title/, 'attachment_folder: ""');
    await vault.modify(parent.taskFile as never, text);
    await service.refresh();
    expect(service.subtaskFiles(id, legacy.id)).toEqual([]);
    expect(await vault.read(parent.taskFile as never)).toBe(text);
    const [path, same] = await Promise.all([service.ensureSubtaskFolder(id, legacy.id), service.ensureSubtaskFolder(id, legacy.id)]);
    expect(same).toBe(path);
    expect(path).toBe(oldFolder + " (2)");
    const file = await service.addSubtaskNote(id, legacy.id, "Evidence", "Attached successfully");
    expect(service.subtaskFiles(id, legacy.id).map((f) => f.path)).toEqual([file.path]);
    expect(await vault.read(vault.getAbstractFileByPath(`${oldFolder}/Unassigned.md`) as never)).toBe("Leave this untouched");
    expect(service.getById(id).record.subtasks[0]).toMatchObject({ id: legacy.id, status: "waiting", notes: "Keep these notes" });
  });

  it("rejects self-conversion and unsafe paths, and gives duplicate subtask titles separate destinations", async () => {
    const { service } = createService();
    await service.initialize();
    const parent = await service.createTask({ title: "Guard parent" });
    await expect(service.convertTaskToSubtask(parent.record.task_id, parent.record.task_id)).rejects.toThrow("own parent");
    const one = await service.addSubtask(parent.record.task_id, "Step");
    const two = await service.addSubtask(parent.record.task_id, "Step");
    expect(one.attachment_folder).not.toBe(two.attachment_folder);
    service.getById(parent.record.task_id).record.subtasks[0].attachment_folder = "../escape";
    expect(() => service.subtaskFolder(parent.record.task_id, one.id)).toThrow("Invalid subtask");
  });

  it("restores subtask attachments and removes the new task when promotion fails", async () => {
    const { service, vault } = createService();
    await service.initialize();
    const parent = await service.createTask({ title: "Promotion rollback" });
    const sub = await service.addSubtask(parent.record.task_id, "Promoted action");
    const original = `${service.subtaskFolder(parent.record.task_id, sub.id)}/Evidence.md`;
    await vault.create(original, "Preserve evidence");
    vault.failNextWriteTarget = parent.taskFile.path;
    await expect(service.promoteSubtask(parent.record.task_id, sub.id)).rejects.toThrow();
    expect(service.getById(parent.record.task_id).record.subtasks).toHaveLength(1);
    expect(vault.getAbstractFileByPath(original)).not.toBeNull();
    expect(service.list().filter((task) => task.record.title === "Promoted action")).toHaveLength(0);
  });
  it("archives a confirmed task and preserves its project tag and identity", async () => {
    const { service, vault } = createService();
    await service.initialize();
    const task = await service.createTask({
      taskId: "tsk_confirmed_archive",
      title: "Archive after confirmation",
      status: "do-first",
      project: "Basic Needs Expansion"
    });

    const archived = await service.changeStatus(task.record.task_id, "archived");

    expect(archived).toMatchObject({
      archived: false,
      record: {
        task_id: "tsk_confirmed_archive",
        title: "Archive after confirmation",
        status: "completed",
        project: "Basic Needs Expansion"
      }
    });
    expect(archived.record.tags).toContain("project/Basic_Needs_Expansion");
    expect(archived.taskFile.path).toBe("08 Tasks/Inbox/Tasks/Archive after confirmation/task.md");
    expect(vault.getAbstractFileByPath("08 Tasks/Inbox/Tasks/Archive after confirmation/task.md")).not.toBeNull();
    for (const collection of ["Tasks", "Updates", "Files"]) {
      expect(vault.getAbstractFileByPath(`08 Tasks/Inbox/${collection}/Archive after confirmation`)).not.toBeNull();
      expect(vault.getAbstractFileByPath(`08 Tasks/Inbox/${collection}`)).not.toBeNull();
    }
  });

  it("archives a relocated objective in place with its empty folders and neighboring files", async () => {
    const { service, vault } = createService();
    await service.initialize();
    await vault.createFolder("03 Areas");
    await vault.createFolder("03 Areas/Career");
    const task = await service.createTask({ taskId: "tsk_cleanup_bundle", title: "Cleanup bundle" });
    const relocated = await service.relocateTask(task.record.task_id, "03 Areas/Career");
    const source = relocated.folderPath;
    await vault.createFolder(`${source}/Files/Empty`);
    await vault.create(`${source}/Files/evidence.md`, "Keep archived evidence");
    await vault.create("03 Areas/Career/Career Tasks/neighbor.md", "Keep neighbor");
    await service.refresh();

    const archived = await service.changeStatus(task.record.task_id, "archived");

    expect(vault.getAbstractFileByPath(source)).not.toBeNull();
    expect(vault.getAbstractFileByPath("03 Areas/Career/Career Tasks")).not.toBeNull();
    expect(vault.getAbstractFileByPath("03 Areas/Career/Career Tasks/neighbor.md")).not.toBeNull();
    const evidence = vault.getAbstractFileByPath(`${source}/Files/evidence.md`);
    expect(evidence).toBeInstanceOf(obsidianMock.MockTFile);
    expect(await vault.read(evidence as InstanceType<typeof obsidianMock.MockTFile>)).toContain("Keep archived evidence");
    expect(archived.archived).toBe(false);
      expect(archived.record.status).toBe("completed");
  });

  it("preserves source folders with remaining notes and hidden files", async () => {
    const { service, vault } = createService();
    await service.initialize();
    const task = await service.createTask({ taskId: "tsk_cleanup_keep", title: "Keep leftovers" });
    const taskRoot = "08 Tasks/Inbox/Tasks/Keep leftovers";
    const updatesRoot = "08 Tasks/Inbox/Updates/Keep leftovers";
    await vault.create(`${taskRoot}/personal.md`, "Do not remove");
    vault.hiddenFiles.add(`${updatesRoot}/.hidden`);
    const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const archived = await service.changeStatus(task.record.task_id, "archived");
      expect(archived.archived).toBe(false);
      expect(archived.record.status).toBe("completed");
      expect(vault.getAbstractFileByPath(`${taskRoot}/personal.md`)).not.toBeNull();
      expect(vault.getAbstractFileByPath(taskRoot)).not.toBeNull();
      expect(vault.getAbstractFileByPath(updatesRoot)).not.toBeNull();
      expect(vault.hiddenFiles.has(`${updatesRoot}/.hidden`)).toBe(true);
    } finally { warning.mockRestore(); }
  });

  it("rolls history back when an archive record write fails", async () => {
    const { service, vault } = createService();
    await service.initialize();
    const task = await service.createTask({ taskId: "tsk_cleanup_rollback", title: "Failed archive" });
    const originalTaskPath = task.taskFile.path;
    const originalUpdatesPath = task.updatesFile!.path;
    vault.failNextWriteTarget = originalTaskPath;

    await expect(service.changeStatus(task.record.task_id, "archived")).rejects.toThrow();

    expect(vault.getAbstractFileByPath(originalTaskPath)).not.toBeNull();
    expect(vault.getAbstractFileByPath(originalUpdatesPath)).not.toBeNull();
    expect(parseTaskMarkdown(await vault.read(task.taskFile as never)).record.status).not.toBe("archived");
    for (const collection of ["Tasks", "Updates", "Files"]) {
      expect(vault.getAbstractFileByPath(`08 Tasks/Inbox/${collection}/Failed archive`)).not.toBeNull();
    }
  });

  it("keeps a successful archive when an empty source folder cannot be removed", async () => {
    const { service, vault } = createService();
    await service.initialize();
    const task = await service.createTask({ taskId: "tsk_cleanup_locked", title: "Locked source" });
    vault.failRemovePath = "08 Tasks/Inbox/Tasks/Locked source";
    const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const archived = await service.changeStatus(task.record.task_id, "archived");
      expect(archived.archived).toBe(false);
      expect(archived.record.status).toBe("completed");
      expect(vault.getAbstractFileByPath(vault.failRemovePath)).not.toBeNull();
      expect(vault.getAbstractFileByPath("08 Tasks/Inbox/Updates/Locked source")).not.toBeNull();
    } finally { warning.mockRestore(); }
  });

  it("discovers files stored in the task-specific Files folder without requiring metadata backfill", async () => {
    const { service, vault } = createService();
    await service.initialize();
    const task = await service.createTask({
      taskId: "tsk_discover_related_files",
      title: "Review support packet",
      status: "do-first"
    });
    await vault.create(
      "08 Tasks/Inbox/Files/Review support packet/Supporting note.md",
      "# Supporting note\n\nKeep this visible on the task.\n"
    );

    await service.refresh();

    expect(service.getById(task.record.task_id).record.related_files).toEqual([]);
    expect(service.getById(task.record.task_id).relatedFiles.map((related) => related.file.path))
      .toEqual(["08 Tasks/Inbox/Files/Review support packet/Supporting note.md"]);
  });

  it("separates objective files from each action's files while preserving explicit external links", async () => {
    const { service, vault } = createService();
    await service.initialize();
    const task = await service.createTask({
      taskId: "tsk_owned_file_sets",
      title: "Keep attachment ownership",
      status: "do-first"
    });
    const first = await service.addSubtask(task.record.task_id, "First action");
    const second = await service.addSubtask(task.record.task_id, "Second action");
    const objectiveFolder = (await service.ensureFilesFolderForTask(task.record.task_id)).folderPath;
    const objectiveFile = await vault.create(`${objectiveFolder}/Objective evidence.md`, "Objective-owned file");
    const firstFile = await vault.create(`${service.subtaskFolder(task.record.task_id, first.id)}/First evidence.md`, "First action only");
    const secondFile = await vault.create(`${service.subtaskFolder(task.record.task_id, second.id)}/Second evidence.md`, "Second action only");
    await vault.createFolder("04 Resources");
    const explicitExternal = await vault.create("04 Resources/Shared guidance.md", "Intentional cross-link");
    const current = service.getById(task.record.task_id);
    const document = parseTaskMarkdown(await vault.read(current.taskFile as never));
    await vault.modify(current.taskFile as never, renderTaskMarkdown(updateTaskFields(document.record, {
      related_files: [explicitExternal.path, firstFile.path]
    }), document.body));

    await service.refresh();

    expect(service.objectiveFiles(task.record.task_id).map((related) => related.file.path).sort()).toEqual([
      explicitExternal.path,
      objectiveFile.path
    ].sort());
    expect(service.subtaskFiles(task.record.task_id, first.id).map((file) => file.path)).toEqual([firstFile.path]);
    expect(service.subtaskFiles(task.record.task_id, second.id).map((file) => file.path)).toEqual([secondFile.path]);
    expect(service.objectiveFiles(task.record.task_id).map((related) => related.file.path)).not.toContain(firstFile.path);
    expect(service.objectiveFiles(task.record.task_id).map((related) => related.file.path)).not.toContain(secondFile.path);
  });

  it("renames matching task, update, and file folders while preserving task state", async () => {
    const { service, vault } = createService();
    await service.initialize();
    await service.createProject("Project Alpha");
    const task = await service.createTask({
      taskId: "tsk_task_rename",
      title: "Original task name",
      details: "Keep the original task details.",
      project: "Project Alpha",
      status: "waiting",
      due: "2026-09-15"
    });
    const related = await service.createRelatedNote(task.record.task_id, "Rename evidence", "Keep this file.");
    await service.appendUpdate(task.record.task_id, {
      actor: "Franklin",
      text: "Keep this update history."
    });
    const before = service.getById(task.record.task_id);
    const updatesBefore = await vault.read(before.updatesFile as never);

    const renamed = await service.renameTask(task.record.task_id, "Renamed task name");

    expect(renamed).toMatchObject({
      record: {
        task_id: task.record.task_id,
        title: "Renamed task name",
        location: "08 Tasks/Inbox/Tasks/Renamed task name",
        project: "Project Alpha",
        status: "waiting",
        due: "2026-09-15"
      },
      folderPath: "08 Tasks/Inbox"
    });
    expect(renamed.taskFile.path)
      .toBe("08 Tasks/Inbox/Tasks/Renamed task name/task.md");
    expect(renamed.updatesFile?.path)
      .toBe("08 Tasks/Inbox/Updates/Renamed task name/updates.md");
    expect(renamed.record.related_files)
      .toEqual(["08 Tasks/Inbox/Files/Renamed task name/Rename evidence.md"]);
    expect(vault.getAbstractFileByPath(related.path.replace("Original task name", "Renamed task name"))).not.toBeNull();
    expect(vault.getAbstractFileByPath("08 Tasks/Inbox/Tasks/Original task name")).toBeNull();
    expect(vault.getAbstractFileByPath("08 Tasks/Inbox/Updates/Original task name")).toBeNull();
    expect(vault.getAbstractFileByPath("08 Tasks/Inbox/Files/Original task name")).toBeNull();
    expect(await vault.read(renamed.updatesFile as never)).toBe(updatesBefore);
    expect(await vault.read(renamed.taskFile as never)).toContain("# Renamed task name");
    expect(await vault.read(renamed.taskFile as never)).toContain("Keep the original task details.");
  });

  it("renames one relocated task directory with its update log and Files folder intact", async () => {
    const { service, vault } = createService();
    await service.initialize();
    await vault.createFolder("03 Areas");
    await vault.createFolder("03 Areas/Career");
    const task = await service.createTask({
      taskId: "tsk_relocated_rename",
      title: "Relocated task",
      status: "do-soon"
    });
    await service.createRelatedNote(task.record.task_id, "Relocated evidence", "Keep this file.");
    const relocated = await service.relocateTask(task.record.task_id, "03 Areas/Career");
    const updatesBefore = await vault.read(relocated.updatesFile as never);

    const renamed = await service.renameTask(task.record.task_id, "Renamed relocated task");

    expect(renamed.folderPath)
      .toBe("03 Areas/Career/Career Tasks/Renamed relocated task");
    expect(renamed.taskFile.path)
      .toBe("03 Areas/Career/Career Tasks/Renamed relocated task/task.md");
    expect(renamed.updatesFile?.path)
      .toBe("03 Areas/Career/Career Tasks/Renamed relocated task/updates.md");
    expect(renamed.record.location)
      .toBe("03 Areas/Career/Career Tasks/Renamed relocated task");
    expect(renamed.record.related_files)
      .toEqual(["03 Areas/Career/Career Tasks/Renamed relocated task/Files/Relocated evidence.md"]);
    expect(vault.getAbstractFileByPath(
      "03 Areas/Career/Career Tasks/Renamed relocated task/Files/Relocated evidence.md"
    )).not.toBeNull();
    expect(await vault.read(renamed.updatesFile as never)).toBe(updatesBefore);
  });

  it.each([false, true])("renames readable notes, nested files and action folders (relocated=%s) without renaming unrelated items", async (relocate) => {
    const { service, vault } = createService(true);
    await service.initialize();
    const id = "tsk_recursive_rename";
    await service.createTask({ taskId: id, title: "Fall 2026 Plan", status: "waiting", due: "2026-12-07" });
    if (relocate) {
      await vault.createFolder("03 Areas");
      await vault.createFolder("03 Areas/Career");
      await service.relocateTask(id, "03 Areas/Career");
    }
    const action = await service.addSubtask(id, "Fall 2026 Plan evidence", {status:"delegate", due:"2026-12-08"});
    const oldAction = service.subtaskFolder(id, action.id);
    const nested = `${oldAction}/Notes for Fall 2026 Plan`;
    await vault.createFolder(nested);
    const attachment = await vault.create(`${nested}/FALL 2026 PLAN slides.pdf`, "Original attachment data");
    const unaffected = await vault.create(`${nested}/Reference.txt`, "Independent name");
    const similar = await vault.create(`${nested}/Fall 2026 Planner.txt`, "Not the full title");
    const external = await vault.create("Fall 2026 Plan.docx", "Outside the objective");
    const taskFile = service.getById(id).taskFile as never;
    const before = parseTaskMarkdown(await vault.read(taskFile));
    await vault.modify(taskFile, renderTaskMarkdown({...before.record, related_files:[attachment.path, external.path]}, before.body)
      .replace(/^---\n/, "---\ncustom_ownership: keep-me\n")
      .replace(/(attachment_folder:[^\n]+)/, "$1\n    custom_action_field: preserve-this"));
    const oldUpdates = service.getById(id).updatesFile as never;
    const updatesText = await vault.read(oldUpdates);
    const other = await service.createTask({taskId:"tsk_referring_objective", title:"Referring objective"});
    const otherFile = other.taskFile as never;
    const otherDoc = parseTaskMarkdown(await vault.read(otherFile));
    const oldRelative = attachment.path.slice(service.copyFolderForTask(id).folderPath.length + 1);
    const reviewRoot = "08 Tasks/Workspaces/" + REVIEW_STORE_FOLDER;
    await vault.createFolder(reviewRoot);
    const oldSourceId = "file-" + "1".repeat(24);
    const finding = {kind:"fact",text:"A saved observation","evidence":[oldSourceId]};
    const savedReview = await vault.create(`${reviewRoot}/${id}${REVIEW_STORE_SUFFIX}`, JSON.stringify({
      format:"fjg-objective-file-review-v1",objectiveId:id,reviewedAt:"2026-12-04T00:00:00Z",model:"fixture",
      sources:[{id:oldSourceId,path:oldRelative,state:"included",digest:"a".repeat(64)}],
      changes:{added:[oldRelative],changed:[],removed:[]},
      report:{goal:[finding],status:[],updates:[],analysis:[],nextSteps:[],blockers:[],decisions:[],gaps:[]}
    }));
    const oldAttachment = attachment.path;
    await vault.modify(otherFile, renderTaskMarkdown({...otherDoc.record, related_files:[oldAttachment]}, otherDoc.body));
    await service.refresh();
    vault.linkAwareRenames = [];
    const priorReview = await vault.read(savedReview);
    vault.failNextWriteTarget = savedReview.path;
    await expect(service.renameTask(id, "Spring 2027 Plan")).rejects.toThrow("saved-review");
    expect(service.getById(id).record.title).toBe("Fall 2026 Plan");
    expect(attachment.path).toBe(oldAttachment);
    expect(await vault.read(savedReview)).toBe(priorReview);
    vault.linkAwareRenames = [];
    const renamed = await service.renameTask(id, "Spring 2027 Plan");
    const nextAction = service.subtaskFolder(id, action.id);
    expect(nextAction).toBe(oldAction.replaceAll("Fall 2026 Plan","Spring 2027 Plan").replace("fall-2026-plan","spring-2027-plan"));
    expect(attachment.path).toBe(`${nextAction}/Notes for Spring 2027 Plan/Spring 2027 Plan slides.pdf`);
    expect(unaffected.name).toBe("Reference.txt");
    expect(similar.name).toBe("Fall 2026 Planner.txt");
    expect(external.path).toBe("Fall 2026 Plan.docx");
    expect(await vault.read(attachment)).toBe("Original attachment data");
    expect(renamed.taskFile.name).toBe("Spring 2027 Plan - Objective.md");
    expect(renamed.updatesFile?.name).toBe("Spring 2027 Plan - Updates.md");
    expect(await vault.read(renamed.updatesFile as never)).toBe(updatesText);
    expect(renamed.record).toMatchObject({task_id:id,status:"waiting",due:"2026-12-07",
      related_files:[attachment.path,external.path],subtasks:[{id:action.id,status:"delegate",due:"2026-12-08"}]});
    expect(await vault.read(renamed.taskFile as never)).toContain("custom_ownership: keep-me");
    expect(await vault.read(renamed.taskFile as never)).toContain("custom_action_field: preserve-this");
    expect(service.getById(other.record.task_id).record.related_files).toEqual([attachment.path]);
    expect(vault.getAbstractFileByPath(oldAttachment)).toBeNull();
    const review = JSON.parse(await vault.read(savedReview));
    expect(review.reviewedAt).toBe("2026-12-04T00:00:00Z");
    expect(review.sources[0]).toMatchObject({
      path:attachment.path.slice(service.copyFolderForTask(id).folderPath.length + 1),digest:"a".repeat(64)
    });
    expect(review.sources[0].id).not.toBe(oldSourceId);
    expect(review.report.goal).toEqual([{...finding,evidence:[review.sources[0].id]}]);

    expect(vault.linkAwareRenames).toContainEqual({from:oldAttachment,to:`${nested}/Spring 2027 Plan slides.pdf`});
  });

  it("aborts before moving anything when a descendant would collide or internal links are disabled", async () => {
    const { service, vault } = createService(true);
    await service.initialize();
    const id = "tsk_collision_desc";
    const task = await service.createTask({taskId:id,title:"Alpha Plan"});
    const files = service.copyFolderForTask(id).folderPath;
    const original = await vault.create(`${files}/Alpha Plan slides.pdf`,"original");
    const existing = await vault.create(`${files}/BRAVO PLAN slides.pdf`,"occupied");
    await expect(service.renameTask(id,"Bravo Plan")).rejects.toThrow("already exists");
    expect(vault.linkAwareRenames).toHaveLength(0);
    expect(original.name).toBe("Alpha Plan slides.pdf");
    expect(existing.name).toBe("BRAVO PLAN slides.pdf");
    vault.autoUpdateLinks = false;
    await expect(service.renameTask(id,"Delta Plan")).rejects.toThrow("Automatically update internal links");
    expect(vault.linkAwareRenames).toHaveLength(0);
    expect(service.getById(id).taskFile.path).toBe(task.taskFile.path);
  });

  it("rolls the entire tree and metadata back if a referring objective cannot be updated", async () => {
    const { service, vault } = createService(true);
    await service.initialize();
    const id = "tsk_recursive_rollback";
    const task = await service.createTask({taskId:id,title:"Original Plan"});
    const other = await service.createTask({taskId:"tsk_referencing_rollback",title:"Another objective"});
    const files = service.copyFolderForTask(id).folderPath;
    await vault.createFolder(`${files}/Original Plan notes`);
    const file = await vault.create(`${files}/Original Plan notes/Original Plan.pdf`,"keep original bytes");
    const from = file.path;
    const note = task.taskFile as never;
    const notePath = task.taskFile.path;
    const otherFile = other.taskFile as never;
    const otherDoc = parseTaskMarkdown(await vault.read(otherFile));
    await vault.modify(otherFile,renderTaskMarkdown({...otherDoc.record,related_files:[from]}, otherDoc.body));
    await service.refresh();
    const noteText = await vault.read(note);
    vault.failNextWriteTarget = other.taskFile.path;
    await expect(service.renameTask(id,"Revised Plan")).rejects.toThrow("Simulated write failure");
    expect(file.path).toBe(from);
    expect(await vault.read(file)).toBe("keep original bytes");
    expect(await vault.read(note)).toBe(noteText);
    expect(service.getById(id).taskFile.path).toBe(notePath);
    expect(service.getById(other.record.task_id).record.related_files).toEqual([from]);
    expect(vault.getAllLoadedFiles().some(entry => entry.path.includes("Revised Plan"))).toBe(false);
  });

  it("rejects empty, unsafe, too-long, same, and colliding task names before moving files", async () => {
    const { service, vault } = createService();
    await service.initialize();
    const task = await service.createTask({ taskId: "tsk_rename_validation", title: "Alpha task" });
    await service.createTask({ taskId: "tsk_rename_collision", title: "Beta task" });
    const before = await vault.read(task.taskFile as never);

    await expect(service.renameTask(task.record.task_id, "   ")).rejects.toThrow("Enter a task name.");
    await expect(service.renameTask(task.record.task_id, "Unsafe/task")).rejects.toThrow("Task names cannot contain");
    await expect(service.renameTask(task.record.task_id, "x".repeat(121))).rejects.toThrow("120 characters or fewer");
    await expect(service.renameTask(task.record.task_id, "alpha-task")).rejects.toThrow("differs from the current name");
    await expect(service.renameTask(task.record.task_id, "Beta task"))
      .rejects.toThrow("A task folder already exists");

    expect(task.taskFile.path).toBe("08 Tasks/Inbox/Tasks/Alpha task/task.md");
    expect(await vault.read(task.taskFile as never)).toBe(before);
  });

  it("rolls task folders and metadata back when the rename write fails", async () => {
    const { service, vault } = createService();
    await service.initialize();
    const task = await service.createTask({
      taskId: "tsk_task_rename_rollback",
      title: "Original rollback task",
      details: "Keep this body."
    });
    await service.createRelatedNote(task.record.task_id, "Rollback evidence", "Keep this file.");
    const taskBefore = await vault.read(task.taskFile as never);
    const updatesBefore = await vault.read(task.updatesFile as never);
    vault.failNextWriteTarget = "08 Tasks/Inbox/Tasks/Renamed rollback task/task.md";

    await expect(service.renameTask(task.record.task_id, "Renamed rollback task"))
      .rejects.toThrow("Task rename failed: Simulated write failure");

    expect(vault.getAbstractFileByPath("08 Tasks/Inbox/Tasks/Renamed rollback task")).toBeNull();
    expect(vault.getAbstractFileByPath("08 Tasks/Inbox/Updates/Renamed rollback task")).toBeNull();
    expect(vault.getAbstractFileByPath("08 Tasks/Inbox/Files/Renamed rollback task")).toBeNull();
    expect(task.taskFile.path).toBe("08 Tasks/Inbox/Tasks/Original rollback task/task.md");
    expect(task.updatesFile?.path).toBe("08 Tasks/Inbox/Updates/Original rollback task/updates.md");
    expect(await vault.read(task.taskFile as never)).toBe(taskBefore);
    expect(await vault.read(task.updatesFile as never)).toBe(updatesBefore);
    expect(service.getById(task.record.task_id).record.title).toBe("Original rollback task");
  });

  it("renames a project folder and synchronizes project and task metadata", async () => {
    const { service, vault } = createService();
    await service.initialize();
    const project = await service.createProject("Project Alpha", "Keep this project context.");
    const task = await service.createTask({
      taskId: "tsk_project_rename",
      title: "Rename safely",
      project: project.record.name
    });
    const related = await service.createRelatedNote(task.record.task_id, "Rename evidence", "Keep this file.");
    await vault.create("08 Tasks/Projects/Project Alpha/Project notes.md", "Keep this project note.");
    const updatesBefore = await vault.read(task.updatesFile as never);

    const result = await service.renameProject("Project Alpha", "Project Beta");

    expect(result.updatedTaskCount).toBe(1);
    expect(result.project).toMatchObject({
      folderPath: "08 Tasks/Projects/Project Beta",
      record: {
        name: "Project Beta",
        location: "08 Tasks/Projects/Project Beta"
      }
    });
    expect(vault.getAbstractFileByPath("08 Tasks/Projects/Project Alpha")).toBeNull();
    expect(vault.getAbstractFileByPath("08 Tasks/Projects/Project Beta/Project notes.md")).not.toBeNull();

    const renamedTask = service.getById(task.record.task_id);
    expect(renamedTask.taskFile.path)
      .toBe("08 Tasks/Inbox/Tasks/Rename safely/task.md");
    expect(renamedTask.record.project).toBe("Project Beta");
    expect(renamedTask.record.location)
      .toBe("08 Tasks/Inbox/Tasks/Rename safely");
    expect(renamedTask.record.related_files)
      .toEqual(["08 Tasks/Inbox/Files/Rename safely/Rename evidence.md"]);
    expect(vault.getAbstractFileByPath(related.path)).not.toBeNull();
    expect(await vault.read(renamedTask.updatesFile as never)).toBe(updatesBefore);

    const projectMarkdown = await vault.read(result.project.projectFile as never);
    expect(projectMarkdown).toContain("name: Project Beta");
    expect(projectMarkdown).toContain("project: Project Beta");
    expect(projectMarkdown).toContain("location: 08 Tasks/Projects/Project Beta");
    expect(projectMarkdown).toContain("# Project Beta");
    expect(projectMarkdown).toContain("Keep this project context.");
  });

  it("rejects unsafe or colliding project rename targets before moving anything", async () => {
    const { service, vault } = createService();
    await service.initialize();
    const project = await service.createProject("Project Alpha");
    await service.createProject("Project Beta");
    const before = await vault.read(project.projectFile as never);

    await expect(service.renameProject("Project Alpha", "Project/Beta"))
      .rejects.toThrow("Project names cannot contain");
    await expect(service.renameProject("Project Alpha", "Project Beta"))
      .rejects.toThrow("Project already exists: Project Beta");
    await expect(service.renameProject("Project Alpha", "project-alpha"))
      .rejects.toThrow("differs from the current name");

    expect(vault.getAbstractFileByPath("08 Tasks/Projects/Project Alpha")).not.toBeNull();
    expect(await vault.read(project.projectFile as never)).toBe(before);
  });

  it("rolls back the project folder and metadata when a rename write fails", async () => {
    const { service, vault } = createService();
    await service.initialize();
    const project = await service.createProject("Project Alpha", "Original project notes.");
    const task = await service.createTask({
      taskId: "tsk_project_rename_rollback",
      title: "Keep original project",
      project: project.record.name
    });
    const projectBefore = await vault.read(project.projectFile as never);
    const taskBefore = await vault.read(task.taskFile as never);
    vault.failNextWriteTarget = "08 Tasks/Inbox/Tasks/Keep original project/task.md";

    await expect(service.renameProject("Project Alpha", "Project Beta"))
      .rejects.toThrow("Project rename failed: Simulated write failure");

    expect(vault.getAbstractFileByPath("08 Tasks/Projects/Project Beta")).toBeNull();
    expect(vault.getAbstractFileByPath("08 Tasks/Projects/Project Alpha")).not.toBeNull();
    expect(await vault.read(project.projectFile as never)).toBe(projectBefore);
    expect(await vault.read(task.taskFile as never)).toBe(taskBefore);
    expect(service.getById(task.record.task_id).record.project).toBe("Project Alpha");
  });

  it("sets, changes, and clears a task due date while recording each change", async () => {
    const { service, vault } = createService();
    await service.initialize();
    const created = await service.createTask({
      taskId: "tsk_inline_due_date",
      title: "Schedule the deadline"
    });

    const added = await service.changeDueDate(created.record.task_id, "2026-08-24");
    expect(added.record.due).toBe("2026-08-24");
    expect(parseTaskMarkdown(await vault.read(added.taskFile as never)).record.due).toBe("2026-08-24");
    expect(await vault.read(added.updatesFile as never)).toContain("Due date set to 2026-08-24.");

    const changed = await service.changeDueDate(created.record.task_id, "2026-08-28");
    expect(changed.record.due).toBe("2026-08-28");
    expect(await vault.read(changed.updatesFile as never))
      .toContain("Due date changed from 2026-08-24 to 2026-08-28.");

    const cleared = await service.changeDueDate(created.record.task_id, "");
    expect(cleared.record.due).toBe("");
    expect(parseTaskMarkdown(await vault.read(cleared.taskFile as never)).record.due).toBe("");
    expect(await vault.read(cleared.updatesFile as never)).toContain("Due date cleared (was 2026-08-28).");
  });

  it("rejects an invalid inline due date without changing the task or its history", async () => {
    const { service, vault } = createService();
    await service.initialize();
    const created = await service.createTask({
      taskId: "tsk_invalid_inline_due_date",
      title: "Keep the current deadline",
      due: "2026-08-24"
    });
    const taskBefore = await vault.read(created.taskFile as never);
    const updatesBefore = await vault.read(created.updatesFile as never);

    await expect(service.changeDueDate(created.record.task_id, "August 30"))
      .rejects.toThrow("Invalid date: August 30");

    expect(await vault.read(created.taskFile as never)).toBe(taskBefore);
    expect(await vault.read(created.updatesFile as never)).toBe(updatesBefore);
  });

  it("creates captured objectives directly in Program and Area folders with their workspace and metadata intact", async () => {
    const { service, vault } = createService(); await service.initialize();
    for (const destination of ["02 Programs/CalWORKs", "03 Areas/Career"]) {
      await vault.createFolder(destination);
      const created = await service.createTask({ title: "Capture in chosen folder", destination, details: "Preserve context", people: ["Franklin"], project: "Existing project", due: "2026-11-01", status: "waiting", source: { type: "manual", title: "Capture reference", url: "" } });
      const root = destination + (destination.startsWith("02") ? "/CalWORKs Tasks" : "/Career Tasks") + "/Capture in chosen folder";
      expect(created.taskFile.path).toBe(`${root}/task.md`);
      expect(created.updatesFile?.path).toBe(`${root}/updates.md`);
      expect(await vault.adapter.stat(`${root}/Files`)).toEqual({ type: "folder" });
      expect(created.record).toMatchObject({ people: ["Franklin"], project: "Existing project", agenda_selected: true, due: "2026-11-01", status: "waiting", source_title: "Capture reference", location: root });
      expect(created.notes).toContain("Preserve context");
      expect(await vault.read(created.updatesFile as never)).toContain("Task workspace created.");
      expect(vault.getFiles().filter((file) => file.path.startsWith("08 Tasks/Inbox/") && file.content.includes(created.record.task_id))).toEqual([]);
    }
    expect(service.list()).toHaveLength(2);
  });

  it("keeps the default Inbox destination and assigns separate folders to repeated selected-folder titles", async () => {
    const { service, vault } = createService(); await service.initialize();
    const defaultTask = await service.createTask({ title: "Default capture", destination: "" });
    expect(defaultTask.taskFile.path).toBe("08 Tasks/Inbox/Tasks/Default capture/task.md");
    await vault.createFolder("02 Programs/Foundation");
    const first = await service.createTask({ title: "Same name", destination: "02 Programs/Foundation" });
    await service.createRelatedNote(first.record.task_id, "Evidence", "Preserve first attachment");
    const second = await service.createTask({ title: "Same name", destination: "02 Programs/Foundation" });
    expect(second.taskFile.path).toBe("02 Programs/Foundation/Foundation Tasks/Same name (2)/task.md");
    expect(first.record.task_id).not.toBe(second.record.task_id);
    expect(service.getById(first.record.task_id).relatedFiles[0].preview).toContain("Preserve first attachment");
  });

  it("rejects unavailable or disallowed capture folders before writing objective records", async () => {
    const { service, vault } = createService(); await service.initialize();
    await vault.createFolder("02 Programs/.hidden");
    const before = vault.getFiles().map((file) => file.path);
    for (const destination of ["08 Tasks/Other", "02 Programs", "02 Programs/Missing", "02 Programs/.hidden", "02 Programs/../../Other"]) {
      await expect(service.createTask({ title: "Invalid destination", destination })).rejects.toThrow();
    }
    expect(vault.getFiles().map((file) => file.path)).toEqual(before);
    expect(service.list()).toEqual([]);
  });

  it("cleans up a capture when attachment-folder creation fails and supports a destination named Tasks", async () => {
    const { service, vault } = createService(); await service.initialize();
    const destination = "03 Areas/Career/Tasks";
    await vault.createFolder(destination);
    vault.failNextFolderTarget = `${destination}/Objective Tasks/New objective/Files`;
    await expect(service.createTask({ title: "New objective", destination })).rejects.toThrow("folder failure");
    expect(await vault.adapter.stat(`${destination}/Objective Tasks/New objective`)).toBeNull();
    expect(service.list()).toEqual([]);
    const created = await service.createTask({ title: "New objective", destination });
    expect(created.relocatedBundle).toBe(true);
    expect(created.updatesFile?.path).toBe(`${destination}/Objective Tasks/New objective/updates.md`);
  });

  it.each([undefined, "02 Programs/Foundation"])("removes complete captured workspaces after batch failure, with first destination %s", async (destination) => {
    const { service, vault } = createService(); await service.initialize();
    await vault.createFolder("02 Programs/Foundation"); await vault.createFolder("03 Areas/Career");
    vault.failNextWriteTarget = "03 Areas/Career/Career Tasks/Failed capture/updates.md";
    await expect(service.createTasks([
      { title: "First capture", destination },
      { title: "Failed capture", destination: "03 Areas/Career" }
    ])).rejects.toThrow("rolled back");
    expect(service.list()).toEqual([]);
    expect(vault.getFiles().filter((file) => /First capture|Failed capture/.test(file.path))).toEqual([]);
    expect(await vault.adapter.stat("03 Areas/Career/Career Tasks/Failed capture")).toBeNull();
    if (destination) expect(await vault.adapter.stat("02 Programs/Foundation/Foundation Tasks/First capture")).toBeNull();
  });

  it("lists only visible Program and Area subfolders as relocation destinations", async () => {
    const { service, vault } = createService();
    await service.initialize();
    await vault.createFolder("02 Programs");
    await vault.createFolder("02 Programs/CalWORKs");
    await vault.createFolder("02 Programs/CalWORKs/Operations");
    await vault.createFolder("02 Programs/CalWORKs/.claude");
    await vault.createFolder("03 Areas");
    await vault.createFolder("03 Areas/Career");
    await vault.createFolder("08 Tasks/Other");

    expect(service.listRelocationDestinations()).toEqual([
      "02 Programs/CalWORKs",
      "02 Programs/CalWORKs/Operations",
      "03 Areas/Career"
    ]);
  });

  it("relocates the complete task workspace while preserving metadata, history, and files", async () => {
    const { service, vault } = createService();
    await service.initialize();
    await vault.createFolder("02 Programs");
    await vault.createFolder("02 Programs/CalWORKs");
    await vault.createFolder("02 Programs/CalWORKs/Operations");
    const created = await service.createTask({
      taskId: "tsk_program_relocation",
      title: "Prepare program review",
      details: "Keep this task body intact.",
      status: "waiting",
      due: "2026-09-15",
      delegatedTo: "Dara"
    });
    const related = await service.createRelatedNote(
      created.record.task_id,
      "Review evidence",
      "Tracked source material."
    );
    const originalRelatedPath = related.path;
    const sourceTaskFolder = "08 Tasks/Inbox/Tasks/Prepare program review";
    const sourceUpdatesFolder = "08 Tasks/Inbox/Updates/Prepare program review";
    const sourceFilesFolder = "08 Tasks/Inbox/Files/Prepare program review";
    await vault.createFolder(`${sourceTaskFolder}/Application Materials`);
    await vault.create(`${sourceTaskFolder}/Application Materials/draft.docx`, "User-created task material.");
    await vault.createFolder(`${sourceUpdatesFolder}/Working Notes`);
    await vault.create(`${sourceUpdatesFolder}/Working Notes/checklist.md`, "Task update working notes.");
    await vault.createFolder(`${sourceFilesFolder}/Source bundle`);
    await vault.create(`${sourceFilesFolder}/Source bundle/untracked.txt`, "Untracked but task-owned.");
    await vault.create("08 Tasks/Inbox/Project background.md", "Unrelated workspace material.");
    await service.appendUpdate(created.record.task_id, {
      actor: "Franklin",
      text: "Collected the source packet."
    });

    const moved = await service.relocateTask(
      created.record.task_id,
      "02 Programs/CalWORKs/Operations"
    );

    expect(moved.taskFile.path).toBe(
      "02 Programs/CalWORKs/Operations/Operations Tasks/Prepare program review/task.md"
    );
    expect(moved.updatesFile?.path).toBe(
      "02 Programs/CalWORKs/Operations/Operations Tasks/Prepare program review/updates.md"
    );
    expect(moved.record).toMatchObject({
      task_id: "tsk_program_relocation",
      status: "waiting",
      project: "",
      location: "02 Programs/CalWORKs/Operations/Operations Tasks/Prepare program review",
      due: "2026-09-15",
      delegated_to: "Dara"
    });
    expect(moved.notes).toContain("Keep this task body intact.");
    expect(moved.record.related_files).toEqual([
      "02 Programs/CalWORKs/Operations/Operations Tasks/Prepare program review/Files/Review evidence.md"
    ]);
    expect(vault.getAbstractFileByPath(originalRelatedPath)).toBeNull();
    expect(vault.getAbstractFileByPath(
      "02 Programs/CalWORKs/Operations/Operations Tasks/Prepare program review/Files/Review evidence.md"
    )).not.toBeNull();
    expect(vault.getAbstractFileByPath(
      "02 Programs/CalWORKs/Operations/Operations Tasks/Prepare program review/Files/Source bundle/untracked.txt"
    )).not.toBeNull();
    expect(vault.getAbstractFileByPath(
      "02 Programs/CalWORKs/Operations/Operations Tasks/Prepare program review/Application Materials/draft.docx"
    )).not.toBeNull();
    expect(vault.getAbstractFileByPath(
      "02 Programs/CalWORKs/Operations/Operations Tasks/Prepare program review/Updates/Working Notes/checklist.md"
    )).not.toBeNull();
    expect(vault.getAbstractFileByPath(sourceTaskFolder)).toBeNull();
    expect(vault.getAbstractFileByPath(sourceUpdatesFolder)).toBeNull();
    expect(vault.getAbstractFileByPath(sourceFilesFolder)).toBeNull();
    expect(vault.getAbstractFileByPath("08 Tasks/Inbox/Project background.md")).not.toBeNull();
    expect(await vault.read(moved.updatesFile as never)).toContain("Collected the source packet.");
    expect(await vault.read(moved.updatesFile as never)).toContain(
      "Task relocated from 08 Tasks/Inbox to 02 Programs/CalWORKs/Operations."
    );
    expect(service.getById(created.record.task_id).folderPath)
      .toBe("02 Programs/CalWORKs/Operations/Operations Tasks/Prepare program review");
    expect(service.relocationLocationForTask(created.record.task_id)).toBe("02 Programs/CalWORKs/Operations");
    expect(service.listRelocationDestinations()).not.toContain(
      "02 Programs/CalWORKs/Operations/Operations Tasks"
    );
  });

  it("keeps project assignment when relocating an assigned task", async () => {
    const { service, vault } = createService();
    await service.initialize();
    await service.createProject("Project Alpha");
    await vault.createFolder("03 Areas");
    await vault.createFolder("03 Areas/Career");
    const created = await service.createTask({
      taskId: "tsk_area_relocation",
      title: "Prepare interview packet",
      project: "Project Alpha",
      status: "do-soon"
    });

    const moved = await service.relocateTask(created.record.task_id, "03 Areas/Career");

    expect(moved.record.project).toBe("Project Alpha");
    expect(moved.record.status).toBe("do-soon");
    expect(moved.folderPath).toBe("03 Areas/Career/Career Tasks/Prepare interview packet");
    expect(moved.taskFile.path).toBe("03 Areas/Career/Career Tasks/Prepare interview packet/task.md");
  });

  it("consolidates an earlier collection-style relocation into a named task collection", async () => {
    const { service, vault } = createService();
    await service.initialize();
    await vault.createFolder("02 Programs");
    await vault.createFolder("02 Programs/Basic-Needs");
    await vault.createFolder("02 Programs/Basic-Needs/Tasks");
    await vault.createFolder("02 Programs/Basic-Needs/Tasks/Consolidate live task");
    await vault.createFolder("02 Programs/Basic-Needs/Updates");
    await vault.createFolder("02 Programs/Basic-Needs/Updates/Consolidate live task");
    const created = await service.createTask({
      taskId: "tsk_consolidate_relocation",
      title: "Consolidate live task"
    });
    await vault.renameFile(
      created.taskFile as never,
      "02 Programs/Basic-Needs/Tasks/Consolidate live task/task.md"
    );
    await vault.renameFile(
      created.updatesFile as never,
      "02 Programs/Basic-Needs/Updates/Consolidate live task/updates.md"
    );
    await service.refresh();

    expect(service.getById(created.record.task_id).relocatedBundle).toBe(false);
    const moved = await service.relocateTask(created.record.task_id, "02 Programs/Basic-Needs");

    expect(moved.relocatedBundle).toBe(true);
    expect(moved.folderPath).toBe("02 Programs/Basic-Needs/Basic Needs Tasks/Consolidate live task");
    expect(moved.taskFile.path).toBe("02 Programs/Basic-Needs/Basic Needs Tasks/Consolidate live task/task.md");
    expect(moved.updatesFile?.path)
      .toBe("02 Programs/Basic-Needs/Basic Needs Tasks/Consolidate live task/updates.md");
    expect(service.relocationLocationForTask(created.record.task_id)).toBe("02 Programs/Basic-Needs");
  });

  it("moves an existing relocated bundle from one folder to another without leaving task-owned material behind", async () => {
    const { service, vault } = createService();
    await service.initialize();
    await vault.createFolder("03 Areas");
    await vault.createFolder("03 Areas/Career");
    await vault.createFolder("03 Areas/Leadership");
    const created = await service.createTask({
      taskId: "tsk_relocate_complete_bundle",
      title: "Prepare application packet",
      status: "do-soon",
      project: ""
    });
    const firstMove = await service.relocateTask(created.record.task_id, "03 Areas/Career");
    await vault.createFolder(`${firstMove.folderPath}/Application Materials`);
    await vault.create(
      `${firstMove.folderPath}/Application Materials/letter.docx`,
      "User-created material beside the managed Files folder."
    );
    await vault.create("03 Areas/Career/Program overview.md", "Unrelated project-level material.");

    const moved = await service.relocateTask(created.record.task_id, "03 Areas/Leadership");

    expect(moved.folderPath)
      .toBe("03 Areas/Leadership/Leadership Tasks/Prepare application packet");
    expect(moved.record).toMatchObject({
      task_id: "tsk_relocate_complete_bundle",
      status: "do-soon",
      project: "",
      location: "03 Areas/Leadership/Leadership Tasks/Prepare application packet"
    });
    expect(vault.getAbstractFileByPath(firstMove.folderPath)).toBeNull();
    expect(vault.getAbstractFileByPath(
      "03 Areas/Leadership/Leadership Tasks/Prepare application packet/Application Materials/letter.docx"
    )).not.toBeNull();
    expect(vault.getAbstractFileByPath("03 Areas/Career/Program overview.md")).not.toBeNull();
    expect(await vault.read(moved.updatesFile as never))
      .toContain("Task relocated from 03 Areas/Career to 03 Areas/Leadership.");
  });

  it("moves a task-owned shared file and rewrites the other task reference", async () => {
    const { service, vault } = createService();
    await service.initialize();
    await vault.createFolder("03 Areas");
    await vault.createFolder("03 Areas/Fiscal");
    const first = await service.createTask({ taskId: "tsk_relocate_shared", title: "Move shared packet" });
    const second = await service.createTask({ taskId: "tsk_keep_shared", title: "Keep shared packet" });
    const shared = await service.createRelatedNote(first.record.task_id, "Shared packet", "Used twice.");
    const originalSharedPath = shared.path;
    const secondDocument = parseTaskMarkdown(await vault.read(second.taskFile as never));
    await vault.modify(
      second.taskFile as never,
      renderTaskMarkdown(updateTaskFields(secondDocument.record, { related_files: [shared.path] }), secondDocument.body)
    );
    await service.refresh();

    const moved = await service.relocateTask(first.record.task_id, "03 Areas/Fiscal");

    const movedSharedPath = "03 Areas/Fiscal/Fiscal Tasks/Move shared packet/Files/Shared packet.md";
    expect(moved.record.related_files).toEqual([movedSharedPath]);
    expect(service.getById(second.record.task_id).record.related_files).toEqual([movedSharedPath]);
    expect(vault.getAbstractFileByPath(originalSharedPath)).toBeNull();
    expect(vault.getAbstractFileByPath(movedSharedPath)).not.toBeNull();
  });

  it("rejects an ineligible relocation without changing the task", async () => {
    const { service, vault } = createService();
    await service.initialize();
    await vault.createFolder("10 Misc");
    await vault.createFolder("10 Misc/Unsorted");
    const created = await service.createTask({
      taskId: "tsk_invalid_relocation",
      title: "Stay in Inbox"
    });
    const taskBefore = await vault.read(created.taskFile as never);
    const updatesBefore = await vault.read(created.updatesFile as never);

    await expect(service.relocateTask(created.record.task_id, "10 Misc/Unsorted"))
      .rejects.toThrow("Choose a folder inside 02 Programs or 03 Areas.");

    expect(created.taskFile.path).toBe("08 Tasks/Inbox/Tasks/Stay in Inbox/task.md");
    expect(await vault.read(created.taskFile as never)).toBe(taskBefore);
    expect(await vault.read(created.updatesFile as never)).toBe(updatesBefore);
  });

  it("rolls back content, history, and files when relocation fails", async () => {
    const { service, vault } = createService();
    await service.initialize();
    await vault.createFolder("02 Programs");
    await vault.createFolder("02 Programs/Foundation");
    const created = await service.createTask({
      taskId: "tsk_relocation_rollback",
      title: "Keep relocation atomic",
      details: "Original task body."
    });
    await service.createRelatedNote(created.record.task_id, "Rollback evidence", "Must return.");
    const taskBefore = await vault.read(created.taskFile as never);
    const updatesBefore = await vault.read(created.updatesFile as never);
    vault.failNextRenameTarget = "02 Programs/Foundation/Foundation Tasks/Keep relocation atomic";

    await expect(service.relocateTask(created.record.task_id, "02 Programs/Foundation"))
      .rejects.toThrow("Task relocation failed: Simulated rename failure");

    expect(created.taskFile.path).toBe("08 Tasks/Inbox/Tasks/Keep relocation atomic/task.md");
    expect(created.updatesFile?.path).toBe("08 Tasks/Inbox/Updates/Keep relocation atomic/updates.md");
    expect(vault.getAbstractFileByPath(
      "08 Tasks/Inbox/Files/Keep relocation atomic/Rollback evidence.md"
    )).not.toBeNull();
    expect(await vault.read(created.taskFile as never)).toBe(taskBefore);
    expect(await vault.read(created.updatesFile as never)).toBe(updatesBefore);
    const moved = await service.relocateTask(created.record.task_id, "02 Programs/Foundation");
    expect(moved.folderPath).toBe("02 Programs/Foundation/Foundation Tasks/Keep relocation atomic");
    expect(service.list({includeArchived:true}).filter(task=>task.record.task_id===created.record.task_id)).toHaveLength(1);
  });

  it("previews and migrates a legacy flat task without moving untracked files", async () => {
    const { service, vault } = createService();
    await service.initialize();
    const record = createTaskRecord({ taskId: "tsk_migrate_flat", title: "Migrate a flat task" });
    const taskFile = await vault.create("08 Tasks/Inbox/Tasks/Migrate a flat task.md", renderTaskMarkdown(record, "# Migrate a flat task"));
    await vault.create("08 Tasks/Inbox/Updates/Migrate a flat task.md", renderUpdatesMarkdown());
    await vault.create("08 Tasks/Inbox/Files/Attached.md", "Attached");
    await vault.create("08 Tasks/Inbox/Files/Untracked.md", "Leave in place");
    const document = parseTaskMarkdown(await vault.read(taskFile as never));
    await vault.modify(taskFile as never, renderTaskMarkdown(updateTaskFields(document.record, {
      related_files: ["08 Tasks/Inbox/Files/Attached.md"]
    }), document.body));
    await service.refresh();

    expect(service.previewTaskArtifactMigration()).toContainEqual(expect.objectContaining({
      taskId: "tsk_migrate_flat",
      eligible: true,
      to: "08 Tasks/Inbox/Tasks/Migrate a flat task/task.md"
    }));
    const result = await service.migrateTaskArtifacts();

    expect(result).toMatchObject({ migrated: 1, attachmentMoves: 1, errors: [] });
    const migrated = service.getById("tsk_migrate_flat");
    expect(migrated.taskFile.path).toBe("08 Tasks/Inbox/Tasks/Migrate a flat task/task.md");
    expect(migrated.updatesFile?.path).toBe("08 Tasks/Inbox/Updates/Migrate a flat task/updates.md");
    expect(migrated.record.related_files).toEqual(["08 Tasks/Inbox/Files/Migrate a flat task/Attached.md"]);
    expect(vault.getAbstractFileByPath("08 Tasks/Inbox/Files/Untracked.md")).not.toBeNull();
    expect(service.previewTaskArtifactMigration().find((item) => item.taskId === "tsk_migrate_flat")?.reason)
      .toBe("already uses task-specific folders");
  });

  it("isolates a failed migration and leaves the flat task intact", async () => {
    const { service, vault } = createService();
    await service.initialize();
    const record = createTaskRecord({ taskId: "tsk_migrate_rollback", title: "Keep flat on failure" });
    await vault.create("08 Tasks/Inbox/Tasks/Keep flat on failure.md", renderTaskMarkdown(record, "# Keep flat on failure"));
    await vault.create("08 Tasks/Inbox/Updates/Keep flat on failure.md", renderUpdatesMarkdown());
    await service.refresh();
    vault.failNextRenameTarget = "08 Tasks/Inbox/Tasks/Keep flat on failure/task.md";

    const result = await service.migrateTaskArtifacts();

    expect(result.migrated).toBe(0);
    expect(result.errors).toHaveLength(1);
    expect(service.getById("tsk_migrate_rollback").taskFile.path)
      .toBe("08 Tasks/Inbox/Tasks/Keep flat on failure.md");
    expect(vault.getAbstractFileByPath("08 Tasks/Inbox/Updates/Keep flat on failure.md")).not.toBeNull();
  });











  it("sets, changes, and clears a project tag without moving task files", async () => {
    const { service, vault } = createService();
    await service.initialize();
    const created = await service.createTask({
      taskId: "tsk_project_tag_change",
      title: "Review the support packet",
      status: "do-first"
    });
    const related = await service.createRelatedNote(created.record.task_id, "Evidence", "Keep this here.");
    const taskPath = created.taskFile.path;
    const updatesPath = created.updatesFile?.path;
    const relatedPath = related.path;

    const assigned = await service.changeProject(created.record.task_id, "Basic Needs Expansion");
    expect(assigned.record.project).toBe("Basic Needs Expansion");
    expect(assigned.record.tags).toContain("project/Basic_Needs_Expansion");
    expect(assigned.taskFile.path).toBe(taskPath);
    expect(assigned.updatesFile?.path).toBe(updatesPath);
    expect(assigned.record.related_files).toEqual([relatedPath]);
    expect(vault.getAbstractFileByPath(relatedPath)).not.toBeNull();
    expect(await vault.read(assigned.updatesFile as never))
      .toContain("Project tag changed from No project to Basic Needs Expansion. Task location unchanged.");

    const changed = await service.changeProject(created.record.task_id, "Housing Initiative");
    expect(changed.record.tags).toContain("project/Housing_Initiative");
    expect(changed.record.tags).not.toContain("project/Basic_Needs_Expansion");
    expect(changed.taskFile.path).toBe(taskPath);

    const cleared = await service.changeProject(created.record.task_id, "");
    expect(cleared.record.project).toBe("");
    expect(cleared.record.tags.some((tag) => tag.startsWith("project/"))).toBe(false);
    expect(cleared.taskFile.path).toBe(taskPath);
  });

  it("keeps a relocated Program or Area task in place when its project tag changes", async () => {
    const { service, vault } = createService();
    await service.initialize();
    await vault.createFolder("03 Areas");
    await vault.createFolder("03 Areas/Career");
    const task = await service.createTask({
      taskId: "tsk_relocated_project_tag",
      title: "Relocated project task",
      status: "waiting",
      due: "2026-09-20"
    });
    await service.createRelatedNote(task.record.task_id, "Relocated packet", "Keep this file.");
    const relocated = await service.relocateTask(task.record.task_id, "03 Areas/Career");
    await vault.create(`${relocated.folderPath}/Files/untracked-evidence.pdf`, "untracked pdf placeholder");
    const pathBefore = relocated.taskFile.path;
    const locationBefore = relocated.record.location;
    const relatedBefore = [...relocated.record.related_files];

    const tagged = await service.changeProject(task.record.task_id, "Basic Needs Expansion");

    expect(tagged.record.project).toBe("Basic Needs Expansion");
    expect(tagged.record.tags).toContain("project/Basic_Needs_Expansion");
    expect(tagged.taskFile.path).toBe(pathBefore);
    expect(tagged.folderPath).toBe(relocated.folderPath);
    expect(tagged.record.location).toBe(locationBefore);
    expect(tagged.record.related_files).toEqual(relatedBefore);
    expect(vault.getAbstractFileByPath(`${relocated.folderPath}/Files/untracked-evidence.pdf`)).not.toBeNull();
  });

  it("creates tagged tasks in Inbox without requiring a project folder", async () => {
    const { service, vault } = createService();
    await service.initialize();

    const task = await service.createTask({
      taskId: "tsk_tag_without_folder",
      title: "Start new initiative",
      project: "New Initiative"
    });

    expect(task.record.project).toBe("New Initiative");
    expect(task.record.tags).toContain("project/New_Initiative");
    expect(task.taskFile.path).toBe("08 Tasks/Inbox/Tasks/Start new initiative/task.md");
    expect(task.updatesFile?.path).toBe("08 Tasks/Inbox/Updates/Start new initiative/updates.md");
    expect(vault.getAbstractFileByPath("08 Tasks/Projects/New Initiative")).toBeNull();
    expect(service.projectNames()).toContain("New Initiative");
  });

  it("rolls task and history metadata back when a project tag write fails", async () => {
    const { service, vault } = createService();
    await service.initialize();
    const created = await service.createTask({
      taskId: "tsk_project_tag_rollback",
      title: "Restore after write failure"
    });
    const taskBefore = await vault.read(created.taskFile as never);
    const updatesBefore = await vault.read(created.updatesFile as never);
    vault.failNextWriteTarget = created.taskFile.path;

    await expect(service.changeProject(created.record.task_id, "Project Alpha"))
      .rejects.toThrow("Task project tag change failed: Simulated write failure");

    const unchanged = service.getById(created.record.task_id);
    expect(unchanged.record.project).toBe("");
    expect(unchanged.taskFile.path).toBe(created.taskFile.path);
    expect(await vault.read(unchanged.taskFile as never)).toBe(taskBefore);
    expect(await vault.read(unchanged.updatesFile as never)).toBe(updatesBefore);
  });

  it("backfills existing project fields to tags without moving the task", async () => {
    const { service, vault } = createService();
    await service.initialize();
    const task = await service.createTask({
      taskId: "tsk_project_tag_migration",
      title: "Existing project task",
      project: "Basic Needs Expansion"
    });
    const originalPath = task.taskFile.path;
    const withoutTag = (await vault.read(task.taskFile as never))
      .replace("  - project/Basic_Needs_Expansion\n", "");
    await vault.modify(task.taskFile as never, withoutTag);
    await service.refresh();

    await expect(service.migrateProjectTags()).resolves.toBe(1);

    const migrated = service.getById(task.record.task_id);
    expect(migrated.taskFile.path).toBe(originalPath);
    expect(await vault.read(migrated.taskFile as never)).toContain("  - project/Basic_Needs_Expansion");
  });

  it("uses the legacy workspace Files fallback when a task record is outside its artifact folder", async () => {
    const { service, vault } = createService();
    await service.initialize();
    await service.createProject("Project Alpha");
    const created = await service.createTask({
      taskId: "tsk_copy_project_folder_test",
      title: "Email project update",
      status: "do-first",
      project: "Project Alpha"
    });

    await vault.renameFile(created.taskFile as never, "08 Tasks/Inbox/Tasks/Email project update.md");
    await service.refresh();

    expect(service.getById(created.record.task_id).folderPath).toBe("08 Tasks/Inbox");
    expect(service.copyFolderForTask(created.record.task_id)).toEqual({
      folderPath: "08 Tasks/Inbox/Files",
      legacy: false
    });
  });

  it("creates browser-clipped tasks in Inbox with optional project tags", async () => {
    const { service, vault } = createService();
    await service.initialize();
    await service.createProject("Project Alpha");

    const inboxTask = await service.createFromClip({
      title: "Review clipped article",
      details: "Selected browser text",
      status: "inbox",
      project: "",
      tags: ["task"],
      source: { type: "web", title: "Source article", url: "https://example.com/article" }
    }, "req_clipper_inbox", "2026-08-10T16:00:00.000Z");
    const projectTask = await service.createFromClip({
      title: "Send project follow-up",
      details: "Project-specific selected text",
      status: "do-first",
      project: "Project Alpha",
      tags: ["task"],
      source: { type: "web", title: "Project source", url: "https://example.com/project" }
    }, "req_clipper_project", "2026-08-10T16:05:00.000Z");

    expect(inboxTask.taskFile.path).toBe("08 Tasks/Inbox/Tasks/Review clipped article/task.md");
    expect(inboxTask.updatesFile?.path).toBe("08 Tasks/Inbox/Updates/Review clipped article/updates.md");
    expect(projectTask.taskFile.path).toBe("08 Tasks/Inbox/Tasks/Send project follow-up/task.md");
    expect(projectTask.updatesFile?.path).toBe("08 Tasks/Inbox/Updates/Send project follow-up/updates.md");
    expect(projectTask.record.tags).toContain("project/Project_Alpha");
    expect(await vault.read(projectTask.taskFile as never)).toContain("source_url: https://example.com/project");
    expect(await vault.read(projectTask.updatesFile as never)).toContain("Request ID: `req_clipper_project`");
  });

  it("keeps clipped updates attached by stable task ID after a project tag change", async () => {
    const { service, vault } = createService();
    await service.initialize();
    await service.createProject("Project Alpha");
    const created = await service.createFromClip({
      title: "Track browser research",
      details: "Initial selected text",
      status: "inbox",
      project: "",
      tags: ["task"],
      source: { type: "web", title: "Initial source", url: "https://example.com/initial" }
    }, "req_clipper_create", "2026-08-10T17:00:00.000Z");

    const moved = await service.changeProject(created.record.task_id, "Project Alpha");
    const resolved = service.findByIdOrQuery(created.record.task_id, "obsolete title text");
    expect(resolved.taskFile.path).toBe("08 Tasks/Inbox/Tasks/Track browser research/task.md");

    const updated = await service.appendUpdate(resolved.record.task_id, {
      actor: "Browser clipper",
      type: "update",
      text: "New evidence clipped after the task moved.",
      source: { type: "web", title: "Follow-up source", url: "https://example.com/follow-up" },
      createdAt: "2026-08-10T17:15:00.000Z",
      requestId: "req_clipper_update"
    });

    expect(updated.record.task_id).toBe(created.record.task_id);
    expect(updated.updatesFile?.path).toBe("08 Tasks/Inbox/Updates/Track browser research/updates.md");
    expect(await vault.read(updated.updatesFile as never)).toContain("New evidence clipped after the task moved.");
    expect(await vault.read(updated.updatesFile as never)).toContain("Request ID: `req_clipper_update`");
    expect(moved.record.project).toBe("Project Alpha");

    const catalogEntry = service.catalog().find((task) => task.task_id === created.record.task_id);
    expect(catalogEntry).toMatchObject({
      project: "Project Alpha",
      path: "08 Tasks/Inbox"
    });
  });

  it("accepts a clipped project tag without requiring a registered project folder", async () => {
    const { service } = createService();
    await service.initialize();

    const task = await service.createFromClip({
      title: "Do not orphan this clip",
      details: "The selected project was deleted before capture.",
      status: "inbox",
      project: "Deleted Project",
      tags: ["task"],
      source: { type: "web", title: "Source", url: "https://example.com" }
    }, "req_missing_project", "2026-08-10T18:00:00.000Z");

    expect(task.record.project).toBe("Deleted Project");
    expect(task.record.tags).toContain("project/Deleted_Project");
    expect(task.taskFile.path).toBe("08 Tasks/Inbox/Tasks/Do not orphan this clip/task.md");
  });
});

describe("TaskWorkspaceService briefing", () => {
  it("creates a clear empty briefing during refresh", async () => {
    const { service, vault } = createService();
    await service.initialize();

    const briefing = vault.getAbstractFileByPath(service.briefingPath());
    expect(briefing).toBeInstanceOf(obsidianMock.MockTFile);
    expect(await vault.read(briefing as InstanceType<typeof obsidianMock.MockTFile>))
      .toContain("_No non-archived objectives are currently indexed._");
  });

  it("regenerates every dashboard task with scannable title, status, project, details, and history", async () => {
    const { service, vault } = createService();
    await service.initialize();
    await service.createProject("Enrollment");
    const assigned = await service.createTask({
      taskId: "tsk_briefing_assigned",
      title: "Prepare weekly enrollment report",
      details: "Confirm the MIS totals with PRIE.",
      status: "waiting",
      due: "2026-08-21",
      project: "Enrollment",
      delegatedTo: "Dara"
    });
    await service.appendUpdate(assigned.record.task_id, {
      actor: "Franklin",
      type: "update",
      text: "PRIE sent the corrected enrollment extract."
    });
    await service.createTask({
      taskId: "tsk_briefing_unassigned",
      title: "Review unassigned follow-up",
      details: "Keep this visible without a project.",
      status: "do-first"
    });

    const briefing = await service.refreshBriefingNote(new Date("2026-08-16T20:00:00.000Z"));
    const markdown = await vault.read(briefing as unknown as InstanceType<typeof obsidianMock.MockTFile>);
    expect(markdown).toContain("task_count: 2");
    expect(markdown).toMatch(/### \[\[.*Prepare weekly enrollment report\]\][\s\S]*\*\*Status:\*\* Waiting[\s\S]*\*\*Project:\*\* #project\/Enrollment/);
    expect(markdown).toMatch(/### \[\[.*Review unassigned follow-up\]\][\s\S]*\*\*Status:\*\* Do First/);
    expect(markdown).toContain("**Due:** Aug 21, 2026");
    expect(markdown).toContain("**Delegated:** Dara");
    expect(markdown).toContain("Confirm the MIS totals with PRIE.");
    expect(markdown).toContain("PRIE sent the corrected enrollment extract.");
    expect(markdown).not.toContain("Objectives and projects");
    expect(markdown).not.toContain("Project tag status");
    expect(markdown).toContain("generated_at: 2026-08-16T20:00:00.000Z");
  });

  it("surfaces an explicit briefing write failure to the open-note action", async () => {
    const { service, vault } = createService();
    await service.initialize();
    vault.failNextWriteTarget = service.briefingPath();

    await expect(service.refreshBriefingNote()).rejects.toThrow("Simulated write failure");
  });
});

describe("People persistence and agenda publication",()=>{
  it("persists associations without moving or retagging and replaces the export on deselection or completion",async()=>{
    const {service,vault}=createService();
    await vault.createFolder("05 People/Agenda Items");
    await vault.create("05 People/Agenda Items/_roster.json",JSON.stringify({members:["Leyla Recinos","Dr. Carter","CalWORKs Team"]}));
    await service.initialize();
    const task=await service.createTask({title:"People acceptance",project:"Existing project",details:"Keep notes and existing tags."});
    const original=await vault.read(task.taskFile as never); const originalRecord=parseTaskMarkdown(original).record;
    expect(service.peopleNames()).toEqual(["Dr. Carter","Leyla Recinos"]);
    await service.changePeople(task.record.task_id,["Leyla Recinos"],false);
    await service.refresh();
    expect(service.getById(task.record.task_id).record.people).toEqual(["Leyla Recinos"]);
    expect(service.getById(task.record.task_id).record.agenda_selected).toBe(false);
    const unselectedExport = JSON.parse((vault.getAbstractFileByPath("05 People/Agenda Items/_objectives.json") as InstanceType<typeof obsidianMock.MockTFile>).content);
    expect(unselectedExport.objectives).toEqual([]);
    await service.changePeople(task.record.task_id,["Leyla Recinos","Dr. Carter"],true);
    const saved=service.getById(task.record.task_id);
    expect(saved.taskFile.path).toBe(task.taskFile.path);expect(saved.record.tags).toEqual(originalRecord.tags);expect(saved.record.project).toBe(originalRecord.project);
    const snapshot=()=>JSON.parse((vault.getAbstractFileByPath("05 People/Agenda Items/_objectives.json") as InstanceType<typeof obsidianMock.MockTFile>).content);
    expect(snapshot().objectives[0].people).toEqual(["Leyla Recinos","Dr. Carter"]);
    await service.refresh();expect(service.getById(task.record.task_id).record.agenda_selected).toBe(true);
    await service.changePeople(task.record.task_id,["Leyla Recinos"],false);expect(snapshot().objectives).toEqual([]);
    await service.changePeople(task.record.task_id,["Leyla Recinos"],true);
    await service.changeStatus(task.record.task_id,"completed");expect(snapshot().objectives).toEqual([]);
  });
});

it("persists browser People through protocol normalization, workspace creation and refresh", async () => {
 const {service,vault}=createService();
 await service.initialize();
 const payload=normalizeProtocolPayload({version:2,action:"create-task-note",title:"People capture",details:"Keep these details",status:"Waiting",people:["Alex Rivera","Sam Lee"],tags:["task"],source:{title:"Source",url:"https://example.com",sourceKind:"web"}});
 if(payload.action!=="create-tasks") throw new Error("Unexpected payload");
 const task=await service.createFromClip(payload.items[0],payload.request_id,payload.created_at);
 await service.refresh();
 const saved=parseTaskMarkdown(await vault.read(task.taskFile as never));
 expect(saved.record.people).toEqual(["Alex Rivera","Sam Lee"]);
 expect(saved.record.project).toBe("");
 expect(saved.record.status).toBe("waiting");
 expect(saved.record.agenda_selected).toBe(true);
 expect(saved.body).toContain("Keep these details");
 expect(service.getById(task.record.task_id).record.people).toEqual(["Alex Rivera","Sam Lee"]);
});

it("defaults first People assignment on without changing existing opt-outs or untouched legacy files", async () => {
  const {service,vault}=createService();
  await vault.createFolder("05 People/Agenda Items");
  await service.initialize();
  const fresh=await service.createTask({title:"New default"});
  expect(fresh.record.agenda_selected).toBe(true);
  await service.changePeople(fresh.record.task_id,["Leyla Recinos"]);
  expect(service.getById(fresh.record.task_id).record.agenda_selected).toBe(true);
  await service.changePeople(fresh.record.task_id,["Leyla Recinos"],false);
  await service.refresh();
  await service.changePeople(fresh.record.task_id,["Leyla Recinos","Dr. Carter"]);
  expect(service.getById(fresh.record.task_id).record.agenda_selected).toBe(false);
  await service.changePeople(fresh.record.task_id,[]);
  await service.changePeople(fresh.record.task_id,["Leyla Recinos"]);
  expect(service.getById(fresh.record.task_id).record.agenda_selected).toBe(false);
  const legacy=await service.createTask({title:"Legacy empty"});
  const markdown=(await vault.read(legacy.taskFile as never)).replace("agenda_selected: true","agenda_selected: false");
  await vault.modify(legacy.taskFile as never,markdown);
  await service.refresh();
  expect(await vault.read(legacy.taskFile as never)).toBe(markdown);
  await service.changePeople(legacy.record.task_id,[]);
  expect(service.getById(legacy.record.task_id).record.agenda_selected).toBe(false);
  await service.changePeople(legacy.record.task_id,["Leyla Recinos"]);
  expect(service.getById(legacy.record.task_id).record.agenda_selected).toBe(true);
  const associated=await service.createTask({title:"Legacy associated",people:["Leyla Recinos"]});
  const old=(await vault.read(associated.taskFile as never)).replace("agenda_selected: true","agenda_selected: false");
  await vault.modify(associated.taskFile as never,old); await service.refresh();
  await service.changePeople(associated.record.task_id,["Leyla Recinos","Dr. Carter"]);
  expect(service.getById(associated.record.task_id).record.agenda_selected).toBe(false);
});


describe("objective discovery and duplicate safety", () => {
  it("keeps active copies visible regardless of discovery order and blocks ambiguous edits", async () => {
    for (const archiveFirst of [true, false]) {
      const { service, vault } = createService();
      const record = createTaskRecord({ taskId: "tsk_duplicate_safety", title: "Preserve both", status: "on-hold" });
      const paths = ["08 Tasks/Archive/Preserve both/task.md", "08 Tasks/Inbox/Files/Preserve both/task.md"];
      if (!archiveFirst) paths.reverse();
      for (const path of paths) await vault.create(path, renderTaskMarkdown(record, path));
      await service.refresh();
      expect(service.list()).toHaveLength(1);
      expect(service.list()[0].taskFile.path).toContain("Inbox/Files");
      await expect(service.changeStatus(record.task_id, "completed")).rejects.toThrow("conflicting copies");
      for (const path of paths) expect(await vault.read(vault.getAbstractFileByPath(path) as never)).toContain(path);
    }
  });

  it("indexes Files bundles and preserves identity and attachments through repeated archive/reopen", async () => {
    const { service, vault } = createService();
    await service.initialize();
    const record = createTaskRecord({ taskId: "tsk_files_cycles", title: "Recovered objective", status: "inbox" });
    const root = "08 Tasks/Inbox/Files/Recovered objective";
    await vault.create(`${root}/task.md`, renderTaskMarkdown(record, "Source-backed recovery notes"));
    await vault.create(`${root}/updates.md`, renderUpdatesMarkdown());
    await vault.createFolder(`${root}/Files`);
    await vault.create(`${root}/Files/evidence.txt`, "Unique evidence");
    await service.refresh();
    expect(service.getById(record.task_id).record.status).toBe("inbox");
    for (let cycle = 0; cycle < 2; cycle++) {
      await service.changeStatus(record.task_id, "archived");
      await service.changeStatus(record.task_id, "inbox");
      expect(service.list({ includeArchived: true }).filter(t => t.record.task_id === record.task_id)).toHaveLength(1);
      expect(vault.getFiles().filter(f => f.name === "task.md")).toHaveLength(1);
      expect(vault.getFiles().filter(f => f.content === "Unique evidence")).toHaveLength(1);
    }
  });
});


it("reserves explicit objective IDs across overlapping creation requests", async () => {
  const { service, vault } = createService(); await service.initialize();
  const results = await Promise.allSettled([
    service.createTask({ taskId: "tsk_concurrent_id", title: "First copy" }),
    service.createTask({ taskId: "tsk_concurrent_id", title: "Second copy" })
  ]);
  expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
  expect(results.filter(r => r.status === "rejected")).toHaveLength(1);
  expect(vault.getFiles().filter(f => f.name === "task.md")).toHaveLength(1);
});


it("archives and restores in place repeatedly, serializes competing requests, and preserves unknown metadata and hidden/shared/nested files", async () => {
  const {service,vault}=createService(); await service.initialize();
  const task=await service.createTask({taskId:"tsk_status_cycles", title:"Status cycles",status:"waiting"});
  const path=task.taskFile.path, history=task.updatesFile!.path;
  const original=await vault.read(task.taskFile as never);
  await vault.modify(task.taskFile as never,original.replace("schema_version:","custom_metadata: {important: true}\nschema_version:"));
  const files=["08 Tasks/Inbox/Files/Status cycles/nested/deep/evidence.bin","08 Tasks/Inbox/Files/Status cycles/.private","Shared/reference.md"];
  for(const f of files) await vault.create(f,`bytes:${f}`);
  vault.hiddenFiles.add("08 Tasks/Inbox/Files/Status cycles/.hidden-dir/secret");
  await service.refresh();
  for(let cycle=0;cycle<3;cycle++) {
    await Promise.all([service.changeStatus(task.record.task_id,"archived"), service.changeStatus(task.record.task_id,"archived")]);
    expect(service.list().find(t=>t.record.task_id===task.record.task_id)?.record.status).toBe("completed");
    expect(service.getById(task.record.task_id).record.completed_from_status).toBe("waiting");
    await service.restoreTask(task.record.task_id);
    expect(service.getById(task.record.task_id).record.status).toBe("waiting");
    expect(service.getById(task.record.task_id).taskFile.path).toBe(path);
    expect(service.getById(task.record.task_id).updatesFile!.path).toBe(history);
    for(const f of files) expect((vault.getAbstractFileByPath(f) as any).content).toBe(`bytes:${f}`);
  }
  expect(await vault.read(task.taskFile as never)).toContain("custom_metadata:");
  expect((await vault.read(task.updatesFile as never)).match(/Status changed from waiting to completed/g)).toHaveLength(3);
  expect(vault.hiddenFiles.size).toBe(1);
});

it("restores legacy archived records to Inbox when previous status is unknown, without relocating",async()=>{
  const {service,vault}=createService(); await service.initialize();
  const record=createTaskRecord({taskId:"tsk_old_archived",title:"Old archive",status:"archived"});
  const path="08 Tasks/Archive/Old archive/task.md";
  await vault.create(path,renderTaskMarkdown(record)); await service.refresh();
  const restored=await service.restoreTask(record.task_id);
  expect(restored.record.status).toBe("inbox");expect(restored.taskFile.path).toBe(path);expect(restored.archived).toBe(false);
});

it("restores a known legacy status from history and preserves completed timestamps through archive",async()=>{
  const {service,vault}=createService();await service.initialize();
  const task=await service.createTask({taskId:"tsk_completed_restore",title:"Completed restore",status:"completed"});
  const completed=task.record.completed_at;
  await service.changeStatus(task.record.task_id,"archived");
  const restored=await service.restoreTask(task.record.task_id);
  expect(restored.record.status).toBe("inbox");expect(restored.record.completed_at).toBe("");expect(completed).toBeTruthy();
  const record=createTaskRecord({taskId:"tsk_history_restore",title:"History restore",status:"archived"});
  const root="08 Tasks/Archive/History restore";
  await vault.create(root+"/task.md",renderTaskMarkdown(record));
  await vault.create(root+"/updates.md","# Updates\n\n### 2026-01-02 09:00 — Franklin\n\n- Type: `archived`\n- Status: `waiting` → `archived`\n\nArchived.\n");
  await service.refresh();expect((await service.restoreTask(record.task_id)).record.status).toBe("waiting");
});

 it("exposes legacy archived records as Completed and preserves Inbox exceptions on refresh", async()=>{
 const {service,vault}=createService(); await service.initialize();
 for(let n=0;n<18;n++){const record=createTaskRecord({taskId:`tsk_inbox_exception_${n}`,title:`Exception ${n}`,status:"inbox"}); await vault.create(`08 Tasks/Inbox/Files/Exception ${n}/task.md`,renderTaskMarkdown(record));}
 const record=createTaskRecord({taskId:"tsk_legacy_completed_visibility",title:"Legacy completed",status:"archived"});
 const path="08 Tasks/Archive/Legacy/task.md"; const original=renderTaskMarkdown(record);await vault.create(path,original);await service.refresh();
 expect(service.list().filter(t=>t.record.status==="inbox")).toHaveLength(18);
 expect(service.getById(record.task_id).record.status).toBe("completed");
 expect(service.getById(record.task_id).archived).toBe(false);
 expect(await vault.read(vault.getAbstractFileByPath(path) as never)).toBe(original);
 });

it("rolls history back after an interrupted completion write and permits a clean retry",async()=>{
 const {service,vault}=createService();await service.initialize();
 const task=await service.createTask({taskId:"tsk_completion_interruption",title:"Interrupted completion",status:"waiting"});
 const beforeTask=await vault.read(task.taskFile as never),beforeHistory=await vault.read(task.updatesFile as never);
 vault.failNextWriteTarget=task.taskFile.path;
 await expect(service.changeStatus(task.record.task_id,"completed")).rejects.toThrow("Simulated write failure");
 expect(await vault.read(task.taskFile as never)).toBe(beforeTask);
 expect(await vault.read(task.updatesFile as never)).toBe(beforeHistory);
 await service.changeStatus(task.record.task_id,"completed");
 expect(service.getById(task.record.task_id).record.status).toBe("completed");
 expect(service.getById(task.record.task_id).taskFile.path).toBe(task.taskFile.path);
 await service.restoreTask(task.record.task_id);
 expect(service.getById(task.record.task_id).record.status).toBe("waiting");
});


it.each([undefined, "02 Programs/QA Fixture"])("creation waits for a superseding scan with destination %s", async (destination) => {
  const {service,vault}=createService(); await service.initialize();
  await service.createTask({title:"Existing scan anchor"});
  if(destination) await vault.createFolder(destination);
  const original=vault.cachedRead.bind(vault);
  let trigger=true, blockOnce=true, settled=false;
  let release!:()=>void;
  const gate=new Promise<void>(resolve=>release=resolve);
  let newer:Promise<void>|undefined;
  vault.cachedRead=async(file) => {
    if(trigger) {trigger=false; newer=service.refresh();}
    else if(blockOnce) {blockOnce=false; await gate;}
    return original(file);
  };
  const creating=service.createTasks([{title:"Create during scan", people:["Fixture Person"],agendaSelected:false,destination}, {title:"Batch second objective",agendaSelected:false,destination}]);
  void creating.then(()=>settled=true,()=>settled=true);
  await new Promise(resolve=>setTimeout(resolve,20));
  const returnedBeforeLatestScan=settled;
  release();
  const results=await creating;
  await newer;
  expect(returnedBeforeLatestScan).toBe(false);
  expect(results).toHaveLength(2);
  expect(service.getById(results[0].record.task_id).record.people).toEqual(["Fixture Person"]);
  expect(vault.getFiles().filter(f=>f.name==="task.md")).toHaveLength(3);
});


it("filters Completed by saved status across refreshes without rewriting source records", async () => {
  const { service, vault } = createService();
  await service.initialize();
  const fixtures = [
    { title: "Saved Archived", status: "archived", legacy_archive_status: "" },
    { title: "Saved Completed", status: "completed", legacy_archive_status: "" },
    { title: "Completed with history", status: "completed", legacy_archive_status: "archived" },
    { title: "Open with history", status: "waiting", legacy_archive_status: "archived" }
  ] as const;
  const sources: { id: string; path: string; text: string }[] = [];
  for (const [i, fixture] of fixtures.entries()) {
    const record = { ...createTaskRecord({ taskId: `tsk_saved_status_${i}`, title: fixture.title, status: fixture.status }),
      legacy_archive_status: fixture.legacy_archive_status, legacy_archived_at: "2026-10-01T00:00:00Z" };
    const path = `08 Tasks/Archive/Fixture ${i}/task.md`;
    const text = renderTaskMarkdown(record);
    await vault.create(path, text);
    sources.push({ id: record.task_id, path, text });
  }
  for (let scan = 0; scan < 2; scan++) {
    await service.refresh();
    const tasks = sources.map(source => service.getById(source.id));
    expect(tasks.map(task => matchesHomeScope(task.record, "completed"))).toEqual([false, true, true, false]);
    expect(tasks.map(task => taskMatchesView(task.record, "completed"))).toEqual([false, true, true, false]);
    expect(countTasksForView(tasks.map(task => task.record), "completed")).toBe(2);
    expect(filterHomeTasks(tasks, "completed", "Saved Archived", "", "", "updated")).toEqual([]);
    expect(filterHomeTasks(tasks, "completed", "", "", "", "updated")).toHaveLength(2);
    for (const source of sources) expect(await vault.read(vault.getAbstractFileByPath(source.path) as never)).toBe(source.text);
    expect(renderTaskMarkdown(tasks[0].record)).not.toContain("__fjgSourceArchived");
  }
  // Explicit completion must clear the derived archive-origin marker on the next scan.
  await service.changeStatus(sources[0].id, "completed");
  const completed = service.getById(sources[0].id);
  expect(completed.taskFile.path).toBe(sources[0].path);
  expect(matchesHomeScope(completed.record, "completed")).toBe(true);
  expect(taskMatchesView(completed.record, "completed")).toBe(true);
});

it("updates Inbox folder membership after creation and relocation without changing metadata or files", async () => {
  const {service,vault}=createService(); await service.initialize();
  await vault.createFolder("02 Programs/Veterans");
  const inside=await service.createTask({title:"Inbox location fixture",status:"waiting"});
  const matches=(id:string) => { const t=service.getById(id); return taskMatchesView(t.record,"no-project",undefined,t.statusAssigned,t.taskFile.path); };
  expect(matches(inside.record.task_id)).toBe(true);
  const note=await service.createRelatedNote(inside.record.task_id,"Evidence","Retain attachment bytes");
  const original=await vault.read(note as never);
  const moved=await service.relocateTask(inside.record.task_id,"02 Programs/Veterans");
  expect(matches(inside.record.task_id)).toBe(false);
  expect(moved.record.status).toBe("waiting");
  expect(moved.record.task_id).toBe(inside.record.task_id);
  expect(moved.record.tags).toEqual(inside.record.tags);
  expect(await vault.read(vault.getAbstractFileByPath(moved.record.related_files[0]) as never)).toBe(original);
  expect(taskMatchesView(moved.record,"all-open",undefined,true,moved.taskFile.path)).toBe(true);
  const filed=await service.createTask({title:"Chosen destination fixture",destination:"02 Programs/Veterans",status:"inbox"});
  expect(matches(filed.record.task_id)).toBe(false);
  expect(taskMatchesView(filed.record,"inbox",undefined,true,filed.taskFile.path)).toBe(true);
});

it("keeps Completed state and attachments when moving an Inbox folder objective to a Program", async () => {
 const {service,vault}=createService();await service.initialize();await vault.createFolder("02 Programs/Delete QA");
 const task=await service.createTask({title:"Completed move fixture",status:"completed"});
 const file=await service.createRelatedNote(task.record.task_id,"Evidence","Keep completed evidence");
 const originalBytes=await vault.read(file as never);
 expect(taskMatchesView(task.record,"no-project",undefined,true,task.taskFile.path)).toBe(true);
 const moved=await service.relocateTask(task.record.task_id,"02 Programs/Delete QA");
 expect(moved.record.status).toBe("completed");expect(moved.record.task_id).toBe(task.record.task_id);
 expect(taskMatchesView(moved.record,"no-project",undefined,true,moved.taskFile.path)).toBe(false);
 expect(taskMatchesView(moved.record,"completed",undefined,true,moved.taskFile.path)).toBe(true);
 expect(await vault.read(vault.getAbstractFileByPath(moved.record.related_files[0]) as never)).toBe(originalBytes);
});


describe("converted original identity",()=>{
 it("retains open source state and durable IDs, excludes Completed, and is repeat-safe",async()=>{
  const {service,vault}=createService();await service.initialize();
  const source=await service.createTask({title:"Converted fixture",status:"waiting",details:"Source notes"});
  const parent=await service.createTask({title:"Parent fixture"});
  await service.appendUpdate(source.record.task_id,{actor:"Test",text:"Preserved update"});
  const history=await vault.read(source.updatesFile as never);
  await service.createRelatedNote(source.record.task_id,"Proof","exact evidence");
  for(const task of [source,parent]){const content=await vault.read(task.taskFile as never);await vault.modify(task.taskFile as never,content.replace("---\n","---\ncustom_conversion_evidence: preserve-me # user comment\n"));}
  await service.refresh();
  const first=service.convertTaskToSubtask(source.record.task_id,parent.record.task_id);
  await expect(service.convertTaskToSubtask(source.record.task_id,parent.record.task_id)).rejects.toThrow("progress");await first;
  const original=service.getById(source.record.task_id),action=service.getById(parent.record.task_id).record.subtasks[0];
  expect(original.record.status).toBe("waiting");expect(original.record.completed_at).toBe("");
  expect(original.record.converted_to).toMatchObject({parent_task_id:parent.record.task_id,action_id:action.id});
  expect(await vault.read(source.updatesFile as never)).toBe(history);
  expect(action).toMatchObject({status:"waiting",completed:false,source_task_id:source.record.task_id});
  expect(action.history).toBe(history);expect(action.notes).toContain("Source notes");
  expect(await vault.read(service.subtaskFiles(parent.record.task_id,action.id)[0] as never)).toContain("exact evidence");
  expect(taskMatchesView(original.record,"completed")).toBe(false);expect(matchesHomeScope(original.record,"completed")).toBe(false);
  expect(taskMatchesView(original.record,"converted")).toBe(true);expect(matchesHomeScope(original.record,"all")).toBe(true);
  await service.convertTaskToSubtask(source.record.task_id,parent.record.task_id);
  expect(service.getById(parent.record.task_id).record.subtasks).toEqual([action]);
  const saved=await vault.read(source.taskFile as never);expect(saved).toContain("converted_to:");expect(saved).not.toContain("__fjgConversionLinks");
  expect(saved).toContain("custom_conversion_evidence: preserve-me # user comment");
  expect(await vault.read(parent.taskFile as never)).toContain("custom_conversion_evidence: preserve-me # user comment");
 });
 it("recognizes historical ID backlinks without writing originals or matching titles",async()=>{
  const {service,vault}=createService();await service.initialize();
  const source=await service.createTask({title:"Same title",status:"completed"});
  const ordinary=await service.createTask({title:"Same title",status:"completed"});
  const parent=await service.createTask({title:"Historical parent"});const a=await service.addSubtask(parent.record.task_id,"Different action title");
  const doc=parseTaskMarkdown(await vault.read(parent.taskFile as never));
  await vault.modify(parent.taskFile as never,renderTaskMarkdown(updateTaskFields(doc.record,{subtasks:[{...a,source_task_id:source.record.task_id,status:"do-soon",completed:false}]}),doc.body));
  const before=await vault.read(source.taskFile as never);await service.refresh();
  expect(await vault.read(source.taskFile as never)).toBe(before);
  expect(taskMatchesView(service.getById(source.record.task_id).record,"completed")).toBe(false);
  expect(taskMatchesView(service.getById(source.record.task_id).record,"converted")).toBe(true);
  expect(taskMatchesView(service.getById(ordinary.record.task_id).record,"completed")).toBe(true);
  expect(matchesHomeScope(service.getById(ordinary.record.task_id).record,"completed")).toBe(true);
 });
 it("retains a missing-parent marker and blocks recreation rather than duplicating an action",async()=>{
  const {service,vault}=createService();await service.initialize();const source=await service.createTask({title:"Orphan provenance"});const parent=await service.createTask({title:"New parent"});
  const doc=parseTaskMarkdown(await vault.read(source.taskFile as never));await vault.modify(source.taskFile as never,renderTaskMarkdown({...doc.record,converted_to:{parent_task_id:"missing",action_id:"missing",converted_at:"2026-10-29T00:00:00Z"}},doc.body));await service.refresh();
  expect(taskMatchesView(service.getById(source.record.task_id).record,"converted")).toBe(true);
  await expect(service.convertTaskToSubtask(source.record.task_id,parent.record.task_id)).rejects.toThrow("unavailable");
  expect(service.getById(parent.record.task_id).record.subtasks).toHaveLength(0);
 });
});


it("coalesces concurrent refresh requests without overlapping scans or stale completion",async()=>{
 const {service,vault}=createService();await service.initialize();await service.createTask({title:"Refresh fixture"});
 const original=vault.cachedRead.bind(vault);let active=0,max=0,release!:()=>void,block=true;
 const gate=new Promise<void>(r=>release=r);
 vault.cachedRead=async file=>{active++;max=Math.max(max,active);try{if(block){block=false;await gate;}return await original(file);}finally{active--;}};
 const first=service.refresh();await new Promise(r=>setTimeout(r,0));
 const requests=Array.from({length:15},()=>service.refresh());
 expect(requests.every(p=>p===first)).toBe(true);release();await Promise.all([first,...requests]);
 expect(max).toBe(1);expect(service.list().some(t=>t.record.title==="Refresh fixture")).toBe(true);
 await service.refresh();expect(max).toBe(1);
});
it("allows refresh retry after a failed scan",async()=>{
 const {service}=createService();await service.initialize();
 const scan=vi.spyOn(service as any,"scanWorkspace").mockRejectedValueOnce(new Error("fixture scan failure"));
 await expect(service.refresh()).rejects.toThrow("fixture scan failure");await service.refresh();expect(scan).toHaveBeenCalledTimes(2);
});

it("managed Move preserves custom metadata and uses current-text reference updates",async()=>{
 const {service,vault,app}=createService();await service.initialize();await vault.createFolder("02 Programs/QA Fixture");
 const task=await service.createTask({title:"Move custom metadata",status:"completed"});
 const raw=await vault.read(task.taskFile as never);await vault.modify(task.taskFile as never,raw.replace("---\n","---\ncustom_move_field: preserve # user comment\n"));
 const rename=vi.spyOn(vault,"rename");await service.refresh();
 const moved=await service.relocateTask(task.record.task_id,"02 Programs/QA Fixture");
 expect(await vault.read(moved.taskFile as never)).toContain("custom_move_field: preserve # user comment");
 expect(moved.record.status).toBe("completed");expect(rename).toHaveBeenCalled();
});
it("rolls back Move metadata and folders after a reference processing failure",async()=>{
 const {service,vault}=createService();await service.initialize();await vault.createFolder("02 Programs/QA Fixture");
 const task=await service.createTask({title:"Rollback reference fixture"});const path=task.taskFile.path,raw=await vault.read(task.taskFile as never);
 const process=vault.process.bind(vault);let n=0;
 vi.spyOn(vault,"process").mockImplementation(async(file,fn)=>{if(++n===3)throw Error("Reference processing unavailable");return process(file,fn);});
 await expect(service.relocateTask(task.record.task_id,"02 Programs/QA Fixture")).rejects.toThrow("Reference processing unavailable");
 expect(service.getById(task.record.task_id).taskFile.path).toBe(path);expect(await vault.read(task.taskFile as never)).toBe(raw);
});
it("does not overwrite a concurrent edit when Move rollback needs attention",async()=>{
 const {service,vault}=createService();await service.initialize();await vault.createFolder("02 Programs/QA Fixture");
 const task=await service.createTask({title:"Concurrent rollback fixture"});const process=vault.process.bind(vault);let n=0;
 vi.spyOn(vault,"process").mockImplementation(async(file,fn)=>{if(++n===3){await vault.modify(task.taskFile as never,(await vault.read(task.taskFile as never))+"\nConcurrent user content\n");throw Error("Injected failure");}return process(file,fn);});
 await expect(service.relocateTask(task.record.task_id,"02 Programs/QA Fixture")).rejects.toThrow("rollback needs attention");
 expect(await vault.read(task.taskFile as never)).toContain("Concurrent user content");
});

it("checked context reads current records and relocated paths without writing vault data",async()=>{
 const {service,vault}=createService();await service.initialize();
 const task=await service.createTask({title:'Checked source'}),selection=new ObjectiveSelection();
 selection.set(task.record.task_id,'no-project',true);
 await vault.createFolder('02 Programs/Selection Test');await service.relocateTask(task.record.task_id,'02 Programs/Selection Test');
 const moved=service.getById(task.record.task_id);
 const current=parseTaskMarkdown(await vault.read(moved.taskFile as never));
 await vault.modify(moved.taskFile as never,renderTaskMarkdown(updateTaskFields(current.record,{title:'Fresh title'}),current.body));
 const write=vi.spyOn(vault,'modify'),create=vi.spyOn(vault,'create'),remove=vi.spyOn(vault,'delete');
 const result=await service.checkedObjectiveContext(selection);
 expect(result.tasks[0]).toMatchObject({task_id:task.record.task_id,title:'Fresh title',path:moved.taskFile.path});
 expect(write).not.toHaveBeenCalled();expect(create).not.toHaveBeenCalled();expect(remove).not.toHaveBeenCalled();
 await vault.delete(moved.taskFile as never);await service.refresh();
 const missing=await service.checkedObjectiveContext(selection);expect(missing).toMatchObject({count:1,available_count:0});
});

describe("Move audit fixtures", () => {
  const destination = "02 Programs/Move audit";
  it("keeps source and destination unchanged when a same-ID conflict is indexed", async () => {
    const {service, vault} = createService();
    await service.initialize();
    await vault.createFolder(destination);
    const task = await service.createTask({taskId:"tsk_conflict_audit",title:"Conflict audit"});
    const originalPath=task.taskFile.path;
    const duplicatePath="03 Areas/Audit/Audit Tasks/Conflict audit/task.md";
    const original=await vault.read(task.taskFile as never);
    await vault.create(duplicatePath,original);
    await service.refresh();
    await expect(service.relocateTask(task.record.task_id,destination)).rejects.toThrow("conflicting copies");
    expect(await vault.read(vault.getAbstractFileByPath(originalPath) as never)).toBe(original);
    expect(await vault.read(vault.getAbstractFileByPath(duplicatePath) as never)).toBe(original);
    expect(vault.getAbstractFileByPath(`${destination}/Move audit Tasks/Conflict audit/task.md`)).toBeNull();
  });

  it("does not move when a sync conflict appeared since the last committed scan", async () => {
    const {service, vault} = createService();
    await service.initialize();
    await vault.createFolder(destination);
    const task = await service.createTask({taskId:"tsk_late_conflict",title:"Late conflict"});
    const originalPath=task.taskFile.path;
    const duplicatePath="03 Areas/Audit/Audit Tasks/Late conflict/task.md";
    const original=await vault.read(task.taskFile as never);
    await vault.create(duplicatePath,original); // Deliberately skip refresh, as if a sync event is queued.
    await expect(service.relocateTask(task.record.task_id,destination)).rejects.toThrow("conflicting copies");
    expect(vault.getAbstractFileByPath(originalPath)).not.toBeNull();
    expect(await vault.read(vault.getAbstractFileByPath(duplicatePath) as never)).toBe(original);
    expect(vault.getAbstractFileByPath(`${destination}/Move audit Tasks/Late conflict/task.md`)).toBeNull();
  });

  it("picks a unique folder for a different ID and rejects a repeat to the selected destination", async () => {
    const {service, vault} = createService();
    await service.initialize();
    await vault.createFolder(destination);
    const existing = `${destination}/Move audit Tasks/Same title`;
    await vault.createFolder(`${destination}/Move audit Tasks`);
    await vault.createFolder(existing);
    const unrelated = createTaskRecord({taskId:"tsk_existing_title",title:"Same title"});
    await vault.create(`${existing}/task.md`, renderTaskMarkdown(unrelated, "Keep existing objective."));
    const task = await service.createTask({taskId:"tsk_same_title_move",title:"Same title"});
    const moved = await service.relocateTask(task.record.task_id,destination);
    expect(moved.folderPath).not.toBe(existing);
    expect(moved.record.task_id).toBe(task.record.task_id);
    expect(service.getById(unrelated.task_id).taskFile.path).toBe(`${existing}/task.md`);
    await expect(service.relocateTask(task.record.task_id,destination)).rejects.toThrow("already in that folder");
    expect(service.list({includeArchived:true}).filter(item => item.record.task_id === task.record.task_id)).toHaveLength(1);
  });

  it("moves a legacy workspace ID, action, attachments, log and neighboring owned folder", async () => {
    const {service, vault} = createService();
    await service.initialize();
    await vault.createFolder(destination);
    const source="08 Tasks/Workspaces/Legacy audit";
    await vault.createFolder(source);
    await vault.createFolder(`${source}/attachments`);
    await vault.createFolder(`${source}/Drafts`);
    const id="tsk_legacy_audit";
    await vault.create(`${source}/attachments/Proof.pdf`,"Fixture attachment");
    await vault.create(`${source}/Drafts/Owned draft.md`,"Owned draft");
    const seed = updateTaskFields(createTaskRecord({taskId:id,title:"Legacy audit"}), {related_files:[`${source}/attachments/Proof.pdf`]});
    await vault.create(`${source}/task.md`,renderTaskMarkdown(seed,"User body"));
    await vault.create(`${source}/updates.md`,renderUpdatesMarkdown());
    await service.refresh();
    await service.addSubtask(id,"Retained action");
    await service.appendUpdate(id,{actor:"Test",text:"Retained historical entry"});
    const before = service.getById(id);
    expect(before.legacyWorkspace).toBe(true);
    const actionId = before.record.subtasks[0].id;
    const moved=await service.relocateTask(id,destination);
    expect(moved.record.task_id).toBe(id);
    expect(moved.record.subtasks[0].id).toBe(actionId);
    expect(moved.notes).toContain("User body");
    expect(moved.record.related_files).toEqual([`${moved.folderPath}/Files/Proof.pdf`]);
    expect(vault.getAbstractFileByPath(`${moved.folderPath}/Drafts/Owned draft.md`)).not.toBeNull();
    expect(vault.getAbstractFileByPath(source)).toBeNull();
    expect(await vault.read(moved.updatesFile as never)).toContain("Retained historical entry");
  });

  it("blocks another Move for the same ID until the first call finishes", async () => {
    const {service, vault} = createService();
    await service.initialize();
    await vault.createFolder(destination);
    const secondDestination = "03 Areas/Alternate";
    await vault.createFolder(secondDestination);
    const task = await service.createTask({taskId:"tsk_parallel_audit",title:"Parallel move"});
    const rename=vault.rename.bind(vault);
    let begin: () => void = () => {}, unblock: () => void = () => {};
    const reachedRename = new Promise<void>(resolve => { begin=resolve; });
    const proceed = new Promise<void>(resolve => { unblock=resolve; });
    let held=false;
    vi.spyOn(vault,"rename").mockImplementation(async (entry, path) => {
      if (!held) { held=true; begin(); await proceed; }
      return rename(entry,path);
    });
    const pending=service.relocateTask(task.record.task_id,destination);
    await reachedRename;
    try {
      await expect(service.relocateTask(task.record.task_id,secondDestination)).rejects.toThrow("already being moved");
    } finally {
      unblock();
    }
    const moved=await pending;
    expect(moved.taskFile.path.startsWith(destination + "/")).toBe(true);
    expect(vault.getAbstractFileByPath(secondDestination + "/Alternate Tasks")).toBeNull();
    await expect(service.relocateTask(task.record.task_id,secondDestination)).resolves.toMatchObject({
      folderPath: secondDestination + "/Alternate Tasks/Parallel move"
    });
  });
});

describe("Move final validation and cache-independent links", () => {
  const destination = "02 Programs/Move final audit";
  it("rolls back a completed rename when a late sync copy makes it ambiguous", async () => {
    const {service, vault} = createService();
    await service.initialize();
    await vault.createFolder(destination);
    const task = await service.createTask({taskId:"tsk_final_move_sync",title:"Final move sync"});
    const originalPath = task.taskFile.path;
    const original = await vault.read(task.taskFile as never);
    const logPath = task.updatesFile!.path;
    const log = await vault.read(task.updatesFile as never);
    const duplicatePath = "03 Areas/Audit/Audit Tasks/Final move sync/task.md";
    const target = destination + "/Move final audit Tasks/Final move sync";
    const rename = vault.rename.bind(vault);
    let injected = false;
    vi.spyOn(vault,"rename").mockImplementation(async (entry, path) => {
      await rename(entry,path);
      if (!injected && path === target) {
        injected = true;
        await vault.create(duplicatePath,original);
      }
    });
    await expect(service.relocateTask(task.record.task_id,destination)).rejects.toThrow("conflicting copies");
    expect(injected).toBe(true);
    expect(await vault.read(vault.getAbstractFileByPath(originalPath) as never)).toBe(original);
    expect(await vault.read(vault.getAbstractFileByPath(logPath) as never)).toBe(log);
    expect(await vault.read(vault.getAbstractFileByPath(duplicatePath) as never)).toBe(original);
    expect(vault.getAbstractFileByPath(target)).toBeNull();
  });

  it("repairs only explicit in-scope wikilinks when the backlinks cache is missing", async () => {
    const {service, vault} = createService();
    await service.initialize();
    await vault.createFolder(destination);
    const task = await service.createTask({taskId:"tsk_uncached_move_link",title:"Uncached link source"});
    const oldPath = task.taskFile.path.replace(/\.md$/,"");
    const link = `[[${oldPath}#Notes|Open objective]]`;
    const note = await vault.create("08 Tasks/Inbox/Files/In-scope reference.md",
      [link, "", `\`${link}\``, "", "\`\`\`markdown", link, "\`\`\`", "", "[[task]]", `[[${oldPath}/Missing]]`].join("\n"));
    const out = await vault.create("Other notes/Out-of-scope.md",link);
    const moved = await service.relocateTask(task.record.task_id,destination);
    const lines = (await vault.read(note)).split("\n");
    expect(lines[0]).toBe(`[[${moved.taskFile.path.replace(/\.md$/,"")}#Notes|Open objective]]`);
    expect(lines[2]).toBe(`\`${link}\``);
    expect(lines[5]).toBe(link);
    expect(lines[8]).toBe("[[task]]");
    expect(lines[9]).toBe(`[[${oldPath}/Missing]]`);
    expect(await vault.read(out)).toBe(link);
  });
});

describe("Readable objective filenames and Do First conversion", () => {
  it("pairs new Inbox and relocated files without changing legacy projects", async () => {
    const { service, vault } = createService(true);
    await service.initialize();
    await vault.createFolder("02 Programs/QA");
    const inbox = await service.createTask({ title: "Readable note" });
    const external = await service.createTask({ title: "Readable external", destination: "02 Programs/QA" });
    for (const [item, title] of [[inbox, "Readable note"], [external, "Readable external"]] as const) {
      expect(item.taskFile.name).toBe(title + " - Objective.md");
      expect(item.updatesFile?.name).toBe(title + " - Updates.md");
      expect((await service.appendUpdate(item.record.task_id, { actor: "Fixture", text: "History remains attached" })).updates[0].text)
        .toContain("History remains attached");
    }
    expect((await service.createProject("Legacy grouping")).projectFile.name).toBe("project.md");
  });

  it("renames only Do First objective files, preserving IDs, content and update history", async () => {
    const { service, vault } = createService();
    await service.initialize();
    await vault.createFolder("03 Areas/QA");
    const keep = await service.createTask({ title: "Keep generic", status: "waiting" });
    const inbox = await service.createTask({ title: "First inbox", status: "do-first" });
    const area = await service.createTask({ title: "First area", status: "do-first", destination: "03 Areas/QA" });
    const before = await vault.read(inbox.taskFile as never);
    const update = await vault.read(inbox.updatesFile as never);
    expect((await service.previewDoFirstFileNames()).groups).toHaveLength(2);
    const result = await service.renameDoFirstFiles();
    expect(result.renamed).toHaveLength(4);
    expect(result.skipped).toEqual([]);
    expect(service.getById(keep.record.task_id).taskFile.name).toBe("task.md");
    expect(service.getById(area.record.task_id).taskFile.name).toBe("First area - Objective.md");
    const saved = service.getById(inbox.record.task_id);
    expect(saved.taskFile.name).toBe("First inbox - Objective.md");
    expect(await vault.read(saved.taskFile as never)).toBe(before);
    expect(await vault.read(saved.updatesFile as never)).toBe(update);
    expect((await service.renameDoFirstFiles()).renamed).toEqual([]);
  });

  it("rolls back the update log if renaming the objective fails", async () => {
    const { service, vault } = createService();
    await service.initialize();
    const item = await service.createTask({ title: "Keep the pair", status: "do-first" });
    const from = item.updatesFile?.path ?? "";
    vault.failNextRenameTarget = "08 Tasks/Inbox/Tasks/Keep the pair/Keep the pair - Objective.md";
    const result = await service.renameDoFirstFiles();
    expect(result.renamed).toEqual([]);
    expect(result.skipped).toHaveLength(1);
    expect(service.getById(item.record.task_id).updatesFile?.path).toBe(from);
  });
});

it("renames objective files across statuses without changing those statuses or touching project definitions", async () => {
  const { service, vault } = createService();
  await service.initialize();
  await vault.createFolder("03 Areas/All Statuses");
  const statuses = ["do-first", "waiting", "completed", "inbox", "do-soon"] as const;
  const prior = await Promise.all(statuses.map(status => service.createTask({ title: "Example " + status, status })));
  const area = await service.createTask({ title: "Outside Inbox", status: "completed", destination: "03 Areas/All Statuses" });
  const project = await service.createProject("Leave this Project");
  const originalProjectPath = project.projectFile.path;
  const originalProject = await vault.read(project.projectFile as never);
  const preview = await service.previewObjectiveFileNames("all");
  expect(preview.groups).toHaveLength(6);
  const result = await service.renameObjectiveFiles("all");
  expect(result.renamed).toHaveLength(12);
  expect(result.skipped).toEqual([]);
  for (const old of [...prior,area]) {
    const current = service.getById(old.record.task_id);
    expect(current.record.status).toBe(old.record.status);
    expect(current.taskFile.name).toBe(old.record.title + " - Objective.md");
    expect(current.updatesFile?.name).toBe(old.record.title + " - Updates.md");
  }
  expect(project.projectFile.path).toBe(originalProjectPath);
  expect(await vault.read(project.projectFile as never)).toBe(originalProject);
  expect((await service.renameObjectiveFiles("all")).renamed).toHaveLength(0);
});

it("plans an objective independently of its deadline and refuses stale undo or a moved path", async () => {
  const {service,vault}=createService(true);
  await service.initialize();
  const item=await service.createTask({title:"Plan a workshop",due:"2026-12-06",initialActions:["Draft","Draft"]});
  const id=item.record.task_id;
  expect(item.record.subtasks.map(s=>s.attachment_folder)).toEqual(["Subtasks/Draft","Subtasks/Draft (2)"]);
  for (const action of item.record.subtasks) {
    expect(await vault.adapter.stat(service.subtaskFolder(id, action.id))).toEqual({type:"folder"});
  }
  const initial=await vault.read(item.taskFile as never);
  await vault.modify(item.taskFile as never,initial.replace("---\n","---\ncustom_note: keep me\n"));
  const planned=await service.changePlanningDay(id,"2026-11-27",item.taskFile.path,"");
  expect(planned.record).toMatchObject({task_id:id,due:"2026-12-06",status:"inbox",scheduled_for:"2026-11-27"});
  expect(await vault.read(item.taskFile as never)).toContain("custom_note: keep me");
  await expect(service.changePlanningDay(id,"",item.taskFile.path,"2026-11-28")).rejects.toThrow(/changed/);
  await expect(service.changePlanningDay(id,"2026-12-03","wrong/path.md")).rejects.toThrow(/changed/);
  await expect(service.changePlanningDay(id,"2026-02-31",item.taskFile.path)).rejects.toThrow(/valid/);
  expect((await service.changePlanningDay(id,"",item.taskFile.path,"2026-11-27")).record.scheduled_for).toBeUndefined();
});

it("bulk changes When across objectives and actions without touching deadlines, custom YAML or other actions", async () => {
  const {service,vault}=createService(true);
  await service.initialize();
  const first=await service.createTask({title:"Same title",due:"2027-01-01",scheduledFor:"2026-12-10",initialActions:["First","Second"]});
  const second=await service.createTask({title:"Same title",due:"2027-01-02"});
  const id=first.record.task_id, path=first.taskFile.path, action=first.record.subtasks[0];
  await service.updateSubtask(id,action.id,{due:"2027-01-03"});
  const source=await vault.read(first.taskFile as never);
  await vault.modify(first.taskFile as never,source
    .replace("---\n","---\ncustom_note: untouched # keep comment\n")
    .replace(/(    title: First)/,"$1\n    custom_action: retain"));
  const {whenTarget,invertWhenChanges}=await import("./bulk-when");
  const snapshot=[
    whenTarget(service.getById(id)),whenTarget(service.getById(id),service.getById(id).record.subtasks[0]),whenTarget(second)
  ];
  const process=vi.spyOn(vault,"process");
  const result=await service.bulkChangePlanningDays(snapshot.map(target=>({...target,day:"2026-12-14"})));
  expect(result.changed).toHaveLength(3);
  expect(result.skipped).toEqual([]);
  expect(process.mock.calls.filter(([file])=>file.path===path)).toHaveLength(1);
  expect(process.mock.calls.filter(([file])=>file.path===second.taskFile.path)).toHaveLength(1);
  expect(service.getById(id).record).toMatchObject({due:"2027-01-01",scheduled_for:"2026-12-14",status:"inbox"});
  expect(service.getById(id).record.subtasks[0]).toMatchObject({due:"2027-01-03",scheduled_for:"2026-12-14",title:"First"});
  expect(service.getById(id).record.subtasks[1].scheduled_for).toBeUndefined();
  expect(service.getById(second.record.task_id).record).toMatchObject({due:"2027-01-02",scheduled_for:"2026-12-14"});
  expect(await vault.read(first.taskFile as never)).toContain("custom_note: untouched # keep comment");
  expect(await vault.read(first.taskFile as never)).toContain("custom_action: retain");
  await service.changePlanningDay(second.record.task_id,"2026-12-16",second.taskFile.path,"2026-12-14");
  const undo=await service.bulkChangePlanningDays(invertWhenChanges(result.changed));
  expect(undo.changed).toHaveLength(2);
  expect(undo.skipped).toHaveLength(1);
  expect(service.getById(id).record.scheduled_for).toBe("2026-12-10");
  expect(service.getById(id).record.subtasks[0].scheduled_for).toBeUndefined();
  expect(service.getById(second.record.task_id).record.scheduled_for).toBe("2026-12-16");
});

it("bulk When rejects stale and closed targets, leaves sibling edits intact, and prevalidates the chosen date", async () => {
  const {service,vault}=createService(true);
  await service.initialize();
  const open=await service.createTask({title:"Open objective",initialActions:["Selected","Untouched"]});
  const done=await service.createTask({title:"Completed objective",status:"completed"});
  const {whenTarget}=await import("./bulk-when");
  const target=whenTarget(open,open.record.subtasks[0]);
  const day="2026-12-14";
  const before=await vault.read(open.taskFile as never);
  await expect(service.bulkChangePlanningDays([{...target,day:"2026-02-31"}])).rejects.toThrow(/valid/);
  const duplicate=await service.bulkChangePlanningDays([{...target,day},{...target,day}]);
  expect(duplicate.skipped).toHaveLength(2);
  expect(await vault.read(open.taskFile as never)).toBe(before);
  const result=await service.bulkChangePlanningDays([
    {...target,day},{...whenTarget(done),day},{...whenTarget(open),path:"moved.md",day}
  ]);
  expect(result.skipped).toHaveLength(3);
  expect(await vault.read(open.taskFile as never)).toBe(before);
  const success=await service.bulkChangePlanningDays([{...target,day}]);
  expect(success.changed).toHaveLength(1);
  expect(service.getById(open.record.task_id).record.scheduled_for).toBeUndefined();
  expect(service.getById(open.record.task_id).record.subtasks[1].scheduled_for).toBeUndefined();
});

it.each(["due","scheduled_for"] as const)("bulk clear removes only %s from selected objectives and actions and can be undone", async field => {
  const {service}=createService(true);
  await service.initialize();
  const objective=await service.createTask({title:"Clear only selected dates",due:"2026-12-15",scheduledFor:"2026-12-21",initialActions:["Selected","Unselected","Already blank"]});
  const id=objective.record.task_id;
  const [selected,unselected]=objective.record.subtasks;
  const {whenTarget,invertWhenChanges}=await import("./bulk-when");
  const other=field==="due"?"scheduled_for":"due";
  const save=field==="due"?service.bulkChangeDueDates.bind(service):service.bulkChangePlanningDays.bind(service);
  for(const action of [selected,unselected])await service.updateSubtask(id,action.id,{due:"2026-12-16"});
  const prepared=service.getById(id);
  await service.bulkChangePlanningDays(prepared.record.subtasks.slice(0,2).map(action=>({...whenTarget(prepared,action),day:"2026-12-23"})));
  const before=service.getById(id);
  const [first,second,alreadyBlank]=before.record.subtasks;
  const targets=[whenTarget(before,undefined,field),whenTarget(before,first,field),whenTarget(before,alreadyBlank,field)];
  const result=await save(targets.map(target=>({...target,day:""})));
  expect(result.changed).toHaveLength(2);
  expect(result.unchanged).toHaveLength(1);
  expect(result.skipped).toEqual([]);
  const after=service.getById(id).record;
  expect(after[field]||"").toBe("");
  expect(after[other]).toBe(before.record[other]);
  expect(after.subtasks[0][field]||"").toBe("");
  expect(after.subtasks[0][other]).toBe(first[other]);
  expect(after.subtasks[1]).toEqual(second);
  const undo=await save(invertWhenChanges(result.changed));
  expect(undo.changed).toHaveLength(2);
  expect(service.getById(id).record[field]).toBe(before.record[field]);
  expect(service.getById(id).record.subtasks[0][field]).toBe(first[field]);
});

it("bulk Due saves objectives and actions without changing their When dates, and undo only restores matching deadlines", async () => {
  const {service,vault}=createService(true);
  await service.initialize();
  const first=await service.createTask({title:"Objective one",due:"2026-12-15",scheduledFor:"2026-12-21",initialActions:["Selected","Unselected"]});
  const second=await service.createTask({title:"Objective two",scheduledFor:"2026-12-22"});
  const id=first.record.task_id, other=second.record.task_id;
  await service.updateSubtask(id,first.record.subtasks[0].id,{due:"2026-12-16"});
  const {whenTarget,invertWhenChanges}=await import("./bulk-when");
  const before=service.getById(id);
  await service.bulkChangePlanningDays([{...whenTarget(before,before.record.subtasks[0]),day:"2026-12-23"}]);
  const live=service.getById(id);
  const source=await vault.read(live.taskFile as never);
  await vault.modify(live.taskFile as never,source.replace("---\n","---\ncustom_date: untouched # preserve\n"));
  const targets=[whenTarget(live,undefined,"due"),whenTarget(live,live.record.subtasks[0],"due"),whenTarget(second,undefined,"due")];
  await expect(service.bulkChangeDueDates(targets.map(t=>({...t,day:"2027-02-29"})))).rejects.toThrow(/valid/);
  const process=vi.spyOn(vault,"process");
  const result=await service.bulkChangeDueDates(targets.map(t=>({...t,day:"2026-12-29"})));
  expect(result.changed).toHaveLength(3);
  expect(result.skipped).toEqual([]);
  expect(process.mock.calls.filter(([f])=>f.path===live.taskFile.path)).toHaveLength(1);
  expect(service.getById(id).record).toMatchObject({due:"2026-12-29",scheduled_for:"2026-12-21",status:"inbox"});
  expect(service.getById(id).record.subtasks[0]).toMatchObject({due:"2026-12-29",scheduled_for:"2026-12-23"});
  expect(service.getById(id).record.subtasks[1].due).toBe("");
  expect(service.getById(other).record).toMatchObject({due:"2026-12-29",scheduled_for:"2026-12-22"});
  expect(await vault.read(live.taskFile as never)).toContain("custom_date: untouched # preserve");
  await service.changeDueDate(other,"2026-12-30");
  const undo=await service.bulkChangeDueDates(invertWhenChanges(result.changed));
  expect(undo.changed).toHaveLength(2);
  expect(undo.skipped).toHaveLength(1);
  expect(service.getById(id).record.due).toBe("2026-12-15");
  expect(service.getById(id).record.subtasks[0].due).toBe("2026-12-16");
  expect(service.getById(other).record.due).toBe("2026-12-30");
});

it("bulk Due leaves closed and out-of-date targets alone and restores an initially blank due date", async () => {
  const {service}=createService(true);
  await service.initialize();
  const open=await service.createTask({title:"Open with no deadline"});
  const closed=await service.createTask({title:"Closed",status:"completed"});
  const {whenTarget,invertWhenChanges}=await import("./bulk-when");
  const day="2026-12-30";
  const target=whenTarget(open,undefined,"due");
  const result=await service.bulkChangeDueDates([
    {...target,day}, {...whenTarget(closed,undefined,"due"),day},
  ]);
  expect(result.changed).toHaveLength(1);
  expect(result.skipped).toHaveLength(1);
  expect((await service.bulkChangeDueDates([{...target,day}])).skipped).toHaveLength(1);
  const undo=await service.bulkChangeDueDates(invertWhenChanges(result.changed));
  expect(undo.changed).toHaveLength(1);
  expect(service.getById(open.record.task_id).record.due).toBe("");
});

it("bulk Status completes selected objectives and actions, logs objective history, and restores their prior states on undo", async () => {
  const {service,vault}=createService(true);
  await service.initialize();
  const first=await service.createTask({title:"Bulk status objective",status:"do-first",due:"2027-01-10",scheduledFor:"2027-01-06",initialActions:["Selected","Unselected"]});
  const second=await service.createTask({title:"Second objective",status:"waiting"});
  const id=first.record.task_id, selected=first.record.subtasks[0].id;
  await service.updateSubtask(id,selected,{status:"on-hold",due:"2027-01-12"});
  const {whenTarget}=await import("./bulk-when");
  const {invertStatusChanges}=await import("./bulk-status");
  const live=service.getById(id);
  const before=await vault.read(live.taskFile as never);
  await vault.modify(live.taskFile as never,before.replace("---\n","---\ncustom_state: retained # comment\n"));
  const targets=[whenTarget(live,undefined,"status"),whenTarget(live,live.record.subtasks[0],"status"),whenTarget(second,undefined,"status")];
  const result=await service.bulkChangeStatuses(targets.map(target=>({...target,status:"completed"})));
  expect(result.changed).toHaveLength(3);
  expect(result.skipped).toHaveLength(0);
  const done=service.getById(id);
  expect(done.record).toMatchObject({status:"completed",completed_from_status:"do-first",due:"2027-01-10",scheduled_for:"2027-01-06"});
  expect(done.record.completed_at).toBeTruthy();
  expect(done.record.subtasks[0]).toMatchObject({status:"completed",completed:true,due:"2027-01-12"});
  expect(done.record.subtasks[1]).toMatchObject({status:"do-soon",completed:false});
  expect(done.updatesFile).toBeTruthy();
  expect(await vault.read(done.updatesFile as never)).toContain("Changed by Bulk Status");
  expect(await vault.read(done.taskFile as never)).toContain("custom_state: retained # comment");
  await service.changeStatus(second.record.task_id,"ongoing");
  const undo=await service.bulkChangeStatuses(invertStatusChanges(result.changed));
  expect(undo.changed).toHaveLength(2);
  expect(undo.skipped).toHaveLength(1);
  const restored=service.getById(id).record;
  expect(restored).toMatchObject({status:"do-first",completed_at:"",due:"2027-01-10",scheduled_for:"2027-01-06"});
  expect(restored.completed_from_status).toBeUndefined();
  expect(restored.subtasks[0]).toMatchObject({status:"on-hold",completed:false,due:"2027-01-12"});
  expect(service.getById(second.record.task_id).record.status).toBe("ongoing");
});

it("bulk Status refuses archive or stale selections and can reopen a completed objective without losing its original completion metadata on undo", async () => {
  const {service,vault}=createService(true);
  await service.initialize();
  const item=await service.createTask({title:"Done earlier",status:"waiting",initialActions:["Action"]});
  const done=await service.changeStatus(item.record.task_id,"completed");
  const completion=done.record.completed_at;
  const {whenTarget}=await import("./bulk-when");
  const {invertStatusChanges}=await import("./bulk-status");
  const target=whenTarget(done,undefined,"status");
  const original=await vault.read(done.taskFile as never);
  await expect(service.bulkChangeStatuses([{...target,status:"archived"}])).rejects.toThrow(/cannot archive/);
  expect((await service.bulkChangeStatuses([{...target,prior:"inbox",status:"waiting"}])).skipped).toHaveLength(1);
  expect((await service.bulkChangeStatuses([{...whenTarget(done,done.record.subtasks[0],"status"),status:"waiting"}])).skipped).toHaveLength(1);
  expect(await vault.read(done.taskFile as never)).toBe(original);
  const result=await service.bulkChangeStatuses([{...target,status:"waiting"}]);
  expect(result.changed).toHaveLength(1);
  expect((await service.bulkChangeStatuses(invertStatusChanges(result.changed))).changed).toHaveLength(1);
  expect(service.getById(item.record.task_id).record).toMatchObject({status:"completed",completed_at:completion,completed_from_status:"waiting"});
});

it("bulk Status rolls back its history entry if the objective changes during the write", async () => {
  const {service,vault}=createService(true);
  await service.initialize();
  const item=await service.createTask({title:"Concurrent change"});
  const {whenTarget}=await import("./bulk-when");
  const id=item.record.task_id;
  const live=await service.changeStatus(id,"do-first");
  const original=await vault.read(live.taskFile as never), journal=await vault.read(live.updatesFile as never);
  const real=vault.process.bind(vault);
  const spy=vi.spyOn(vault,"process").mockImplementation(async (file,callback)=>{
    if(file.path===live.taskFile.path && (await vault.read(file))===original)
      await vault.modify(file,original+"\nConcurrent edit");
    return real(file,callback);
  });
  const result=await service.bulkChangeStatuses([{...whenTarget(live,undefined,"status"),status:"waiting"}]);
  spy.mockRestore();
  expect(result.skipped).toHaveLength(1);
  expect(result.changed).toHaveLength(0);
  expect(await vault.read(live.taskFile as never)).toBe(original+"\nConcurrent edit");
  expect(await vault.read(live.updatesFile as never)).toBe(journal);
});

describe("Action People assignments and agenda publication",()=>{
  it("changes only the exact action, persists through refresh and later edits, and exports independently of parent agenda selection",async()=>{
    const {service,vault}=createService();
    await vault.createFolder("05 People/Agenda Items");
    await vault.create("05 People/Agenda Items/_roster.json",JSON.stringify({members:["Fixture Alex","Fixture Sam"]}));
    await service.initialize();
    const parent=await service.createTask({title:"Parent fixture",people:["Parent Person"],agendaSelected:false});
    const id=parent.record.task_id;
    const first=await service.addSubtask(id,"Same action title",{due:"2027-01-08",notes:"Keep notes"});
    const second=await service.addSubtask(id,"Same action title");
    const target={id,observedPath:parent.taskFile.path,actionId:second.id};
    const snapshot=()=>JSON.parse((vault.getAbstractFileByPath("05 People/Agenda Items/_objectives.json") as InstanceType<typeof obsidianMock.MockTFile>).content);
    const old=service.getById(id).record;
    await service.changeActionPeople(target,[],["Fixture Alex"," fixture  alex ","Fixture Sam","Extra Person"]);
    let saved=service.getById(id).record;
    expect(saved.people).toEqual(old.people);
    expect(saved.agenda_selected).toBe(false);
    expect(saved.subtasks[0]).toEqual(old.subtasks[0]);
    expect(saved.subtasks[1]).toMatchObject({id:second.id,people:["Fixture Alex","Fixture Sam","Extra Person"],attachment_folder:second.attachment_folder});
    expect(service.peopleNames()).toContain("Extra Person");
    expect(snapshot().objectives).toEqual([]);
    expect(snapshot().actions).toEqual([{id:second.id,parentId:id,parentTitle:"Parent fixture",title:second.title,people:["Fixture Alex","Fixture Sam","Extra Person"],status:second.status,due:second.due,path:parent.taskFile.path}]);
    await expect(service.changeActionPeople(target,[],["Stale picker"])).rejects.toThrow(/changed/i);
    await service.refresh();
    await service.patchActionDetails(target,saved.subtasks[1],{title:second.title,due:"2027-01-09",status:second.status,notes:"Updated independently",scheduled_for:"",delegated_to:"Legacy delegate"});
    saved=service.getById(id).record;
    expect(saved.subtasks[1]).toMatchObject({people:["Fixture Alex","Fixture Sam","Extra Person"],delegated_to:"Legacy delegate",due:"2027-01-09"});
    expect(saved.subtasks[0].id).toBe(first.id);
    await service.updateSubtask(id,second.id,{status:"completed"});expect(snapshot().actions).toEqual([]);
    await service.updateSubtask(id,second.id,{status:"do-soon"});expect(snapshot().actions).toHaveLength(1);
    await service.changeActionPeople(target,["Fixture Alex","Fixture Sam","Extra Person"],[]);
    expect(service.getById(id).record.subtasks[1].people).toBeUndefined();
    expect(service.getById(id).record.subtasks[1].delegated_to).toBe("Legacy delegate");
    expect(snapshot().actions).toEqual([]);
    await service.changeActionPeople(target,[],["Fixture Alex"]);
    await service.changeStatus(id,"completed");expect(snapshot().actions).toEqual([]);
    await expect(service.changeActionPeople(target,["Fixture Alex"],["Fixture Sam"])).rejects.toThrow(/read-only/i);
  });
});

describe("Capture & Relate canonical bridge",()=>{
  it("creates and updates one source-linked action, refreshes agenda, preserves notes and deadlines when planning",async()=>{
    const {service,vault}=createService();
    await service.initialize();
    await vault.createFolder("05 People"); await vault.createFolder("05 People/Agenda Items");
    const task=await service.createTask({title:"Fixture objective",due:"2027-02-20"});
    const other=await service.createTask({title:"Other objective"});
    const id=task.record.task_id,path=task.taskFile.path;
    const source={sourcePath:"00 Inbox/Fixture capture.md",blockId:"fixture-source",title:"Captured idea",validate:async()=>true};
    expect(await service.readCapturedAction(id,path,source)).toBeNull();
    const created=await service.saveCapturedAction(id,path,source,{title:"Follow up",due:"2027-02-01",when:"2027-01-05",people:["Fixture Person"],notes:"Useful note",minutes:35},null);
    expect(created).toMatchObject({taskId:id,objectivePath:path,title:"Follow up",due:"2027-02-01",when:"2027-01-05",people:["Fixture Person"],minutes:35,notes:"Useful note\n\n[[00 Inbox/Fixture capture.md#^fixture-source]]"});
    expect(await service.readCapturedAction(id,path,source)).toEqual(created);
    await expect(service.saveCapturedAction(id,path,source,{title:"Duplicate"},null)).rejects.toThrow();
    await expect(service.saveCapturedAction(other.record.task_id,other.taskFile.path,source,{title:"Duplicate"},null)).rejects.toThrow();
    expect(await vault.adapter.stat(service.subtaskFolder(id,created.actionId))).toEqual({type:"folder"});
    await vault.process(task.taskFile as never,text=>text.replace("    history:", "    extra_fixture: keep # preserve\n    history:"));
    const updated=await service.saveCapturedAction(id,path,source,{title:"Updated",status:"waiting",notes:"New note",people:["New Person"]},created);
    expect(updated).toMatchObject({actionId:created.actionId,title:"Updated",status:"waiting",when:"2027-01-05",due:"2027-02-01",people:["New Person"],minutes:35});
    expect(updated.notes).toContain("[[00 Inbox/Fixture capture.md#^fixture-source]]");
    expect(await vault.read(task.taskFile as never)).toContain("extra_fixture: keep # preserve");
    await expect(service.saveCapturedAction(id,path,source,{title:"Stale edit"},created)).rejects.toThrow(/changed/);
    await expect(service.saveCapturedAction(id,path,{...source,validate:async()=>false},{title:"Invalid edit"},updated)).rejects.toThrow(/source changed/);
    await expect(service.readCapturedAction(id,path,{...source,sourcePath:"Other.md"})).rejects.toThrow(/ambiguous|moved/);
    const agenda=vault.getAbstractFileByPath("05 People/Agenda Items/_objectives.json");
    expect(await vault.read(agenda as never)).toContain("New Person");
    const result=await service.bulkChangePlanningDays([{taskId:id,path,actionId:updated.actionId,title:updated.title,prior:updated.when,day:"2027-01-08"}]);
    expect(result.changed).toHaveLength(1);
    const planned=await service.readCapturedAction(id,path,source);
    expect(planned).toMatchObject({when:"2027-01-08",due:"2027-02-01",actionId:created.actionId,minutes:35});
    await expect(service.saveCapturedAction(id,path,source,{minutes:0},planned)).rejects.toThrow(/whole number/);
    await expect(service.saveCapturedAction(id,path,source,{minutes:1441},planned)).rejects.toThrow(/whole number/);
    const cleared=await service.saveCapturedAction(id,path,source,{minutes:null},planned);
    expect(cleared.minutes).toBeUndefined();
    await expect(service.saveCapturedAction(id,path,source,{title:"Stale estimate"},planned)).rejects.toThrow(/changed/);
    expect(parseTaskMarkdown(await vault.read(task.taskFile as never)).record.subtasks[0].estimated_minutes).toBeUndefined();
    const action=service.getById(id).record.subtasks[0];
    const target={id,observedPath:path,actionId:action.id};
    await service.patchActionDetails(target,action,{title:action.title,status:action.status,due:action.due,notes:action.notes,estimated_minutes:45});
    expect((await service.readCapturedAction(id,path,source))?.minutes).toBe(45);
    await service.updateSubtask(id,action.id,{title:"Renamed through normal editor"});
    expect((await service.readCapturedAction(id,path,source))?.minutes).toBe(45);
    expect(service.getById(id).record.due).toBe("2027-02-20");
    expect(service.getById(id).record.subtasks).toHaveLength(1);
  });
});

describe("Weekly planner",()=>{
 it("groups open canonical objectives and actions, excluding completed actions, and clears only When",async()=>{
   const {service}=createService();await service.initialize();
   const obj=await service.createTask({title:"Open objective",due:"2027-01-31"});
   const id=obj.record.task_id;
   const a=await service.addSubtask(id,"Due later",{due:"2027-01-15"});
   await service.addSubtask(id,"Completed",{status:"completed"});
   await service.createTask({title:"Closed",status:"completed"});
   const {plannerCards,groupPlanner,weekDays}=await import("./weekly-planner-model");
   const days=weekDays(new Date(2027,0,6,12));
   expect(days).toEqual(["2027-01-04","2027-01-05","2027-01-06","2027-01-07","2027-01-08","2027-01-09","2027-01-10"]);
   let cards=plannerCards(service.list());
   expect(cards).toHaveLength(2);
   let group=groupPlanner(cards,days);expect(group.unplanned).toHaveLength(2);
   const item=group.unplanned.find(c=>c.target.actionId===a.id)!;
   await service.bulkChangePlanningDays([{...item.target,day:days[2]}]);
   cards=plannerCards(service.list());group=groupPlanner(cards,days);
   expect(group.days[2].cards[0]).toMatchObject({kind:"Action",due:"2027-01-15"});
   await service.bulkChangePlanningDays([{...group.days[2].cards[0].target,day:""}]);
   group=groupPlanner(plannerCards(service.list()),days);
   expect(group.unplanned.find(c=>c.target.actionId===a.id)).toMatchObject({due:"2027-01-15"});
 });
});
