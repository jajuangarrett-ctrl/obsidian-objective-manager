// This module runs in JavaScriptCore. Bundle the same parser and Home search
// as the installed plugin so the Quick Action also works with Obsidian closed.
import { DEFAULT_ACTIVE_ROOT, DEFAULT_ARCHIVE_ROOT, DEFAULT_INBOX_ROOT,
  normalizeVaultPath, parseTaskMarkdown, statusLabel, taskArtifactFilesPath,
  taskFilesFolderPath } from "@fjg/task-core";
import { searchFocusObjectives, canUseFocusObjective } from "../../../apps/obsidian-plugin/src/focus-home-model";
import { isObjectiveFileName, taskArtifactPathParts } from "../../../apps/obsidian-plugin/src/objective-file-names";
import { isTaskRelocationPath, TASK_RELOCATION_ROOTS } from "../../../apps/obsidian-plugin/src/task-relocation";

export function catalog(settings) {
  const active = normalizeVaultPath(settings.activeRoot || DEFAULT_ACTIVE_ROOT);
  const archive = normalizeVaultPath(settings.archiveRoot || DEFAULT_ARCHIVE_ROOT);
  const inbox = normalizeVaultPath(settings.inboxRoot || DEFAULT_INBOX_ROOT);
  const projects = normalizeVaultPath(settings.projectRoot || "08 Tasks/Projects");
  const roots = [...new Set([active, archive, inbox, projects, ...TASK_RELOCATION_ROOTS])];
  const tasks = new Map();
  const conflicts = new Set();

  // Mirror WorkspaceService.scanWorkspace and relatedFilesPath. In split
  // layouts the on-disk folder is the pairing key, even after a title edit.
  function destination(path) {
    if (!path.endsWith(".md") || path.includes("/Subtasks/")) return;
    const folder = path.slice(0, path.lastIndexOf("/"));
    const named = isObjectiveFileName(path.slice(folder.length + 1), "Task");
    const marker = path.lastIndexOf("/Tasks/");
    const relocated = isTaskRelocationPath(path);
    if (marker === -1 && named && [active, archive].some(root => path.startsWith(root + "/"))) {
      return folder + "/attachments";
    }
    const parts = taskArtifactPathParts(path);
    if ((relocated && !parts) || (named && path.startsWith(inbox + "/Files/") && marker === -1)) {
      return taskFilesFolderPath(folder);
    }
    if (marker >= 0 && (relocated || [projects, inbox, archive].some(root => path.startsWith(root + "/")))) {
      return parts ? taskArtifactFilesPath(parts[1], parts[2]) : taskFilesFolderPath(path.slice(0, marker));
    }
  }

  function add(path, markdown) {
    const folder = destination(path);
    if (!folder) return;
    try {
      const { record } = parseTaskMarkdown(markdown);
      const existing = tasks.get(record.task_id);
      if (existing && existing.path !== path) conflicts.add(record.task_id);
      else tasks.set(record.task_id, { record, path, folder, archived: false });
    } catch {
      // Unrelated Markdown and invalid records are not objectives.
    }
  }

  function finish() {
    for (const { record } of tasks.values()) for (const action of record.subtasks) {
      const source = tasks.get(action.source_task_id);
      if (source) (source.record.__fjgConversionLinks ||= []).push({parent_task_id:record.task_id, action_id:action.id});
    }
    for (const id of conflicts) tasks.delete(id);
    return tasks.size;
  }

  function search(query) {
    const matches = searchFocusObjectives([...tasks.values()], query);
    return { count: matches.length, rows: matches.slice(0, 100).map(({ record, path, folder }) => ({
      title: record.title, path, folder, id: record.task_id,
      detail: statusLabel(record.status) + (record.due ? " · Due " + record.due : "")
    })) };
  }

  function allForAI() {
    return [...tasks.values()].filter(canUseFocusObjective).map(({record, path, folder}) => ({
      title: record.title, path, folder, id: record.task_id,
      detail: "Objective · " + statusLabel(record.status)
    }));
  }

  function current(path, id, markdown) {
    const task = tasks.get(id);
    if (task?.path !== path) return false;
    try {
      const { record } = parseTaskMarkdown(markdown);
      return record.task_id === id && record.status !== "archived" && !record.converted_to && record.title === task.record.title;
    } catch { return false; }
  }
  return { roots, destination, add, finish, search, allForAI, current };
}
