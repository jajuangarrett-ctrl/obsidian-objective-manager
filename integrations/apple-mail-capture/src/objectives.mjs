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

  const searchText = value => String(value ?? "").normalize("NFKD").replace(/\p{M}/gu, "").toLocaleLowerCase();
  const wordsFor = phrase => phrase.split(" ");
  const rankName = (name, phrase, words) =>
    name === phrase ? 0 : name.startsWith(phrase) ? 1 : name.includes(phrase) ? 2
      : words.every(word => name.includes(word)) ? 3 : 4;

  // Mirror WorkspaceService.subtaskFolder: only trust an explicit, unique
  // attachment_folder owned by this action. Never guess a folder from a title.
  function actionFolder(parentFolder, record, action) {
    const relative = action.attachment_folder;
    if (!/^Subtasks\/[^/\\]+$/.test(relative) || relative.split("/").some(part => part === "." || part === "..")) return;
    const key = relative.normalize("NFC").toLocaleLowerCase();
    if (record.subtasks.some(item => item.id !== action.id && item.attachment_folder.normalize("NFC").toLocaleLowerCase() === key)) return;
    return normalizeVaultPath(parentFolder + "/" + relative);
  }

  function actionRows(task, phrase, words) {
    const { record, path, folder } = task;
    const rows = [];
    for (const action of record.subtasks) {
      if (action.status === "archived") continue;
      const destination = actionFolder(folder, record, action);
      if (!destination) continue;
      const title = searchText(action.title);
      const basename = searchText(action.attachment_folder.split("/").at(-1));
      const own = [title, basename, searchText(action.delegated_to)].join(" ");
      const context = searchText([record.title, record.project, ...(record.people ?? []), ...record.tags, folder].join(" "));
      if (!words.some(word => own.includes(word)) || !words.every(word => own.includes(word) || context.includes(word))) continue;
      rows.push({
        rank: Math.min(rankName(title, phrase, words), rankName(basename, phrase, words)),
        completed: action.completed || action.status === "completed",
        row: { title: action.title, path, folder: destination, id: record.task_id, actionId: action.id, kind: "action",
          detail: "Action · " + record.title + " · " + statusLabel(action.status) + (action.due ? " · Due " + action.due : "") }
      });
    }
    return rows;
  }

  function search(query) {
    const phrase = searchText(query.trim()).replace(/\s+/g, " ");
    if (!phrase) return { count: 0, rows: [] };
    const words = wordsFor(phrase);
    const matches = searchFocusObjectives([...tasks.values()], query).map(({ record, path, folder }) => ({
      rank: rankName(searchText(record.title), phrase, words),
      completed: record.status === "completed",
      row: { title: record.title, path, folder, id: record.task_id, kind: "objective",
        detail: "Objective · " + statusLabel(record.status) + (record.due ? " · Due " + record.due : "") }
    }));
    for (const task of tasks.values()) if (canUseFocusObjective(task)) matches.push(...actionRows(task, phrase, words));
    matches.sort((a,b) => a.rank - b.rank || (a.rank === 4 ? Number(b.row.kind === "action") - Number(a.row.kind === "action") : 0) || Number(a.completed) - Number(b.completed)
      || a.row.title.localeCompare(b.row.title) || a.row.id.localeCompare(b.row.id)
      || (a.row.actionId ?? "").localeCompare(b.row.actionId ?? ""));
    return { count: matches.length, rows: matches.slice(0, 100).map(item => item.row) };
  }

  function allForAI() {
    return [...tasks.values()].filter(canUseFocusObjective).map(({record, path, folder}) => ({
      title: record.title, path, folder, id: record.task_id,
      detail: "Objective · " + statusLabel(record.status)
    }));
  }

  function current(path, id, markdown, actionId = "", expectedFolder = "") {
    const task = tasks.get(id);
    if (task?.path !== path || !canUseFocusObjective(task)) return false;
    try {
      const { record } = parseTaskMarkdown(markdown);
      if (record.task_id !== id || record.status === "archived" || record.converted_to || record.title !== task.record.title) return false;
      if (!actionId) return !expectedFolder || expectedFolder === task.folder;
      const original = task.record.subtasks.find(item => item.id === actionId);
      const action = record.subtasks.find(item => item.id === actionId);
      if (!original || !action || original.status === "archived" || action.status === "archived" ||
          original.title !== action.title || original.attachment_folder !== action.attachment_folder) return false;
      const folder = actionFolder(task.folder, record, action);
      return Boolean(folder && folder === expectedFolder && actionFolder(task.folder, task.record, original) === folder);
    } catch { return false; }
  }
  return { roots, destination, add, finish, search, allForAI, current };
}
