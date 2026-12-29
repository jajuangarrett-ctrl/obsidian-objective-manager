import { validateEstimatedMinutes } from "@fjg/task-core";
import { actionSnapshot, exactCaptureLink, isOpenObjective, patchCaptureAction, sourceLinkedAction, type CaptureActionPatch, type CaptureActionSnapshot } from "./capture-action-bridge";
import type { CaptureActionSource } from "./related-captures";
import { isBulkStatus, patchBulkStatus, type SavedStatusChange, type StatusChange } from "./bulk-status";
import { isObjectiveFileName, namedStem, objectiveFileName, taskArtifactPathParts, updateNamesForTask } from "./objective-file-names";
import type { ObjectiveSelection } from "./objective-selection";
import { patchBulkDate, type BulkDateField, type WhenChange, type WhenResult } from "./bulk-when";
import { isReviewArtifact, retargetSavedReview, type ReviewTarget } from "./objective-file-review";
import { VaultObjectiveReviewWorkspace } from "./objective-file-review-vault";
import { movedPath, rewriteMovedLinks } from "./move-links";
import { DeleteConfirmation, DeletePreview, ObjectiveDeleteTransaction, previewObjectiveDelete } from "./objective-delete";
import YAML from "yaml";
import { AGENDA_FOLDER, OBJECTIVE_AGENDA_PATH, agendaObjectives, agendaActions, agendaChoice, normalizePeople } from "./people-model";
import { App, normalizePath, TFile, TFolder } from "obsidian";
import {
  appendUpdateMarkdown,
  createTaskRecord,
  createTaskId,
  TaskSubtask,
  NewTaskInput,
  normalizeStatus,
  isRecognizedTaskStatus,
  isConvertedOriginal,
  parseTaskMarkdown,
  renderTaskMarkdown,
  renderUpdatesMarkdown,
  sanitizeTitleForPath,
  TaskRecord,
  TaskStatus,
  TaskUpdateInput,
  taskArtifactFilesPath,
  taskArtifactFolderName,
  taskArtifactFolderPath,
  taskArtifactNotePath,
  taskArtifactUpdatesPath,
  taskFilePath,
  taskNoteFilePath,
  taskUpdateFilePath,
  updatesFilePath,
  taskFilesFolderPath,
  taskFolderPath,
  taskNotesFolderPath,
  taskUpdatesFolderPath,
  transitionTaskRecord,
  updateTaskFields,
  validatePlanningDay,
  validateTaskRecord
} from "@fjg/task-core";
import type { CatalogTask, CreateTaskItem } from "@fjg/task-protocol";
import type { TaskManagerSettings } from "./settings";

import { parseTaskUpdatePreviews, TaskUpdatePreview } from "./update-preview";
import {
  queryTaskContext,
  QueryableProject,
  QueryableTask,
  TaskQueryResult
} from "./task-query";
import {
  renderTaskManagerBriefing,
  TASK_BRIEFING_FILE_NAME
} from "./task-briefing";
import {
  archiveProjectRecord,
  createProjectRecord,
  normalizeProjectName,
  parseProjectDocument,
  ProjectRecord,
  renderProjectDocument,
  renameProjectHeading,
  renameProjectRecord,
  reopenProjectRecord,
  renderProjectMarkdown
} from "./project-workspace";
import {
  isCanonicalTaskFile,
  markdownPreview,
  RelatedFileKind,
  relatedFileKind,
  safeRelatedFileName,
  workspaceFileBelongsToTask
} from "./related-files";
import {
  filterTaskRelocationDestinations,
  isTaskRelocationBundlePath,
  isTaskRelocationDestination,
  isTaskRelocationPath,
  normalizeTaskRelocationDestination,
  taskRelocationCollectionName
} from "./task-relocation";

export interface TaskRelatedFile {
  file: TFile;
  kind: RelatedFileKind;
  preview: string;
}

export type NewTaskWorkspaceInput = NewTaskInput & { destination?: string; initialActions?: string[] };

export interface IndexedTask {
  record: TaskRecord;
  notes: string;
  statusAssigned: boolean;
  folderPath: string;
  taskFile: TFile;
  updatesFile: TFile | null;
  updates: TaskUpdatePreview[];
  relatedFiles: TaskRelatedFile[];
  archived: boolean;
  legacyWorkspace: boolean;
  relocatedBundle: boolean;
}

export interface IndexedProject {
  record: ProjectRecord;
  notes: string;
  folderPath: string;
  projectFile: TFile;
  archived: boolean;
}

export interface TaskCopyFolder {
  folderPath: string;
  legacy: boolean;
}

export interface TaskArtifactMigrationPreview {
  taskId: string;
  title: string;
  from: string;
  to: string;
  eligible: boolean;
  reason?: string;
}

export interface TaskArtifactMigrationResult {
  migrated: number;
  attachmentMoves: number;
  skippedShared: string[];
  errors: Array<{ taskId: string; message: string }>;
}

export interface TaskArtifactFolderRenamePreview {
  taskId: string;
  title: string;
  from: string;
  to: string;
  eligible: boolean;
  reason?: string;
}

export interface ProjectRenameResult {
  project: IndexedProject;
  updatedTaskCount: number;
}

interface TaskRenameMove {
  entry: TFile | TFolder;
  from: string;
  to: string;
}

interface TaskProjectMove {
  entry: TFile | TFolder;
  from: string;
  to: string;
  rollbackTo?: string;
}

export class TaskWorkspaceService {
  private rosterPeople: string[] = [];
  private agendaExportQueue: Promise<void> = Promise.resolve();
  private readonly index = new Map<string, IndexedTask>();
  private duplicatePaths = new Map<string, string[]>();
  private moveScanFiles = new Map<string, { file: TFile; mtime: number; size: number }>();
  private readonly movingIds = new Set<string>();
  private refreshGeneration = 0;
  private refreshRunning: Promise<void> | null = null;
  private readonly creatingIds = new Set<string>();
  private readonly projectIndex = new Map<string, IndexedProject>();

  constructor(
    private readonly app: App,
    private readonly getSettings: () => TaskManagerSettings,
    private readonly useReadableNamesForNewObjectives = true
  ) {}

  async initialize(): Promise<void> {
    const settings = this.getSettings();
    await this.ensureFolder(settings.activeRoot);
    await this.ensureWorkspaceFolders(settings.inboxRoot);
    await this.ensureFolder(settings.archiveRoot);
    await this.ensureFolder(settings.projectRoot);
    await this.ensureFolder(settings.projectArchiveRoot);
    await this.refresh();
    await this.migrateProjectTags();
    await this.normalizeProjectPropertySuggestions();
    await this.normalizeVisibleFolderNames();
  }

  refresh(): Promise<void> {
    ++this.refreshGeneration;
    if (this.refreshRunning) return this.refreshRunning;
    const pending = Promise.resolve().then(async () => {
      let generation: number;
      do {
        generation = this.refreshGeneration;
        await this.scanWorkspace(generation);
      } while (generation !== this.refreshGeneration);
    }).finally(() => { this.refreshRunning = null; });
    this.refreshRunning = pending;
    return pending;
  }

  /** Ignore unrelated vault edits without missing new or relocated objectives. */
  affectsWorkspace(path: string): boolean {
    const normalized = normalizePath(path);
    if (normalized === OBJECTIVE_AGENDA_PATH || this.isBriefingPath(normalized)) return false;
    const overlaps = (root: string) => {
      const target = normalizePath(root);
      return normalized === target || normalized.startsWith(`${target}/`) || target.startsWith(`${normalized}/`);
    };
    const settings = this.getSettings();
    if ([settings.activeRoot, settings.inboxRoot, settings.archiveRoot, settings.projectRoot,
      settings.projectArchiveRoot, `${AGENDA_FOLDER}/_roster.json`].some(overlaps)) return true;
    if (isTaskRelocationPath(normalized)) return true;
    for (const task of this.index.values()) {
      if (overlaps(task.folderPath) || overlaps(this.relatedFilesPath(task)) ||
        task.record.related_files.some(overlaps)) return true;
    }
    return false;
  }

  private async scanWorkspace(generation: number): Promise<void> {
    const duplicates = new Map<string, string[]>();
    const { archivePrefix, projectPrefix, projectArchivePrefix, inboxPrefix, classify } = relocationObjectivePaths(this.getSettings());
    const moveScanFiles = new Map<string, { file: TFile; mtime: number; size: number }>();
    const next = new Map<string, IndexedTask>();
    const nextProjects = new Map<string, IndexedProject>();
    // Stable active-first ordering prevents Archive traversal order hiding an active copy.
    // Duplicate records remain an explicit conflict; never mutate a selected copy silently.
    const files = [...this.app.vault.getMarkdownFiles()].sort((a, b) =>
      Number(a.path.startsWith(archivePrefix)) - Number(b.path.startsWith(archivePrefix))
      || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    for (const file of files) {
      if (generation !== this.refreshGeneration) return;
      // Captured emails and preserved source notes inside subtask folders are attachments.
      if (file.path.includes("/Subtasks/")) continue;
      const classification = classify(file.path, file.name);
      if (classification) {
        const { legacyWorkspace, relocatedBundle } = classification;
        // Snapshot before reading so a concurrent change is checked again before Move.
        moveScanFiles.set(file.path, { file, mtime: file.stat.mtime, size: file.stat.size });
        try {
          const document = parseTaskMarkdown(await this.app.vault.cachedRead(file));
          // Preserve the saved status for Completed filtering; do not rewrite legacy records on read.
          if (document.record.status === "archived") document.record = {
            ...document.record, __fjgSourceArchived: true, status: "completed",
            legacy_archive_status: "archived", legacy_archived_at: document.record.archived_at,
            completed_from_status: document.record.archived_from_status || "inbox",
            archived_at: ""
          };
          const existing = next.get(document.record.task_id);
          if (existing) {
            const paths = duplicates.get(document.record.task_id) || [existing.taskFile.path];
            paths.push(file.path);
            duplicates.set(document.record.task_id, paths);
            console.warn("[FJG Task Manager] Conflicting objective copies; reconcile before editing", document.record.task_id, paths);
            continue;
          }
          const folderPath = legacyWorkspace || relocatedBundle
            ? file.parent?.path || ""
            : workspaceRootFromTaskPath(file.path);
          const updateFile = this.findUpdates(file, folderPath, legacyWorkspace || relocatedBundle);
          const updates = updateFile instanceof TFile
            ? parseTaskUpdatePreviews(await this.app.vault.cachedRead(updateFile))
            : [];
          next.set(document.record.task_id, {
            record: document.record,
            notes: document.body,
            statusAssigned: document.statusRecognized,
            folderPath,
            taskFile: file,
            updatesFile: updateFile instanceof TFile ? updateFile : null,
            updates,
            relatedFiles: [],
            archived: false,
            legacyWorkspace,
            relocatedBundle
          });
        } catch (error) {
          console.error("[FJG Task Manager] Invalid task workspace", file.path, error);
        }
      } else if (
        file.name === "project.md"
        && (file.path.startsWith(projectPrefix) || file.path.startsWith(projectArchivePrefix) || file.path.startsWith(`${inboxPrefix}Files/`))
      ) {
        try {
          const document = parseProjectDocument(await this.app.vault.cachedRead(file));
          const record = document.record;
          const archived = record.status === "archived";
          const key = projectIndexKey(record.name, archived);
          if (nextProjects.has(key)) throw new Error(`Duplicate project name ${record.name}`);
          nextProjects.set(key, {
            record: {
              ...record,
              status: archived ? "archived" : "active",
              archived_at: archived ? record.archived_at : ""
            },
            notes: document.body,
            folderPath: file.parent?.path || "",
            projectFile: file,
            archived
          });
        } catch (error) {
          console.error("[FJG Task Manager] Invalid project workspace", file.path, error);
        }
      }
    }
    const vaultFiles = this.app.vault.getFiles();
    for (const task of next.values()) {
      if (generation !== this.refreshGeneration) return;
      const referencedPaths = new Set(task.record.related_files.map((path) => normalizePath(path)));
      const relatedRoot = `${normalizePath(this.relatedFilesPath(task))}/`;
      const related = vaultFiles
        .filter((file) => {
          const filePath = normalizePath(file.path);
          if (isReviewArtifact(file.name)) return false;
          if (referencedPaths.has(filePath)) return true;
          if (!filePath.startsWith(relatedRoot) || isCanonicalTaskFile(file.name) || file.name.startsWith(".")) {
            return false;
          }
          if (task.relocatedBundle || task.legacyWorkspace || usesTaskArtifactLayout(task.taskFile)) return true;
          return workspaceFileBelongsToTask(
            file.name,
            task.record.title,
            task.record.project,
            task.archived,
            task.legacyWorkspace
          );
        })
        .sort((left, right) => right.stat.mtime - left.stat.mtime || left.name.localeCompare(right.name));
      for (const file of related) {
        const kind = relatedFileKind(file.extension);
        let preview = "";
        if (kind === "note" && file.stat.size <= 256 * 1024) {
          try {
            preview = markdownPreview(await this.app.vault.cachedRead(file));
          } catch (error) {
            console.warn("[FJG Task Manager] Could not preview related note", file.path, error);
          }
        }
        task.relatedFiles.push({ file, kind, preview });
      }
    }
    const roster = this.app.vault.getAbstractFileByPath(`${AGENDA_FOLDER}/_roster.json`);
    if (roster instanceof TFile) {
      try { const data = JSON.parse(await this.app.vault.read(roster)); this.rosterPeople = normalizePeople((data.members || []).filter((name: unknown) => typeof name === "string" && !/\b(team|program)\b|^(ISSP|BSSP)$/i.test(name))); }
      catch (error) { console.warn("[FJG Objective Manager] Could not read agenda roster", error); }
    }
    // Mutation callers need a committed index, not merely a discarded scan.
    // Coalesced callers wait for a final scan incorporating every queued change.
    if (generation !== this.refreshGeneration) return;
    // Resolve historical conversion by explicit action source IDs, never by titles.
    for (const parent of next.values()) for (const action of parent.record.subtasks) {
      const source = next.get(action.source_task_id);
      if (source) (source.record.__fjgConversionLinks ||= []).push({parent_task_id:parent.record.task_id,action_id:action.id});
    }
    this.duplicatePaths = duplicates;
    this.moveScanFiles = moveScanFiles;
    this.index.clear();
    for (const [id, task] of next) this.index.set(id, task);
    this.projectIndex.clear();
    for (const [key, project] of nextProjects) this.projectIndex.set(key, project);
    await this.exportObjectiveAgenda();
    try {
      await this.refreshBriefingNote();
    } catch (error) {
      console.error("[FJG Task Manager] Could not refresh Task Manager briefing", error);
    }
  }

  peopleNames(): string[] {
    return normalizePeople([...this.rosterPeople, ...this.list({ includeArchived: true }).flatMap(task => [...(task.record.people || []), ...task.record.subtasks.flatMap(action => action.people || [])])]).sort((a,b)=>a.localeCompare(b));
  }

  async changePeople(taskId: string, people: string[], agendaSelected?: boolean): Promise<IndexedTask> {
    const task = this.getById(taskId);
    if (task.archived) throw new Error("Reopen this objective before changing People.");
    const before = await this.app.vault.read(task.taskFile);
    const document = parseTaskMarkdown(before);
    const normalizedPeople = normalizePeople(people);
    const next = updateTaskFields(document.record, {
      people: normalizedPeople,
      agenda_selected: agendaChoice(document.record, normalizedPeople, agendaSelected),
      ...(agendaSelected !== undefined || document.record.people?.length ? { agenda_preference_set: true } : {}),
    });
    await this.app.vault.modify(task.taskFile, renderTaskMarkdown(next, document.body));
    await this.refresh();
    return this.getById(taskId);
  }

  /** Save only the selected action's People YAML field using the latest note.
   * Other actions, parent associations, comments, delegation and draft edits stay intact. */
  async changeActionPeople(target: ReviewTarget, previous: readonly string[], people: readonly string[]): Promise<void> {
    const task = this.getById(target.id), file = task.taskFile;
    const next = normalizePeople(people);
    const stale = () => new Error("This action moved, changed or is read-only. Reopen People and try again.");
    if (task.archived || file.path !== target.observedPath || !target.actionId) throw stale();
    await this.app.vault.process(file, source => {
      const current = this.getById(target.id), { record } = parseTaskMarkdown(source);
      const index = record.subtasks.findIndex(action => action.id === target.actionId);
      const action = record.subtasks[index];
      if (!action || current.taskFile !== file || current.archived || file.path !== target.observedPath ||
          record.task_id !== target.id || ["completed","archived"].includes(record.status) || record.converted_to ||
          action.status === "archived" || record.subtasks.filter(item=>item.id===target.actionId).length !== 1) throw stale();
      if (JSON.stringify(normalizePeople(action.people || [])) !== JSON.stringify(normalizePeople(previous))) throw stale();
      if (JSON.stringify(normalizePeople(action.people || [])) === JSON.stringify(next)) return source;
      const frontmatter = source.match(/^---\r?\n([\s\S]*?)\r?\n---/);
      if (!frontmatter) throw stale();
      const meta = YAML.parseDocument(frontmatter[1]), sequence = meta.get("subtasks", true);
      if (meta.errors.length || !YAML.isSeq(sequence) || sequence.items.length !== record.subtasks.length) throw stale();
      const node = sequence.items[index];
      if (!YAML.isMap(node) || (String(node.get("id") || "").trim() || `subtask-${index+1}`) !== target.actionId) throw stale();
      if (next.length) node.set("people", next);
      else node.delete("people");
      meta.set("updated_at", new Date().toISOString());
      return `---\n${meta.toString()}---${source.slice(frontmatter[0].length)}`;
    });
    await this.refresh();
  }

  private async exportObjectiveAgenda(): Promise<void> {
    // This derived snapshot lives beside the existing agenda sources for portable folder import.
    // Do not create an agenda folder in vaults that do not already use the Agenda Dashboard.
    if (!this.app.vault.getAbstractFileByPath(AGENDA_FOLDER)) return;
    const content = JSON.stringify({ version: 1, vault: this.app.vault.getName?.() || "", objectives: agendaObjectives(this.list({includeArchived:true})), actions: agendaActions(this.list({includeArchived:true})) }, null, 2) + "\n";
    const write = async () => {
      const file = this.app.vault.getAbstractFileByPath(OBJECTIVE_AGENDA_PATH);
      if (file instanceof TFile) { if (await this.app.vault.read(file) !== content) await this.app.vault.modify(file,content); }
      else await this.app.vault.create(OBJECTIVE_AGENDA_PATH,content);
    };
    this.agendaExportQueue = this.agendaExportQueue.catch(()=>{}).then(write);
    try { await this.agendaExportQueue; } catch(error) { console.error("[FJG Objective Manager] Agenda snapshot could not be updated",error); throw error; }
  }

  list(options: { includeArchived?: boolean } = {}): IndexedTask[] {
    return [...this.index.values()]
      .filter((task) => options.includeArchived || !task.archived)
      .sort((left, right) => {
        const dueCompare = (left.record.due || "9999-12-31").localeCompare(right.record.due || "9999-12-31");
        return dueCompare || left.record.title.localeCompare(right.record.title);
      });
  }

  listProjects(options: { includeArchived?: boolean } = {}): IndexedProject[] {
    return [...this.projectIndex.values()]
      .filter((project) => options.includeArchived || !project.archived)
      .sort((left, right) => left.record.name.localeCompare(right.record.name));
  }

  projectNames(): string[] {
    const projects = new Map<string, string>();
    for (const task of this.list()) {
      const name = task.record.project.trim();
      const key = normalizeSearch(name);
      if (name && !projects.has(key)) projects.set(key, name);
    }
    return [...projects.values()].sort((left, right) => left.localeCompare(right));
  }

  async migrateProjectTags(): Promise<number> {
    let migrated = 0;
    for (const task of this.list({ includeArchived: true })) {
      if (!task.record.project.trim()) continue;
      const current = await this.app.vault.read(task.taskFile);
      if (frontmatterHasProjectTag(current)) continue;
      const document = parseTaskMarkdown(current);
      await this.app.vault.modify(task.taskFile, renderTaskMarkdown(document.record, document.body));
      migrated += 1;
    }
    if (migrated) await this.refresh();
    return migrated;
  }

  listRelocationDestinations(): string[] {
    const folderPaths = this.app.vault.getAllLoadedFiles()
      .filter((entry): entry is TFolder => entry instanceof TFolder)
      .map((folder) => normalizePath(folder.path));
    const folderSet = new Set(folderPaths);
    const internalRoots = folderPaths
      .filter((path) => path.endsWith("/Tasks"))
      .filter((path) => {
        const workspace = path.slice(0, -"/Tasks".length);
        return isTaskRelocationDestination(workspace)
          && folderSet.has(`${workspace}/Updates`)
          && folderSet.has(`${workspace}/Files`);
      })
      .flatMap((path) => {
        const workspace = path.slice(0, -"/Tasks".length);
        return ["Tasks", "Updates", "Files"].map((collection) => `${workspace}/${collection}`);
      });
    internalRoots.push(...this.list({ includeArchived: true })
      .filter((task) => task.relocatedBundle)
      .map((task) => this.relocationCollectionPath(task)));
    return filterTaskRelocationDestinations(folderPaths)
      .filter((path) => !internalRoots.some((root) => path === root || path.startsWith(`${root}/`)));
  }

  async createProject(name: string, description = ""): Promise<IndexedProject> {
    const record = createProjectRecord(name);
    const key = normalizeSearch(record.name);
    const registered = this.listProjects({ includeArchived: true })
      .find((project) => normalizeSearch(project.record.name) === key);
    if (registered?.archived) {
      throw new Error(`Archived project already exists: ${record.name}. Reopen it instead.`);
    }
    if (registered || this.projectNames().some((project) => normalizeSearch(project) === key)) {
      throw new Error(`Project already exists: ${record.name}`);
    }
    const folderPath = await this.availableProjectPath(this.getSettings().projectRoot, record.name);
    await this.ensureWorkspaceFolders(folderPath);
    const projectPath = `${folderPath}/project.md`;
    let projectFile: TFile | null = null;
    try {
      projectFile = await this.app.vault.create(projectPath, renderProjectMarkdown({ ...record, location: folderPath }, description));
    } catch (error) {
      if (projectFile) await this.app.vault.delete(projectFile, true);
      const folder = this.app.vault.getAbstractFileByPath(folderPath);
      if (folder instanceof TFolder) await this.app.vault.delete(folder, true);
      throw error;
    }
    await this.refresh();
    const project = this.projectIndex.get(projectIndexKey(record.name, false));
    if (!project) throw new Error(`Project was created but could not be indexed: ${record.name}`);
    return project;
  }

  getProjectByName(name: string, options: { archived?: boolean } = {}): IndexedProject {
    const archived = options.archived === true;
    const project = this.projectIndex.get(projectIndexKey(name, archived));
    if (!project) {
      throw new Error(`${archived ? "Archived project" : "Project"} not found: ${name}`);
    }
    return project;
  }

  async renameProject(currentName: string, requestedName: string): Promise<ProjectRenameResult> {
    const project = this.getProjectByName(currentName);
    const nextName = normalizeProjectName(requestedName);
    if (!nextName) throw new Error("Enter a project name.");
    if (nextName.length > 120) throw new Error("Project names must be 120 characters or fewer.");
    if (sanitizeTitleForPath(nextName) !== nextName) {
      throw new Error("Project names cannot contain \\, /, :, *, ?, quotes, angle brackets, pipes, #, ^, or brackets.");
    }

    const currentKey = normalizeSearch(project.record.name);
    const nextKey = normalizeSearch(nextName);
    if (nextKey === currentKey) {
      throw new Error("Choose a project name that differs from the current name.");
    }
    const conflictingProject = this.listProjects({ includeArchived: true })
      .find((candidate) => normalizeSearch(candidate.record.name) === nextKey);
    if (conflictingProject) {
      throw new Error(
        `${conflictingProject.archived ? "Archived project" : "Project"} already exists: ${conflictingProject.record.name}`
      );
    }
    const conflictingName = this.projectNames()
      .find((name) => normalizeSearch(name) === nextKey);
    if (conflictingName) throw new Error(`Project already exists: ${conflictingName}`);

    const folder = this.app.vault.getAbstractFileByPath(project.folderPath);
    if (!(folder instanceof TFolder)) throw new Error(`Project folder not found: ${project.folderPath}`);
    const destination = normalizePath(`${parentFolderPath(project.folderPath)}/${nextName}`);
    const destinationEntry = this.app.vault.getAbstractFileByPath(destination)
      || await this.app.vault.adapter.stat(destination);
    if (destinationEntry) throw new Error(`A folder or file already exists at ${destination}.`);

    const affectedTasks = this.list({ includeArchived: true }).filter((task) => {
      const path = normalizePath(task.taskFile.path);
      return normalizeSearch(task.record.project) === currentKey
        || path.startsWith(`${normalizePath(project.folderPath)}/`);
    });
    const originalProjectContent = await this.app.vault.read(project.projectFile);
    const projectDocument = parseProjectDocument(originalProjectContent);
    const taskSnapshots = await Promise.all(affectedTasks.map(async (task) => {
      const content = await this.app.vault.read(task.taskFile);
      return { task, content, document: parseTaskMarkdown(content) };
    }));
    const at = new Date();
    let folderRenamed = false;

    try {
      await this.app.vault.rename(folder, destination);
      folderRenamed = true;

      const nextProjectRecord = renameProjectRecord(projectDocument.record, nextName, destination, at);
      await this.app.vault.modify(
        project.projectFile,
        renderProjectDocument(
          nextProjectRecord,
          renameProjectHeading(projectDocument.body, projectDocument.record.name, nextName)
        )
      );

      for (const snapshot of taskSnapshots) {
        const location = snapshot.task.taskFile.parent?.path;
        if (!location) throw new Error(`Task location could not be resolved: ${snapshot.task.record.title}`);
        const relatedFiles = snapshot.document.record.related_files.map((path) => {
          return replaceVaultPathPrefix(path, project.folderPath, destination);
        });
        const nextRecord = updateTaskFields(snapshot.document.record, {
          project: nextName,
          location,
          related_files: relatedFiles
        }, at);
        await this.app.vault.modify(
          snapshot.task.taskFile,
          renderTaskMarkdown(nextRecord, snapshot.document.body)
        );
      }
    } catch (error) {
      const rollbackErrors: string[] = [];
      for (const snapshot of taskSnapshots) {
        try {
          await this.app.vault.modify(snapshot.task.taskFile, snapshot.content);
        } catch (rollbackError) {
          rollbackErrors.push(rollbackError instanceof Error ? rollbackError.message : String(rollbackError));
        }
      }
      try {
        await this.app.vault.modify(project.projectFile, originalProjectContent);
      } catch (rollbackError) {
        rollbackErrors.push(rollbackError instanceof Error ? rollbackError.message : String(rollbackError));
      }
      if (folderRenamed) {
        try {
          await this.app.vault.rename(folder, project.folderPath);
        } catch (rollbackError) {
          rollbackErrors.push(rollbackError instanceof Error ? rollbackError.message : String(rollbackError));
        }
      }
      await this.refresh();
      if (rollbackErrors.length) {
        throw new Error(`Project rename failed and rollback needs attention: ${rollbackErrors.join("; ")}`);
      }
      throw new Error(`Project rename failed: ${error instanceof Error ? error.message : String(error)}`);
    }

    await this.refresh();
    return {
      project: this.getProjectByName(nextName),
      updatedTaskCount: affectedTasks.length
    };
  }

  private renamingTask = false;

  async renameTask(taskId: string, requestedTitle: string): Promise<IndexedTask> {
    if (this.renamingTask) throw new Error("An objective rename is already running.");
    this.renamingTask = true;
    try {
      return await this.renameTaskTree(taskId, requestedTitle);
    } finally {
      this.renamingTask = false;
    }
  }

  private async renameTaskTree(taskId: string, requestedTitle: string): Promise<IndexedTask> {
    const task = this.getById(taskId);
    const nextTitle = normalizeTaskTitle(requestedTitle);
    if (!nextTitle) throw new Error("Enter a task name.");
    if (nextTitle.length > 120) throw new Error("Task names must be 120 characters or fewer.");
    if (sanitizeTitleForPath(nextTitle) !== nextTitle) {
      throw new Error("Task names cannot contain \\, /, :, *, ?, quotes, angle brackets, pipes, #, ^, or brackets.");
    }
    if (normalizeSearch(nextTitle) === normalizeSearch(task.record.title)) {
      throw new Error("Choose a task name that differs from the current name.");
    }

    const vault = this.app.vault as typeof this.app.vault & { getConfig?(key: string): unknown };
    if (vault.getConfig?.("alwaysUpdateLinks") === false) {
      throw new Error("Turn on Obsidian’s Automatically update internal links before renaming.");
    }
    const originalPath = task.taskFile.path;
    const document = parseTaskMarkdown(await vault.read(task.taskFile));
    await this.checkMoveIdentity(taskId, task.taskFile, originalPath, document.record.task_id);
    if (document.record.title !== task.record.title) throw new Error("The objective title changed. Refresh and try again.");
    const linkSettings = vault as typeof vault & { getConfig?(key: string): unknown };
    if (linkSettings.getConfig?.("alwaysUpdateLinks") === false) {
      throw new Error("Turn on Obsidian’s Automatically update internal links before renaming.");
    }
    const roots = this.taskRenameMoves(task, nextTitle);
    const loaded = vault.getAllLoadedFiles();
    if (this.list({ includeArchived: true }).some(other => other.record.task_id !== taskId
      && roots.some(root => other.taskFile.path.startsWith(root.from + "/")))) {
      throw new Error("This folder contains another objective. Move that objective separately before renaming.");
    }
    const moves = this.objectiveTreeRenameMoves(task, nextTitle, roots, loaded);
    const pathKey = (path: string) => normalizePath(path).normalize("NFC").toLowerCase();
    const occupied = new Set(loaded.map(entry => pathKey(entry.path)));
    const destinations = new Set<string>();
    for (const move of moves) {
      const key = pathKey(move.to);
      if (destinations.has(key) || occupied.has(key) || await vault.adapter.stat(move.to)) {
        throw new Error(`A ${move.entry instanceof TFolder ? "task folder" : "file"} already exists at ${move.to}. No files were renamed.`);
      }
      destinations.add(key);
    }

    // Descendants are renamed before their parents; apply those same steps to
    // saved paths, rather than guessing which names should have been replaced.
    const rewritePath = (path: string) => {
      const original = normalizePath(path);
      const next = moves.reduce((current, move) => replaceVaultPathPrefix(current, move.from, move.to), original);
      return next === original ? path : next;
    };
    const oldFilesRoot = this.relatedFilesPath(task);
    const newFilesRoot = rewritePath(oldFilesRoot);
    const reviewPaths = new Map<string, string>();
    const reviewEntries: Array<{file:TFile; expected:string}> = [];
    for (const entry of loaded) {
      if (!(entry instanceof TFile) || !entry.path.startsWith(oldFilesRoot + "/")) continue;
      const from = entry.path.slice(oldFilesRoot.length + 1);
      if (from.split("/").some(part => part.startsWith(".")) || isReviewArtifact(entry.name)
        || /^(task|updates)\.md$/i.test(entry.name)) continue;
      const expected = rewritePath(entry.path);
      const to = expected.slice(newFilesRoot.length + 1);
      if (from === to) continue;
      reviewPaths.set(from, to);
      reviewEntries.push({file:entry, expected});
    }
    const oldReviewTarget = {id:taskId, observedPath:originalPath};
    const reviewWorkspace = reviewPaths.size
      ? new VaultObjectiveReviewWorkspace(this.app, this, this.getSettings) : null;
    const oldReview = reviewWorkspace ? await reviewWorkspace.load(oldReviewTarget) : null;
    const nextReview = oldReview === null ? null : await retargetSavedReview(oldReview, oldReviewTarget, reviewPaths);
    const expectedTaskPath = rewritePath(originalPath);
    const expectedUpdatesPath = task.updatesFile && rewritePath(task.updatesFile.path);
    const refs = this.list({ includeArchived: true }).filter(other => other.record.task_id !== taskId
      && other.record.related_files.some(path => rewritePath(path) !== path));
    const at = new Date().toISOString();
    const completed: TaskRenameMove[] = [];
    const writes: Array<{file: TFile; before: string; after: string}> = [];
    const write = async (file: TFile, id: string, patch: (content: string, record: TaskRecord) => string) => {
      let change: (typeof writes)[number] | undefined;
      await vault.process(file, content => {
        const { record } = parseTaskMarkdown(content);
        if (record.task_id !== id) throw new Error("An objective changed identity during the rename.");
        const after = patch(content, record);
        if (after !== content) change = {file, before: content, after};
        return after;
      });
      if (change) writes.push(change);
    };
    try {
      for (const move of moves) {
        if (vault.getAbstractFileByPath(move.from) !== move.entry
          || vault.getAbstractFileByPath(move.to) || await vault.adapter.stat(move.to)) {
          throw new Error(`A file or folder changed during the rename: ${move.from}.`);
        }
        await this.app.fileManager.renameFile(move.entry, move.to);
        completed.push(move);
      }
      await write(task.taskFile, taskId, (content, record) => {
        if (record.title !== document.record.title) throw new Error("The objective title was edited during the rename.");
        const frontmatter = content.match(/^---\r?\n([\s\S]*?)\r?\n---(?=\r?\n|$)/);
        if (!frontmatter) throw new Error("Objective frontmatter is missing.");
        const meta = YAML.parseDocument(frontmatter[1]);
        if (meta.errors.length) throw new Error("Objective frontmatter is invalid.");
        meta.set("title", nextTitle);
        meta.set("location", parentFolderPath(expectedTaskPath));
        meta.set("related_files", record.related_files.map(rewritePath));
        meta.set("updated_at", at);
        // Patch only the changed folder field, keeping custom action metadata intact.
        const actions = meta.get("subtasks");
        if (YAML.isSeq(actions)) {
          for (const action of actions.items) {
            if (!YAML.isMap(action)) continue;
            const folder = action.get("attachment_folder");
            if (typeof folder !== "string" || !/^Subtasks\/[^/\\]+$/.test(folder)) continue;
            const next = rewritePath(`${oldFilesRoot}/${folder}`).slice(newFilesRoot.length + 1);
            if (folder !== next) action.set("attachment_folder", next);
          }
        }
        const suffix = content.slice(frontmatter[0].length);
        const leading = suffix.match(/^\s*/)?.[0] || "";
        const heading = `# ${record.title}`;
        // Only change the standard top heading, not mentions elsewhere in the note.
        const body = suffix.slice(leading.length);
        const nextBody = body.startsWith(heading) && /^(?:\r?\n|$)/.test(body.slice(heading.length))
          ? `# ${nextTitle}${body.slice(heading.length)}` : body;
        return `---\n${meta.toString()}---${leading}${nextBody}`;
      });
      for (const other of refs) {
        await write(other.taskFile, other.record.task_id, (content, record) => {
          const paths = record.related_files.map(rewritePath);
          return paths.some((path, i) => path !== record.related_files[i])
            ? patchConversionMetadata(content, {related_files: paths, updated_at: at}) : content;
        });
      }
      await this.refresh();
      const result = this.getById(taskId);
      if (result.taskFile.path !== expectedTaskPath || result.record.title !== nextTitle
        || result.updatesFile?.path !== expectedUpdatesPath) {
        throw new Error("The renamed objective and its update note did not re-index together.");
      }
      if (reviewWorkspace && nextReview !== null && nextReview !== oldReview) {
        if (reviewEntries.some(({file, expected}) => file.path !== expected || vault.getAbstractFileByPath(expected) !== file)) {
          throw new Error("A review source changed location during the rename.");
        }
        // This is the final write. The review adapter verifies the objective
        // ID/new path and compare-and-swaps the previous state, without AI.
        await reviewWorkspace.save({id:taskId, observedPath:expectedTaskPath}, oldReview, nextReview);
      }
      return result;
    } catch (error) {
      const rollbackErrors: string[] = [];
      for (const change of writes.reverse()) {
        try {
          await vault.process(change.file, current => {
            if (current !== change.after) throw new Error(`Concurrent edit in ${change.file.path}.`);
            return change.before;
          });
        } catch (rollbackError) { rollbackErrors.push(String(rollbackError)); }
      }
      for (const move of completed.reverse()) {
        try {
          if (vault.getAbstractFileByPath(move.to) !== move.entry
            || vault.getAbstractFileByPath(move.from) || await vault.adapter.stat(move.from)) {
            throw new Error(`Cannot restore ${move.from} safely.`);
          }
          await this.app.fileManager.renameFile(move.entry, move.from);
        } catch (rollbackError) { rollbackErrors.push(String(rollbackError)); }
      }
      try { await this.refresh(); } catch (rollbackError) { rollbackErrors.push(String(rollbackError)); }
      if (rollbackErrors.length) {
        throw new Error(`Task rename failed and rollback needs attention: ${rollbackErrors.join("; ")}`);
      }
      throw new Error(`Task rename failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private objectiveTreeRenameMoves(
    task: IndexedTask, nextTitle: string, roots: TaskRenameMove[], loaded: ReturnType<App["vault"]["getAllLoadedFiles"]>
  ): TaskRenameMove[] {
    const escape = (part: string) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const prior = [...new Set([task.record.title, sanitizeTitleForPath(task.record.title)])]
      .filter(Boolean).sort((a, b) => b.length - a.length).map(escape).join("|");
    const oldName = new RegExp(`(^|[^\\p{L}\\p{N}])(?:${prior})(?![\\p{L}\\p{N}])`, "giu");
    const fixedFolders = new Set(["files", "tasks", "updates", "subtasks", "attachments"]);
    const moves: TaskRenameMove[] = [];
    for (const entry of loaded) {
      if (!(entry instanceof TFile || entry instanceof TFolder)
        || !roots.some(root => entry.path.startsWith(root.from + "/"))) continue;
      let name: string;
      if (entry === task.taskFile) {
        if (!namedStem(entry.name, "Task")) continue; // Keep legacy filenames readable by older clients.
        name = objectiveFileName(nextTitle, "Task");
      } else if (entry === task.updatesFile) {
        if (!namedStem(entry.name, "Updates")) continue;
        name = objectiveFileName(nextTitle, "Updates");
      } else {
        if (entry instanceof TFolder && fixedFolders.has(entry.name.toLowerCase())) continue;
        const stem = entry instanceof TFile ? entry.basename : entry.name;
        name = stem.replace(oldName, (_match, prefix: string) => prefix + nextTitle);
        if (name === stem) continue;
        if (entry instanceof TFile && entry.extension) name += "." + entry.extension;
      }
      if (name === entry.name) continue;
      if (new TextEncoder().encode(name).length > 255) throw new Error(`The new name is too long for ${entry.name}.`);
      moves.push({entry, from: entry.path, to: normalizePath(`${parentFolderPath(entry.path)}/${name}`)});
    }
    return [...moves.sort((a, b) => b.from.split("/").length - a.from.split("/").length), ...roots];
  }

  copyFolderForTask(taskId: string): TaskCopyFolder {
    const task = this.getById(taskId);
    return {
      // Copy Path is an attachment destination, never the shared workspace root.
      folderPath: this.relatedFilesPath(task),
      legacy: task.legacyWorkspace
    };
  }

  relocationLocationForTask(taskId: string): string {
    const task = this.getById(taskId);
    if (!task.relocatedBundle) return task.folderPath;
    const collectionPath = parentFolderPath(task.folderPath);
    const destination = parentFolderPath(collectionPath);
    return isTaskRelocationDestination(destination)
      && collectionPath === normalizePath(`${destination}/${taskRelocationCollectionName(destination)}`)
      ? destination
      : collectionPath;
  }

  async ensureFilesFolderForTask(taskId: string): Promise<TaskCopyFolder> {
    const destination = this.copyFolderForTask(taskId);
    await this.ensureFolder(destination.folderPath);
    return destination;
  }

  async archiveProject(name: string): Promise<{ project: IndexedProject; archivedTaskCount: number }> {
    let project = this.getProjectByName(name);
    const projectKey = normalizeSearch(project.record.name);
    const assignedTasks = this.list().filter((task) => normalizeSearch(task.record.project) === projectKey);
    const openTasks = assignedTasks.filter((task) => task.record.status !== "completed");
    if (openTasks.length) {
      throw new Error(
        `${project.record.name} still has ${openTasks.length} open ${openTasks.length === 1 ? "task" : "tasks"}. `
        + "Complete or archive them before archiving the project."
      );
    }

    const completedTasks = assignedTasks.filter((task) => task.record.status === "completed");
    for (const task of completedTasks) {
      await this.changeStatus(
        task.record.task_id,
        "archived",
        "Franklin",
        `Archived with completed project ${project.record.name}.`
      );
    }

    project = this.getProjectByName(name);
    const oldContent = await this.app.vault.read(project.projectFile);
    const document = parseProjectDocument(oldContent);
    const nextRecord = archiveProjectRecord(document.record);
    try {
      await this.app.vault.modify(project.projectFile, renderProjectDocument(nextRecord, document.body));
      // Archiving changes metadata only, including project containers.
    } catch (error) {
      const currentFile = this.app.vault.getAbstractFileByPath(project.projectFile.path);
      if (currentFile instanceof TFile) await this.app.vault.modify(currentFile, oldContent);
      throw error;
    }
    await this.refresh();
    return {
      project: this.getProjectByName(name, { archived: true }),
      archivedTaskCount: completedTasks.length
    };
  }

  async reopenProject(name: string): Promise<IndexedProject> {
    const project = this.getProjectByName(name, { archived: true });
    const active = this.projectIndex.get(projectIndexKey(project.record.name, false));
    if (active) throw new Error(`An active project already exists: ${project.record.name}`);

    const oldContent = await this.app.vault.read(project.projectFile);
    const document = parseProjectDocument(oldContent);
    const nextRecord = reopenProjectRecord(document.record);
    try {
      await this.app.vault.modify(project.projectFile, renderProjectDocument(nextRecord, document.body));
      // Restoring leaves the complete workspace hierarchy in place.
    } catch (error) {
      const currentFile = this.app.vault.getAbstractFileByPath(project.projectFile.path);
      if (currentFile instanceof TFile) await this.app.vault.modify(currentFile, oldContent);
      throw error;
    }
    await this.refresh();
    return this.getProjectByName(name);
  }

  catalog(): CatalogTask[] {
    return this.list({ includeArchived: true }).map((task) => ({
      task_id: task.record.task_id,
      title: task.record.title,
      status: task.record.status,
      project: task.record.project,
      delegated_to: task.record.delegated_to,
      path: task.folderPath,
      archived: task.archived
    }));
  }

  search(query: string, limit = 20): CatalogTask[] {
    const clean = normalizeSearch(query);
    const tokens = clean.split(" ").filter(Boolean);
    return this.catalog()
      .map((task) => {
        const haystack = normalizeSearch([
          task.task_id,
          task.title,
          task.status,
          task.project,
          task.delegated_to,
          task.path
        ].join(" "));
        const matches = tokens.every((token) => haystack.includes(token));
        const exact = normalizeSearch(task.task_id) === clean || normalizeSearch(task.title) === clean;
        return { task, matches, exact };
      })
      .filter((entry) => entry.matches)
      .sort((left, right) => Number(right.exact) - Number(left.exact) || left.task.title.localeCompare(right.task.title))
      .slice(0, Math.max(1, Math.min(limit, 50)))
      .map((entry) => entry.task);
  }

  async checkedObjectiveContext(selection:ObjectiveSelection) {
    // Read current records without refresh(), which also writes derived briefing files.
    const errors=new Map<string,string>();
    const fresh=await Promise.all(this.list({includeArchived:true}).map(async indexed=>{
      try {
        this.getById(indexed.record.task_id); // reject conflicting copies
        const record=parseTaskMarkdown(await this.app.vault.read(indexed.taskFile)).record;
        if(record.task_id!==indexed.record.task_id)throw Error("Objective ID changed; refresh and reselect.");
        return {...indexed,record};
      } catch(error){errors.set(indexed.record.task_id,String(error));return null;}
    }));
    const context=selection.context(fresh.filter((task):task is IndexedTask=>task!==null),errors,task=>this.taskOwnedFolderRoots(task));
    return {...context,dependency_scan_scope:"Currently indexed objective records; revalidate ownership and dependencies before acting.",dependency_scan_complete:errors.size===0,dependency_scan_errors:[...errors].map(([task_id,error])=>({task_id,error}))};
  }

  queryForClaudian(question: string, now = new Date(), limit = 30): TaskQueryResult {
    const { tasks, projects } = this.querySources();
    return queryTaskContext(tasks, projects, question, now, limit);
  }

  briefingPath(): string {
    return normalizePath(`${this.getSettings().activeRoot}/${TASK_BRIEFING_FILE_NAME}`);
  }

  isBriefingPath(value: string): boolean {
    return normalizePath(value) === this.briefingPath();
  }

  async refreshBriefingNote(generatedAt = new Date()): Promise<TFile> {
    const path = this.briefingPath();
    const { tasks, projects } = this.querySources();
    const markdown = renderTaskManagerBriefing(tasks, projects, generatedAt);
    const existing = this.app.vault.getAbstractFileByPath(path);
    if (existing instanceof TFile) {
      await this.app.vault.modify(existing, markdown);
      return existing;
    }
    if (existing) throw new Error(`Task briefing path is not a file: ${path}`);
    return this.app.vault.create(path, markdown);
  }

  getById(taskId: string): IndexedTask {
    const conflicts = this.duplicatePaths.get(taskId);
    if (conflicts) throw new Error(`Objective ${taskId} has conflicting copies. Reconcile them before editing: ${conflicts.join("; ")}`);
    const task = this.index.get(taskId);
    if (!task) throw new Error(`No task matched ID ${taskId}.`);
    return task;
  }

  private querySources(): { tasks: QueryableTask[]; projects: QueryableProject[] } {
    const indexedTasks = this.list({ includeArchived: true });
    const projectGroups = new Map<string, { name: string; active: boolean }>();
    for (const task of indexedTasks) {
      const name = task.record.project.trim();
      if (!name) continue;
      const key = normalizeSearch(name);
      const current = projectGroups.get(key);
      projectGroups.set(key, {
        name: current?.name || name,
        active: Boolean(current?.active || !task.archived)
      });
    }
    return {
      tasks: indexedTasks.map((task) => ({
        record: task.record,
        notes: task.notes,
        updates: task.updates,
        taskPath: task.taskFile.path,
        updatesPath: task.updatesFile?.path || "",
        projectPath: "",
        archived: task.archived
      })),
      projects: [...projectGroups.values()].map((project) => ({
        name: project.name,
        status: project.active ? "active" : "archived",
        notes: "",
        path: ""
      }))
    };
  }

  findByIdOrQuery(taskId: string, query = ""): IndexedTask {
    if (taskId && this.index.has(taskId)) return this.getById(taskId);
    const clean = normalizeSearch(query);
    if (!clean) throw new Error("A task ID is required.");
    const matches = this.list({ includeArchived: true }).filter((task) => {
      return [
        task.record.title,
        task.folderPath,
        task.taskFile.path,
        task.record.task_id
      ].some((value) => normalizeSearch(value) === clean);
    });
    if (matches.length === 1) return matches[0];
    if (!matches.length) throw new Error(`No task matched "${query}".`);
    throw new Error(`Multiple tasks matched "${query}". Select a stable task ID.`);
  }

  resolveFromFile(file: TFile | null): IndexedTask | null {
    if (!file) return null;
    const exact = this.list({ includeArchived: true }).find((task) => {
      return file.path === task.taskFile.path || file.path === task.updatesFile?.path;
    });
    if (exact) return exact;
    const related = this.list({ includeArchived: true }).filter((task) => {
      return task.relatedFiles.some((entry) => entry.file.path === file.path);
    });
    return related.length === 1 ? related[0] : null;
  }

  async createFromClip(item: CreateTaskItem, requestId: string, createdAt: string): Promise<IndexedTask> {
    return this.createTask({
      title: item.title,
      details: item.details,
      status: item.status,
      project: item.project,
      people: item.people,
      source: item.source,
      tags: item.tags,
      createdAt
    }, { requestId, actor: "Browser clipper" });
  }

  async createTask(
    input: NewTaskWorkspaceInput,
    audit: { requestId?: string; actor?: string } = {}
  ): Promise<IndexedTask> {
    let record = createTaskRecord(input);
    const names = new Set<string>();
    for (const action of input.initialActions || []) {
      const title = action.trim();
      if (!title) continue;
      const clean = sanitizeTitleForPath(title);
      if ([".", ".."].includes(clean)) throw new Error("Enter a descriptive action title.");
      const base = `Subtasks/${clean}`;
      let folder = base, suffix = 2;
      while (names.has(folder.toLowerCase())) folder = `${base} (${suffix++})`;
      names.add(folder.toLowerCase());
      record.subtasks.push({id:createTaskId(),title,completed:false,status:"do-soon",due:"",notes:"",history:"",source_task_id:"",attachment_folder:folder});
    }
    if (this.index.has(record.task_id) || this.creatingIds.has(record.task_id)) throw new Error(`Task ID ${record.task_id} already exists.`);
    this.creatingIds.add(record.task_id);
    try {
    const destination = input.destination?.trim();
    let folderPath: string;
    let paths: { taskPath: string; updatesPath: string };
    let filesPath: string;
    if (destination) {
      const normalized = normalizeTaskRelocationDestination(destination);
      if (!this.listRelocationDestinations().includes(normalized)) throw new Error("Choose an existing folder from Programs or Areas.");
      if (record.status === "archived") throw new Error("New objectives in Programs or Areas must be open.");
      const bundle = await this.availableRelocationPaths(normalized, record);
      folderPath = bundle.bundlePath;
      paths = bundle;
      filesPath = bundle.filesPath;
      record = updateTaskFields(record, { location: folderPath });
    } else {
      folderPath = await this.workspaceForRecord(record);
      await this.ensureWorkspaceFolders(folderPath);
      paths = await this.availableTaskPaths(folderPath, record);
      filesPath = taskArtifactFilesPath(folderPath, artifactFolderFromTaskPath(paths.taskPath));
    }
    const taskPath = paths.taskPath;
    const updatesPath = paths.updatesPath;
    const body = buildTaskBody(record, input.details || "", input.outcome || "");
    let taskFile: TFile | null = null;
    try {
      await this.ensureFolder(filesPath);
      for (const action of record.subtasks) await this.ensureFolder(`${filesPath}/${action.attachment_folder}`);
      taskFile = await this.app.vault.create(taskPath, renderTaskMarkdown(record, body));
      const updates = appendUpdateMarkdown(renderUpdatesMarkdown(), {
        actor: audit.actor || "Franklin",
        type: input.legacyStatus ? "migration" : "created",
        text: input.legacyStatus ? `Imported task from legacy status ${input.legacyStatus}.` : "Task workspace created.",
        createdAt: record.created_at,
        requestId: audit.requestId,
        newStatus: record.status
      });
      await this.app.vault.create(updatesPath, updates);
    } catch (error) {
      if (taskFile) await this.app.vault.delete(taskFile, true);
      const updateFile = this.app.vault.getAbstractFileByPath(updatesPath);
      if (updateFile instanceof TFile) await this.app.vault.delete(updateFile, true);
      if (destination) await this.removeEmptyArchivedSourceFolders(folderPath);
      throw error;
    }
    await this.refresh();
    return this.getById(record.task_id);
    } finally {
      this.creatingIds.delete(record.task_id);
    }
  }

  async createTasks(
    inputs: NewTaskWorkspaceInput[],
    audit: { requestId?: string; actor?: string } = {}
  ): Promise<IndexedTask[]> {
    if (!inputs.length) throw new Error("Add at least one task.");
    const planned = inputs.map((input) => {
      const record = createTaskRecord(input);
      return {
        ...input,
        taskId: record.task_id,
        createdAt: record.created_at,
        updatedAt: record.updated_at
      };
    });
    const plannedIds = new Set<string>();
    for (const input of planned) {
      if (!input.taskId || this.index.has(input.taskId) || plannedIds.has(input.taskId)) {
        throw new Error(`Task ID ${input.taskId || "unknown"} already exists.`);
      }
      plannedIds.add(input.taskId);
    }

    const created: IndexedTask[] = [];
    try {
      for (const input of planned) {
        created.push(await this.createTask(input, audit));
      }
      return created;
    } catch (error) {
      try {
        await this.rollbackTaskWorkspaces(plannedIds);
      } catch (rollbackError) {
        await this.refresh();
        throw new Error(
          `Batch creation failed and rollback needs attention: `
          + `${rollbackError instanceof Error ? rollbackError.message : String(rollbackError)}`
        );
      }
      await this.refresh();
      throw new Error(`Batch creation was rolled back: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  async appendUpdate(taskId: string, input: TaskUpdateInput): Promise<IndexedTask> {
    const task = this.getById(taskId);
    const updatesFile = await this.ensureUpdatesFile(task);
    let changed = false;
    const append = (current: string) => {
      const next = appendUpdateMarkdown(current, input);
      changed = next !== current;
      return next;
    };
    if (typeof this.app.vault.process === "function") await this.app.vault.process(updatesFile, append);
    else {
      const next = append(await this.app.vault.read(updatesFile));
      if (changed) await this.app.vault.modify(updatesFile, next);
    }
    if (changed) await this.touchTask(task, input.createdAt ? new Date(input.createdAt) : new Date());
    await this.refresh();
    return this.getById(taskId);
  }

  private subtaskById(task: IndexedTask, subtaskId: string): TaskSubtask {
    const sub = task.record.subtasks.find((item) => item.id === subtaskId);
    if (!sub) throw new Error("Subtask no longer exists. Refresh the dashboard.");
    return sub;
  }

  subtaskFolder(taskId: string, subtaskId: string): string {
    const task = this.getById(taskId);
    const relative = this.subtaskById(task, subtaskId).attachment_folder;
    if (!/^Subtasks\/[^/\\]+$/.test(relative) || relative.split("/").some((part) => part === "." || part === "..")) {
      throw new Error("Invalid subtask attachment directory.");
    }
    const key = relative.normalize("NFC").toLocaleLowerCase();
    if (task.record.subtasks.some(item => item.id !== subtaskId && item.attachment_folder.normalize("NFC").toLocaleLowerCase() === key))
      throw Error("This action attachment folder is shared with another action. Resolve the duplicate before opening or editing files.");
    return normalizePath(`${this.relatedFilesPath(task)}/${relative}`);
  }

  subtaskFiles(taskId: string, subtaskId: string): TFile[] {
    if (!this.subtaskById(this.getById(taskId), subtaskId).attachment_folder) return [];
    const prefix = `${this.subtaskFolder(taskId, subtaskId)}/`;
    return this.app.vault.getFiles().filter((file) => file.path.startsWith(prefix));
  }

  objectiveFiles(taskId: string): TaskRelatedFile[] {
    const task = this.getById(taskId);
    const actionRoot = `${normalizePath(this.relatedFilesPath(task))}/Subtasks/`;
    return task.relatedFiles.filter((related) => !normalizePath(related.file.path).startsWith(actionRoot));
  }

  private readonly actionFolderWrites = new Map<string, Promise<string>>();

  async ensureSubtaskFolder(taskId: string, subtaskId: string): Promise<string> {
    const key = JSON.stringify([taskId, subtaskId]);
    const pending = this.actionFolderWrites.get(key);
    if (pending) return pending;
    const write = this.prepareSubtaskFolder(taskId, subtaskId);
    this.actionFolderWrites.set(key, write);
    try { return await write; }
    finally { this.actionFolderWrites.delete(key); }
  }

  private async prepareSubtaskFolder(taskId: string, subtaskId: string): Promise<string> {
    const task = this.getById(taskId);
    const sub = this.subtaskById(task, subtaskId);
    if (sub.attachment_folder) {
      const path = this.subtaskFolder(taskId, subtaskId);
      await this.ensureFolder(path);
      return path;
    }
    // Old/imported actions can legitimately have no folder. Only create on an
    // explicit file operation; never claim an existing unassigned directory.
    const root = this.relatedFilesPath(task);
    const notePath = task.taskFile.path;
    const title = sanitizeTitleForPath(sub.title);
    const base = ["", ".", ".."].includes(title) ? "Action" : title;
    await this.ensureFolder(`${root}/Subtasks`);
    for (let suffix = 1; suffix <= 999; suffix++) {
      const relative = `Subtasks/${base}${suffix === 1 ? "" : ` (${suffix})`}`;
      const path = normalizePath(`${root}/${relative}`);
      if (task.record.subtasks.some((item) => item.attachment_folder.toLowerCase() === relative.toLowerCase())
        || this.app.vault.getAbstractFileByPath(path) || await this.app.vault.adapter.stat(path)) continue;
      try { await this.app.vault.createFolder(path); }
      catch (error) { if (await this.app.vault.adapter.stat(path)) continue; throw error; }
      try {
        await this.app.vault.process(task.taskFile, (content) => {
          if (task.taskFile.path !== notePath) throw new Error("The objective moved. Reopen the action and try again.");
          const { record } = parseTaskMarkdown(content);
          const latest = record.subtasks.find((item) => item.id === subtaskId);
          if (record.task_id !== taskId || !latest || latest.attachment_folder ||
            record.subtasks.some((item) => item.attachment_folder.toLowerCase() === relative.toLowerCase())) {
            throw new Error("Action folders changed. Reopen the action and try again.");
          }
          return patchConversionMetadata(content, {
            subtasks: record.subtasks.map((item) => item.id === subtaskId ? { ...item, attachment_folder: relative } : item)
          });
        });
      } catch (error) {
        const created = this.app.vault.getAbstractFileByPath(path);
        if (created instanceof TFolder && this.folderIsEmpty(path)) {
          try { await this.app.vault.trash(created, true); } catch { /* leave an empty folder rather than mask the error */ }
        }
        throw error;
      }
      await this.refresh();
      return this.subtaskFolder(taskId, subtaskId);
    }
    throw new Error("Could not choose a unique action folder.");
  }

  private async writeSubtasks(taskId: string, change: (items: TaskSubtask[]) => TaskSubtask[]): Promise<void> {
    const task = this.getById(taskId);
    const document = parseTaskMarkdown(await this.app.vault.read(task.taskFile));
    const next = updateTaskFields(document.record, { subtasks: change(document.record.subtasks) });
    await this.app.vault.modify(task.taskFile, patchConversionMetadata(await this.app.vault.read(task.taskFile), {subtasks:next.subtasks,updated_at:next.updated_at}));
    await this.refresh();
  }

  async addSubtask(taskId: string, title: string, fields: Partial<Pick<TaskSubtask, "due" | "notes" | "status">> = {}): Promise<TaskSubtask> {
    const task = this.getById(taskId);
    if (task.archived) throw new Error("Reopen the parent objective first.");
    const clean = title.trim();
    if (!clean) throw new Error("Enter an action title.");
    if ([".", ".."].includes(sanitizeTitleForPath(clean))) throw new Error("Enter a descriptive action title.");
    const id = createTaskId();
    const base = `Subtasks/${sanitizeTitleForPath(clean)}`;
    let folder = base;
    let suffix = 2;
    while (task.record.subtasks.some((item) => item.attachment_folder.toLowerCase() === folder.toLowerCase())
      || await this.app.vault.adapter.stat(`${this.relatedFilesPath(task)}/${folder}`)) folder = `${base} (${suffix++})`;
    const sub: TaskSubtask = { id, title: clean, completed: fields.status === "completed", status: fields.status || "do-soon", due: fields.due || "", notes: fields.notes || "", history: "", source_task_id: "", attachment_folder: folder };
    await this.ensureFolder(`${this.relatedFilesPath(task)}/${folder}`);
    await this.writeSubtasks(taskId, (items) => [...items, sub]);
    return sub;
  }

  /** Return the action attached to this exact Markdown source within its canonical parent. */
  async readCapturedAction(taskId: string, path: string, source: CaptureActionSource): Promise<CaptureActionSnapshot | null> {
    const task = this.getById(taskId);
    if (task.archived || task.taskFile.path !== path || !isOpenObjective(task.record)) throw Error("The linked objective moved, closed or is read-only.");
    if (!await source.validate()) throw Error("The source changed. Reopen the capture.");
    const current = parseTaskMarkdown(await this.app.vault.read(task.taskFile)).record;
    if (task.taskFile.path !== path || current.task_id !== taskId || !isOpenObjective(current)) throw Error("The linked objective changed.");
    const action = sourceLinkedAction(current, source);
    return action ? actionSnapshot(path, taskId, action) : null;
  }

  /** Source-guarded record write: a single authoritative Markdown/YAML transaction. */
  async saveCapturedAction(taskId: string, path: string, source: CaptureActionSource, patch: CaptureActionPatch,
    expected: CaptureActionSnapshot | null): Promise<CaptureActionSnapshot> {
    const task = this.getById(taskId), file = task.taskFile;
    if (task.archived || file.path !== path || !isOpenObjective(task.record)) throw Error("The linked objective moved, closed or is read-only.");
    if (!await source.validate()) throw Error("The source changed. Reopen the capture.");
    let create: {id:string;attachmentFolder:string} | undefined;
    if (expected === null) {
      // Never silently duplicate an already-linked source into another objective.
      const elsewhere = this.list({includeArchived:true}).some(t => t.record.task_id !== taskId &&
        t.record.subtasks.some(a => exactCaptureLink(a.notes,source)));
      if (elsewhere) throw Error("This capture already links to an action under another objective. Open its existing action.");
      const title = (patch.title ?? source.title).trim();
      const clean = sanitizeTitleForPath(title);
      if (!title || [".",".."].includes(clean)) throw Error("Enter a descriptive action title.");
      const base = "Subtasks/" + clean;
      let folder = base, suffix = 2;
      while (task.record.subtasks.some(a=>a.attachment_folder.toLowerCase()===folder.toLowerCase()) ||
          await this.app.vault.adapter.stat(this.relatedFilesPath(task)+"/"+folder)) folder=`${base} (${suffix++})`;
      create={id:createTaskId(),attachmentFolder:folder};
    }
    if (!await source.validate()) throw Error("The source changed. Reopen the capture.");
    let written: TaskSubtask | undefined;
    await this.app.vault.process(file, markdown => {
      const current = this.getById(taskId);
      if(current.taskFile!==file || current.archived || file.path!==path) throw Error("The linked objective moved, closed or is read-only.");
      const result = patchCaptureAction(markdown, taskId, path, source, patch, expected, create, new Date().toISOString());
      written=result.action;
      return result.text;
    });
    await this.refresh();
    if(!written)throw Error("Could not verify the saved action.");
    const current = this.getById(taskId);
    const saved = current.record.subtasks.find(a=>a.id===written!.id);
    if(!saved || !exactCaptureLink(saved.notes,source))throw Error("The saved action changed. Reopen it; do not retry automatically.");
    // The canonical record owns its attachment folder. A missing folder can be
    // re-created by the usual attachment workflow; never repeat the note write.
    if(create){try{await this.ensureSubtaskFolder(taskId,saved.id);}catch(error){console.warn("[FJG Objective Manager] Could not ready action attachment folder",error);}}
    return actionSnapshot(path,taskId,saved);
  }

  async moveSubtask(taskId: string, id: string, direction: "up" | "down"): Promise<void> {
    if (this.getById(taskId).archived) throw new Error("Reopen the parent objective first.");
    if (direction !== "up" && direction !== "down") throw new Error("Choose up or down.");
    await this.writeSubtasks(taskId, (items) => {
      const index = items.findIndex((item) => item.id === id);
      if (index < 0) throw new Error("Action not found. Refresh the objective.");
      const target = index + (direction === "up" ? -1 : 1);
      if (target < 0 || target >= items.length) return items;
      const next = [...items];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  }

  /** Apply the visible order to the same slots in the latest note, leaving hidden actions in place. */
  async reorderChecklistActions(taskId: string, observedPath: string,
    expectedIds: readonly string[], orderedVisibleIds: readonly string[]): Promise<void> {
    const task = this.getById(taskId);
    const stale = () => new Error("The checklist changed. Reopen Reorder actions before saving.");
    if (task.taskFile.path !== observedPath) throw stale();
    const ids = new Set(orderedVisibleIds);
    if (ids.size < 2 || ids.size !== orderedVisibleIds.length) throw stale();
    await this.app.vault.process(task.taskFile, content => {
      const current = this.getById(taskId);
      const { record } = parseTaskMarkdown(content);
      const items = record.subtasks;
      if (task.taskFile.path !== observedPath || current.taskFile !== task.taskFile || record.task_id !== taskId ||
          current.archived || record.__fjgSourceArchived || record.status === "archived" ||
          record.status === "completed" || isConvertedOriginal(record) ||
          items.length !== expectedIds.length || new Set(items.map(item => item.id)).size !== items.length ||
          items.some((item, index) => item.id !== expectedIds[index])) throw stale();
      const movable = items.filter(item => ids.has(item.id) && item.status !== "archived");
      if (movable.length !== ids.size) throw stale();
      if (movable.every((item, index) => item.id === orderedVisibleIds[index])) return content;
      // Reorder the original YAML entries, not normalized objects. This preserves
      // custom action fields, comments, notes, and attachment paths.
      const frontmatter = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
      if (!frontmatter) throw stale();
      const meta = YAML.parseDocument(frontmatter[1]);
      const sequence = meta.get("subtasks", true);
      if (meta.errors.length || !YAML.isSeq(sequence) || sequence.items.length !== expectedIds.length) throw stale();
      const entries = new Map(sequence.items.map((node, index) => {
        if (!YAML.isMap(node) || node.get("id") !== expectedIds[index]) throw stale();
        return [expectedIds[index], node] as const;
      }));
      let slot = 0;
      sequence.items = expectedIds.map(id => entries.get(ids.has(id) ? orderedVisibleIds[slot++] : id)!);
      meta.set("updated_at", new Date().toISOString());
      return `---\n${meta.toString()}---${content.slice(frontmatter[0].length)}`;
    });
    await this.refresh();
  }

  async updateSubtask(taskId: string, id: string, patch: Partial<Pick<TaskSubtask, "title" | "status" | "due" | "notes">>): Promise<void> {
    if (!this.getById(taskId).record.subtasks.some((item) => item.id === id)) throw new Error("Subtask not found.");
    if (patch.title !== undefined && !patch.title.trim()) throw new Error("Enter a subtask title.");
    await this.writeSubtasks(taskId, (items) => items.map((item) => item.id === id ? {
      ...item, ...patch, completed: (patch.status || item.status) === "completed"
    } : item));
  }

  async patchActionDetails(target: ReviewTarget, original: TaskSubtask,
    fields: Pick<TaskSubtask, "title" | "status" | "due" | "notes" | "scheduled_for" | "delegated_to" | "estimated_minutes">): Promise<void> {
    const title = fields.title.trim();
    if (!title || !isRecognizedTaskStatus(fields.status)) throw Error("Enter a title and a valid action status.");
    const patch = { ...fields, ...(Object.prototype.hasOwnProperty.call(fields,"estimated_minutes")?{estimated_minutes:validateEstimatedMinutes(fields.estimated_minutes)}:{}), title, due: validatePlanningDay(fields.due),
      scheduled_for: validatePlanningDay(fields.scheduled_for ?? ""), delegated_to: fields.delegated_to?.trim().replace(/[\r\n]+/g, " ") || "" };
    await this.processActionDetails(target, action => {
      const changes: Partial<typeof patch> = {};
      const set = <K extends keyof typeof patch>(key: K) => {
        if ((original[key] ?? "") === (patch[key] ?? "")) return;
        if ((original[key] ?? "") !== (action[key] ?? "")) throw Error("This action changed while you were editing. Reopen it before saving.");
        changes[key] = patch[key];
      };
      (Object.keys(patch) as Array<keyof typeof patch>).forEach(set);
      if (!Object.keys(changes).length) return action;
      const next: TaskSubtask = { ...action, ...changes };
      if (!next.scheduled_for) delete next.scheduled_for;
      if (!next.delegated_to) delete next.delegated_to;
      if(next.estimated_minutes===undefined)delete next.estimated_minutes;
      next.completed = next.status === "completed";
      return next;
    });
  }

  async appendActionUpdate(target: ReviewTarget, text: string): Promise<void> {
    const clean = text.trim();
    if (!clean || clean.length > 8000) throw Error("Enter an action update of 1 to 8,000 characters.");
    await this.processActionDetails(target, action => ({
      ...action, history: [action.history, `### ${new Date().toISOString()}

${clean}`].filter(Boolean).join("\n\n")
    }));
  }

  private async processActionDetails(target: ReviewTarget, change: (action: TaskSubtask) => TaskSubtask): Promise<void> {
    const task = this.getById(target.id), file = task.taskFile;
    if (task.archived || file.path !== target.observedPath || !target.actionId) throw Error("This action moved or is read-only. Reopen it first.");
    await this.app.vault.process(file, source => {
      const { record } = parseTaskMarkdown(source);
      const matches = record.subtasks.filter(action => action.id === target.actionId);
      if (file.path !== target.observedPath || record.task_id !== target.id || matches.length !== 1 ||
          record.status === "completed" || record.status === "archived" || record.converted_to)
        throw Error("This action moved or is read-only. Reopen it first.");
      const old = matches[0], next = change(old);
      if (next === old) return source;
      return patchConversionMetadata(source, { subtasks: record.subtasks.map(action => action.id === old.id ? next : action),
        updated_at: new Date().toISOString() });
    });
    await this.refresh();
  }

  /** Commit only the selected action deadline, checking the latest note inside the vault write. */
  async setActionDueFromVoice(task: IndexedTask, previous: TaskSubtask, due: string, active: () => boolean): Promise<{ parent: IndexedTask; action: TaskSubtask }> {
    const { task_id: id, updated_at: updated } = task.record;
    const path = task.taskFile.path;
    const mtime = task.taskFile.stat.mtime;
    const changed = () => new Error("The objective or action changed. Read it again before setting the deadline.");
    await this.app.vault.process(task.taskFile, content => {
      if (!active()) throw new Error("Voice session has ended; no change was made.");
      const current = this.getById(id);
      const { record } = parseTaskMarkdown(content);
      const matches = record.subtasks.filter(item => item.id === previous.id);
      const action = matches[0];
      if (current.archived || record.__fjgSourceArchived || record.status === "archived" ||
          current.taskFile !== task.taskFile || task.taskFile.path !== path || task.taskFile.stat.mtime !== mtime ||
          record.task_id !== id || record.updated_at !== updated || matches.length !== 1 ||
          action.title !== previous.title || action.due !== previous.due) throw changed();
      if (action.due === due) return content;
      return patchConversionMetadata(content, {
        subtasks: record.subtasks.map(item => item.id === action.id ? { ...item, due } : item),
        updated_at: new Date().toISOString()
      });
    });
    await this.refresh();
    const parent = this.getById(id);
    const actions = parent.record.subtasks.filter(item => item.id === previous.id);
    if (actions.length !== 1 || actions[0].due !== due) throw new Error("The saved action deadline could not be verified. Read it again; do not retry automatically.");
    return { parent, action: actions[0] };
  }

  async addSubtaskNote(taskId: string, id: string, title: string, body: string): Promise<TFile> {
    const folder = await this.ensureSubtaskFolder(taskId, id);
    const path = await this.availableFilePath(folder, `${safeRelatedFileName(title, "Note").replace(/\.md$/i, "")}.md`);
    const file = await this.app.vault.create(path, body);
    await this.refresh();
    return file;
  }

  async importSubtaskFiles(taskId: string, id: string, files: File[]): Promise<void> {
    const folder = await this.ensureSubtaskFolder(taskId, id);
    for (const file of files) {
      const path = await this.availableFilePath(folder, safeRelatedFileName(file.name, "Attachment"));
      await this.app.vault.createBinary(path, await file.arrayBuffer());
    }
    await this.refresh();
  }

  async copyVaultFileToSubtask(taskId: string, id: string, file: TFile): Promise<void> {
    const folder = await this.ensureSubtaskFolder(taskId, id);
    const path = await this.availableFilePath(folder, file.name);
    await this.app.vault.createBinary(path, await this.app.vault.readBinary(file));
    await this.refresh();
  }

  convertedAction(sourceId: string): { parent: IndexedTask; action: TaskSubtask } | null {
    const matches = this.list({ includeArchived: true }).flatMap((parent) =>
      parent.record.subtasks.filter((action) => action.source_task_id === sourceId).map((action) => ({ parent, action })));
    if (matches.length > 1) throw new Error("This objective is linked to multiple actions. Resolve those copies before converting it.");
    return matches[0] || null;
  }

  private async markConverted(sourceId: string, parentId: string, actionId: string): Promise<void> {
    const task=this.getById(sourceId), document=parseTaskMarkdown(await this.app.vault.read(task.taskFile));
    const converted_to={parent_task_id:parentId,action_id:actionId,converted_at:document.record.converted_to?.converted_at || new Date().toISOString()};
    // Preserve source status/history: conversion is not completion.
    await this.app.vault.modify(task.taskFile,patchConversionMetadata(await this.app.vault.read(task.taskFile),{converted_to}));
    await this.refresh();
  }

  private async moveConvertedAction(source: IndexedTask, parent: IndexedTask, previous: IndexedTask, action: TaskSubtask): Promise<void> {
    if (previous.archived) throw new Error(`Reopen “${previous.record.title}” before moving its action.`);
    if (previous.record.task_id === parent.record.task_id) {
      await this.markConverted(source.record.task_id, parent.record.task_id, action.id);
      return;
    }
    const from = this.subtaskFolder(previous.record.task_id, action.id);
    const folder = this.app.vault.getAbstractFileByPath(from);
    if (!(folder instanceof TFolder)) throw new Error(`The action folder under “${previous.record.title}” is missing. Restore it before moving the action.`);
    const base = `Subtasks/${sanitizeTitleForPath(action.title)}`;
    let relative = base;
    let suffix = 2;
    while (parent.record.subtasks.some((item) => item.attachment_folder.toLowerCase() === relative.toLowerCase())
      || await this.app.vault.adapter.stat(`${this.relatedFilesPath(parent)}/${relative}`)) relative = `${base} (${suffix++})`;
    const to = `${this.relatedFilesPath(parent)}/${relative}`;
    await this.ensureFolder(`${this.relatedFilesPath(parent)}/Subtasks`);
    const rewrites = [{ from, to }];
    const references = await this.projectChangeReferenceSnapshots("", rewrites);
    const snapshots = new Map<TFile, string>();
    for (const task of [previous, parent, source, ...references.map((snapshot) => snapshot.task)]) {
      if (!snapshots.has(task.taskFile)) snapshots.set(task.taskFile, await this.app.vault.read(task.taskFile));
    }
    let moved = false;
    try {
      await this.app.fileManager.renameFile(folder, to);
      moved = true;
      for (const snapshot of references) {
        await this.app.vault.modify(snapshot.task.taskFile, patchConversionMetadata(await this.app.vault.read(snapshot.task.taskFile), {
          related_files: snapshot.document.record.related_files.map((path) => rewriteVaultPath(path, rewrites))
        }));
      }
      await this.writeSubtasks(parent.record.task_id, (items) => [...items, { ...action, attachment_folder: relative }]);
      await this.writeSubtasks(previous.record.task_id, (items) => items.filter((item) => item.id !== action.id));
      await this.markConverted(source.record.task_id, parent.record.task_id, action.id);
    } catch (error) {
      if (moved) await this.app.fileManager.renameFile(folder, from);
      for (const [file, content] of snapshots) await this.app.vault.modify(file, content);
      await this.refresh();
      throw error;
    }
  }

  private readonly convertingSources = new Set<string>();
  async convertTaskToSubtask(sourceId: string, parentId: string): Promise<void> {
    if(this.convertingSources.has(sourceId))throw new Error("Conversion already in progress for this objective.");
    this.convertingSources.add(sourceId);
    try {await this.performConversion(sourceId,parentId);} finally {this.convertingSources.delete(sourceId);}
  }

  private async performConversion(sourceId: string, parentId: string): Promise<void> {
    if (sourceId === parentId) throw new Error("A task cannot be its own parent.");
    const source = this.getById(sourceId);
    const parent = this.getById(parentId);
    if (source.archived || parent.archived) throw new Error("Select open tasks for conversion.");
    if (source.record.subtasks.length) throw new Error("Promote or move this task's subtasks before converting it.");
    const existing = this.convertedAction(sourceId);
    if (existing) return this.moveConvertedAction(source, parent, existing.parent, existing.action);
    if (source.record.converted_to) throw new Error("The recorded converted action is unavailable. Restore or resolve its ID link before converting again.");
    const sourceContent = await this.app.vault.read(source.taskFile);
    const parentContent = await this.app.vault.read(parent.taskFile);
    const sourceFiles = this.relatedFilesPath(source);
    const sourceFolder = this.app.vault.getAbstractFileByPath(sourceFiles);
    // Legacy shared Files directories do not have an exclusive ownership boundary.
    if (!source.legacyWorkspace && !source.relocatedBundle && !usesTaskArtifactLayout(source.taskFile)) {
      throw new Error("Convert this older workspace to task folders first.");
    }
    const sub = await this.addSubtask(parentId, source.record.title);
    const destination = `${this.subtaskFolder(parentId, sub.id)}/Attachments`;
    const referenceSnapshots = await this.projectChangeReferenceSnapshots(sourceId, [{ from: sourceFiles, to: destination }]);
    let moved = false;
    try {
      const history = source.updatesFile ? await this.app.vault.read(source.updatesFile) : "";
      await this.writeSubtasks(parentId, (items) => items.map((item) => item.id === sub.id ? {
        ...item, status: source.record.status, completed: source.record.status === "completed", due: source.record.due,
        notes: source.notes, history, source_task_id: sourceId,
        ...(source.record.scheduled_for ? { scheduled_for: source.record.scheduled_for } : {}),
        ...(source.record.delegated_to ? { delegated_to: source.record.delegated_to } : {}),
        ...(source.record.people?.length ? { people: [...source.record.people] } : {})
      } : item));
      if (sourceFolder instanceof TFolder) {
        await this.app.fileManager.renameFile(sourceFolder, destination);
        moved = true;
      }
      for (const snapshot of referenceSnapshots) {
        const document = parseTaskMarkdown(await this.app.vault.read(snapshot.task.taskFile));
        await this.app.vault.modify(snapshot.task.taskFile, patchConversionMetadata(await this.app.vault.read(snapshot.task.taskFile), {
          related_files: document.record.related_files.map((path) => rewriteVaultPath(path, [{ from: sourceFiles, to: destination }]))
        }));
      }
      // Retain external/shared references in the original archived task.
      const document = parseTaskMarkdown(await this.app.vault.read(source.taskFile));
      const references = document.record.related_files.map((path) => path.startsWith(`${sourceFiles}/`) ? destination + path.slice(sourceFiles.length) : path);
      await this.app.vault.modify(source.taskFile, patchConversionMetadata(await this.app.vault.read(source.taskFile), { related_files: references }));
      await this.refresh();
      await this.markConverted(sourceId, parentId, sub.id);
    } catch (error) {
      if (moved && sourceFolder) await this.app.fileManager.renameFile(sourceFolder, sourceFiles);
      for (const snapshot of referenceSnapshots) await this.app.vault.modify(snapshot.task.taskFile, snapshot.content);
      await this.app.vault.modify(parent.taskFile, parentContent);
      await this.app.vault.modify(source.taskFile, sourceContent);
      await this.refresh();
      throw error;
    }
  }

  async promoteSubtask(parentId: string, subtaskId: string): Promise<IndexedTask> {
    const parent = this.getById(parentId);
    const sub = parent.record.subtasks.find((item) => item.id === subtaskId);
    if (!sub) throw new Error("Subtask not found.");
    const oldParent = await this.app.vault.read(parent.taskFile);
    const sourcePath = await this.ensureSubtaskFolder(parentId, subtaskId);
    const sourceFolder = this.app.vault.getAbstractFileByPath(sourcePath);
    if (!(sourceFolder instanceof TFolder)) throw new Error("Subtask folder missing.");
    const created = await this.createTask({ title: sub.title, status: sub.status, due: sub.due, scheduledFor: sub.scheduled_for, delegatedTo: sub.delegated_to, people: sub.people, project: parent.record.project, details: sub.notes });
    const destination = `${this.relatedFilesPath(created)}/Subtask materials`;
    const referenceSnapshots = await this.projectChangeReferenceSnapshots(created.record.task_id, [{ from: sourcePath, to: destination }]);
    let moved = false;
    try {
      if (sub.history && created.updatesFile) await this.app.vault.modify(created.updatesFile, sub.history);
      await this.app.fileManager.renameFile(sourceFolder, destination);
      moved = true;
      for (const snapshot of referenceSnapshots) {
        const document = parseTaskMarkdown(await this.app.vault.read(snapshot.task.taskFile));
        await this.app.vault.modify(snapshot.task.taskFile, renderTaskMarkdown(updateTaskFields(document.record, {
          related_files: document.record.related_files.map((path) => rewriteVaultPath(path, [{ from: sourcePath, to: destination }]))
        }), document.body));
      }
      await this.writeSubtasks(parentId, (items) => items.filter((item) => item.id !== subtaskId));
      return this.getById(created.record.task_id);
    } catch (error) {
      if (moved) await this.app.fileManager.renameFile(sourceFolder, sourcePath);
      for (const snapshot of referenceSnapshots) await this.app.vault.modify(snapshot.task.taskFile, snapshot.content);
      await this.app.vault.modify(parent.taskFile, oldParent);
      // Remove only the newly-created, uncommitted task notes. Attachments were restored above.
      if (created.updatesFile) await this.app.vault.delete(created.updatesFile, true);
      await this.app.vault.delete(created.taskFile, true);
      await this.refresh();
      throw error;
    }
  }

  startHereFile(taskId: string): TFile | null {
    const task = this.getById(taskId);
    return this.objectiveFiles(taskId).find(item => item.file.extension === "md"
      && (item.file.basename === "Start Here" || item.file.basename === `${sanitizeTitleForPath(task.record.title)} - Start Here`))?.file || null;
  }

  private readonly startHereWrites = new Map<string, Promise<TFile>>();
  async ensureStartHereNote(taskId: string): Promise<TFile> {
    const existing = this.startHereFile(taskId);
    if (existing) return existing;
    const pending = this.startHereWrites.get(taskId);
    if (pending) return pending;
    const task = this.getById(taskId);
    if (task.archived) throw new Error("Reopen this objective before creating its Start Here note.");
    const link = `[[${task.taskFile.path.replace(/\.md$/i, "")}]]`;
    const write = this.createRelatedNote(taskId, "Start Here", [
      "## Outcome", "Describe what success looks like.", "", "## Current status",
      `See ${link} for the current status. The workspace reads it live.`, "",
      "## Next action", "Choose or add the next action in the objective workspace; it reads the action record live.", "",
      "## Open questions / waiting", "Record open questions, blockers and who or what you are waiting for.", "",
      "## Key files", `Objective record: ${link}`, "List the key files you want to return to."
    ].join("\n"));
    this.startHereWrites.set(taskId, write);
    try { return await write; } finally { this.startHereWrites.delete(taskId); }
  }

  async createRelatedNote(taskId: string, title: string, content = ""): Promise<TFile> {
    const task = this.getById(taskId);
    const cleanTitle = safeRelatedFileName(title, "Untitled note").replace(/\.md$/i, "").trim();
    if (!cleanTitle) throw new Error("Enter a note title.");
    if (isCanonicalTaskFile(`${cleanTitle}.md`)) {
      throw new Error("That name is reserved for the task workspace.");
    }
    const filesPath = this.relatedFilesPath(task);
    await this.ensureFolder(filesPath);
    const fileName = task.legacyWorkspace || task.record.project || usesTaskArtifactLayout(task.taskFile)
      ? `${cleanTitle}.md`
      : `${sanitizeTitleForPath(task.record.title)} - ${cleanTitle}.md`;
    const path = await this.availableFilePath(filesPath, fileName);
    const body = [`# ${cleanTitle}`, "", content.trim(), ""].join("\n").replace(/\n{3,}/g, "\n\n");
    const file = await this.app.vault.create(path, body);
    try {
      await this.addRelatedFileReference(task, file.path);
    } catch (error) {
      await this.app.vault.delete(file, true);
      throw error;
    }
    await this.refresh();
    return file;
  }

  async importRelatedFiles(taskId: string, files: File[]): Promise<TFile[]> {
    const task = this.getById(taskId);
    const attachmentsPath = this.relatedFilesPath(task);
    await this.ensureFolder(attachmentsPath);
    const created: TFile[] = [];
    for (const source of files) {
      const name = safeRelatedFileName(source.name, "Attachment");
      const fileName = task.legacyWorkspace || task.record.project || usesTaskArtifactLayout(task.taskFile)
        ? name
        : `${sanitizeTitleForPath(task.record.title)} - ${name}`;
      const path = await this.availableFilePath(attachmentsPath, fileName);
      const file = await this.app.vault.createBinary(path, await source.arrayBuffer());
      try {
        await this.addRelatedFileReference(task, file.path);
        created.push(file);
      } catch (error) {
        await this.app.vault.delete(file, true);
        throw error;
      }
    }
    await this.refresh();
    return created;
  }

  async availableAttachmentPath(taskId: string, fileName: string, preferredPath = ""): Promise<string> {
    const task = this.getById(taskId);
    const attachmentsPath = this.relatedFilesPath(task);
    await this.ensureFolder(attachmentsPath);
    if (preferredPath) {
      const normalized = normalizePath(preferredPath);
      if (!normalized.startsWith(`${attachmentsPath}/`)) {
        throw new Error("The Gmail attachment destination is outside the task attachments folder.");
      }
      const cached = this.app.vault.getAbstractFileByPath(normalized);
      const diskEntry = cached ? null : await this.app.vault.adapter.stat(normalized);
      if (cached || diskEntry) {
        throw new Error(`The Gmail attachment destination already exists: ${normalized}`);
      }
      return normalized;
    }
    const name = task.legacyWorkspace || task.record.project || usesTaskArtifactLayout(task.taskFile)
      ? fileName || "Email.md"
      : `${sanitizeTitleForPath(task.record.title)} - ${fileName || "Email.md"}`;
    if (name.includes("/") || name.includes("\\")) {
      throw new Error("The Gmail email filename must not contain a folder path.");
    }
    return this.availableFilePath(attachmentsPath, name);
  }

  async moveVaultFileToTaskAttachments(taskId: string, source: TFile, targetPath: string): Promise<TFile> {
    const task = this.getById(taskId);
    const attachmentsPath = this.relatedFilesPath(task);
    const normalizedTarget = normalizePath(targetPath);
    if (!normalizedTarget.startsWith(`${attachmentsPath}/`)) {
      throw new Error("The Gmail attachment destination is outside the task attachments folder.");
    }
    if (this.app.vault.getAbstractFileByPath(normalizedTarget) || await this.app.vault.adapter.stat(normalizedTarget)) {
      throw new Error(`The Gmail attachment destination already exists: ${normalizedTarget}`);
    }
    const originalSourcePath = source.path;
    await this.app.fileManager.renameFile(source, normalizedTarget);
    const moved = this.app.vault.getAbstractFileByPath(normalizedTarget);
    if (!(moved instanceof TFile)) {
      throw new Error(`The moved Gmail email was not found at ${normalizedTarget}.`);
    }
    try {
      await this.addRelatedFileReference(task, moved.path);
    } catch (error) {
      await this.app.fileManager.renameFile(moved, originalSourcePath);
      throw error;
    }
    await this.refresh();
    return moved;
  }

  private readonly statusWrites = new Map<string, Promise<IndexedTask>>();

  async changeStatus(taskId: string, target: string, actor = "Franklin", text = ""): Promise<IndexedTask> {
    const prior = this.statusWrites.get(taskId);
    const operation = (async () => {
      if (prior) await prior.catch(() => undefined);
      return this.changeStatusInPlace(taskId, target, actor, text);
    })();
    this.statusWrites.set(taskId, operation);
    try { return await operation; }
    finally { if (this.statusWrites.get(taskId) === operation) this.statusWrites.delete(taskId); }
  }

  async restoreTask(taskId: string, actor = "Franklin"): Promise<IndexedTask> {
    return this.changeStatus(taskId, "restore", actor);
  }

  private async changeStatusInPlace(taskId: string, target: string, actor: string, text: string): Promise<IndexedTask> {
    const task = this.getById(taskId);
    const oldTaskContent = await this.app.vault.read(task.taskFile);
    const taskDocument = parseTaskMarkdown(oldTaskContent);
    const previous = taskDocument.record.status;
    if (target === "restore" && previous !== "archived" && previous !== "completed") return task;
    const existingHistory = task.updatesFile ? await this.app.vault.read(task.updatesFile) : "";
    const archivedTransitions = [...existingHistory.matchAll(/^- Status: `([^`]+)` → `archived`\s*$/gm)];
    const historicStatus = archivedTransitions.at(-1)?.[1];
    const restoreStatus = taskDocument.record.completed_from_status || taskDocument.record.archived_from_status
      || (historicStatus && historicStatus !== "archived" && isRecognizedTaskStatus(historicStatus) ? normalizeStatus(historicStatus) : "inbox");
    const status = target === "restore"
      ? restoreStatus
      : normalizeStatus(target === "archived" ? "completed" : target);
    if (previous === status) return task;
    const at = new Date();
    const nextRecord = transitionTaskRecord(taskDocument.record, status, at);
    const frontmatter = oldTaskContent.match(/^---\r?\n([\s\S]*?)\r?\n---/);
    if (!frontmatter) throw new Error("Objective frontmatter is missing.");
    const metadata = YAML.parseDocument(frontmatter[1]);
    for (const key of ["status", "updated_at", "completed_at", "archived_at", "archived_from_status", "completed_from_status"] as const) {
      if (nextRecord[key] !== undefined) metadata.set(key, nextRecord[key]);
    }
    const nextTaskContent = `---\n${metadata.toString()}---${oldTaskContent.slice(frontmatter[0].length)}`;
    const updatesFile = await this.ensureUpdatesFile(task);
    const oldUpdates = await this.app.vault.read(updatesFile);
    const nextUpdates = appendUpdateMarkdown(oldUpdates, {
      actor,
      type: status === "archived" ? "archived" : previous === "archived" ? "reopened" : status === "completed" ? "completed" : "status-change",
      text: text || `Status changed from ${previous} to ${status}. Files remain in place.`,
      previousStatus: previous,
      newStatus: status,
      createdAt: at.toISOString()
    });
    // Detect edits made while preparing the change; never overwrite those edits during rollback.
    if (await this.app.vault.read(task.taskFile) !== oldTaskContent || await this.app.vault.read(updatesFile) !== oldUpdates)
      throw new Error("Objective changed while preparing status update. Refresh and try again.");
    let historyWritten = false;
    try {
      await this.app.vault.modify(updatesFile, nextUpdates);
      historyWritten = true;
      if (await this.app.vault.read(task.taskFile) !== oldTaskContent)
        throw new Error("Objective changed while saving status update. Refresh and try again.");
      await this.app.vault.modify(task.taskFile, nextTaskContent);
    } catch (error) {
      if (historyWritten && await this.app.vault.read(updatesFile) === nextUpdates)
        await this.app.vault.modify(updatesFile, oldUpdates);
      throw error;
    }
    await this.refresh();
    return this.getById(taskId);
  }

  async changeProject(
    taskId: string,
    projectName: string,
    actor = "Franklin"
  ): Promise<IndexedTask> {
    const task = this.getById(taskId);
    const canonicalProject = String(projectName || "").replace(/\s+/g, " ").trim();
    const at = new Date();
    const oldTaskContent = await this.app.vault.read(task.taskFile);
    const taskDocument = parseTaskMarkdown(oldTaskContent);
    const nextRecord = updateTaskFields(taskDocument.record, { project: canonicalProject }, at);
    if (
      normalizeSearch(taskDocument.record.project) === normalizeSearch(canonicalProject)
      && taskDocument.record.tags.join("\n") === nextRecord.tags.join("\n")
    ) return task;
    const updatesFile = await this.ensureUpdatesFile(task);
    const oldUpdates = await this.app.vault.read(updatesFile);
    const previous = task.record.project.trim() || "No project";
    const next = canonicalProject || "No project";
    const nextUpdates = appendUpdateMarkdown(oldUpdates, {
      actor,
      type: "fields-changed",
      text: `Project tag changed from ${previous} to ${next}. Task location unchanged.`,
      createdAt: at.toISOString()
    });
    try {
      await this.app.vault.modify(updatesFile, nextUpdates);
      await this.app.vault.modify(task.taskFile, renderTaskMarkdown(nextRecord, taskDocument.body));
    } catch (error) {
      const rollbackErrors: string[] = [];
      try {
        await this.app.vault.modify(task.taskFile, oldTaskContent);
      } catch (rollbackError) {
        rollbackErrors.push(rollbackError instanceof Error ? rollbackError.message : String(rollbackError));
      }
      try {
        await this.app.vault.modify(updatesFile, oldUpdates);
      } catch (rollbackError) {
        rollbackErrors.push(rollbackError instanceof Error ? rollbackError.message : String(rollbackError));
      }
      await this.refresh();
      if (rollbackErrors.length) {
        throw new Error(`Task project tag change failed and rollback needs attention: ${rollbackErrors.join("; ")}`);
      }
      throw new Error(`Task project tag change failed: ${error instanceof Error ? error.message : String(error)}`);
    }

    await this.refresh();
    return this.getById(taskId);
  }

  async relocateTask(
    taskId: string,
    destinationPath: string,
    actor = "Franklin"
  ): Promise<IndexedTask> {
    if (this.movingIds.has(taskId)) throw new Error("This objective is already being moved.");
    this.movingIds.add(taskId);
    try {
      return await this.relocateTaskOnce(taskId, destinationPath, actor);
    } finally {
      this.movingIds.delete(taskId);
    }
  }

  private async relocateTaskOnce(taskId: string, destinationPath: string, actor: string): Promise<IndexedTask> {
    const task = this.getById(taskId);
    if (task.archived || task.record.status === "archived") {
      throw new Error("Reopen the task before moving it to Programs or Areas.");
    }
    const destination = normalizeTaskRelocationDestination(destinationPath);
    const destinationFolder = this.app.vault.getAbstractFileByPath(destination);
    if (!(destinationFolder instanceof TFolder)) {
      throw new Error(`Destination folder not found: ${destination}`);
    }
    const currentLocation = this.relocationLocationForTask(taskId);
    if (task.relocatedBundle && normalizePath(currentLocation) === destination) {
      throw new Error("This task is already in that folder.");
    }

    const originalPath = task.taskFile.path;
    const oldTaskContent = await this.app.vault.read(task.taskFile);
    const taskDocument = parseTaskMarkdown(oldTaskContent);
    await this.checkMoveIdentity(taskId, task.taskFile, originalPath, taskDocument.record.task_id);
    const updatesFile = await this.ensureUpdatesFile(task);
    const oldUpdates = await this.app.vault.read(updatesFile);
    if (task.legacyWorkspace || task.relocatedBundle || usesTaskArtifactLayout(task.taskFile)) {
      return this.relocateManagedTaskWorkspace({
        task,
        destination,
        currentLocation,
        actor,
        taskDocument,
        oldTaskContent,
        updatesFile,
        oldUpdates
      });
    }

    const paths = await this.availableRelocationPaths(destination, taskDocument.record, !!namedStem(task.taskFile.name, "Task"));
    const targetFilesRoot = paths.filesPath;
    const relatedMoves: Array<{ file: TFile; from: string; to: string }> = [];
    const relatedPaths = new Map<string, string>();
    for (const related of task.relatedFiles) {
      const from = normalizePath(related.file.path);
      const sharedWithAnotherTask = this.list({ includeArchived: true }).some((candidate) => {
        return candidate.record.task_id !== task.record.task_id
          && candidate.record.related_files.some((path) => normalizePath(path) === from);
      });
      if (sharedWithAnotherTask) continue;
      const to = normalizePath(`${targetFilesRoot}/${related.file.name}`);
      if (this.app.vault.getAbstractFileByPath(to) || await this.app.vault.adapter.stat(to)) {
        throw new Error(`Task file destination already exists: ${to}`);
      }
      relatedMoves.push({ file: related.file, from, to });
      relatedPaths.set(from, to);
    }

    const at = new Date();
    const nextRecord = updateTaskFields(taskDocument.record, {
      location: paths.bundlePath,
      related_files: taskDocument.record.related_files.map((path) => {
        return relatedPaths.get(normalizePath(path)) || path;
      })
    }, at);
    const nextUpdates = appendUpdateMarkdown(oldUpdates, {
      actor,
      type: "fields-changed",
      text: `Task relocated from ${currentLocation} to ${destination}.`,
      createdAt: at.toISOString()
    });
    const moves: Array<{ file: TFile; from: string; to: string }> = [
      ...relatedMoves,
      { file: updatesFile, from: updatesFile.path, to: paths.updatesPath },
      { file: task.taskFile, from: task.taskFile.path, to: paths.taskPath }
    ];
    const completed: Array<{ file: TFile; from: string }> = [];
    const createdFolders: TFolder[] = [];
    try {
      await this.ensureFolder(paths.bundlePath);
      const bundleFolder = this.app.vault.getAbstractFileByPath(paths.bundlePath);
      if (bundleFolder instanceof TFolder) createdFolders.push(bundleFolder);
      await this.ensureFolder(targetFilesRoot);
      const filesFolder = this.app.vault.getAbstractFileByPath(targetFilesRoot);
      if (filesFolder instanceof TFolder) createdFolders.push(filesFolder);
      await this.app.vault.modify(updatesFile, nextUpdates);
      await this.app.vault.modify(task.taskFile, renderTaskMarkdown(nextRecord, taskDocument.body));
      for (const move of moves) {
        await this.app.fileManager.renameFile(move.file, move.to);
        completed.push({ file: move.file, from: move.from });
      }
      return await this.validateMoveResult(taskId, task.taskFile, paths.taskPath);
    } catch (error) {
      const rollbackErrors: string[] = [];
      for (const move of completed.reverse()) {
        try {
          await this.app.fileManager.renameFile(move.file, move.from);
        } catch (rollbackError) {
          rollbackErrors.push(rollbackError instanceof Error ? rollbackError.message : String(rollbackError));
        }
      }
      try {
        await this.app.vault.modify(task.taskFile, oldTaskContent);
      } catch (rollbackError) {
        rollbackErrors.push(rollbackError instanceof Error ? rollbackError.message : String(rollbackError));
      }
      try {
        await this.app.vault.modify(updatesFile, oldUpdates);
      } catch (rollbackError) {
        rollbackErrors.push(rollbackError instanceof Error ? rollbackError.message : String(rollbackError));
      }
      for (const folder of createdFolders.reverse()) {
        try {
          if (this.folderIsEmpty(folder.path)) await this.app.vault.delete(folder, true);
        } catch (rollbackError) {
          rollbackErrors.push(rollbackError instanceof Error ? rollbackError.message : String(rollbackError));
        }
      }
      try { await this.refresh(); } catch (scanError) {
        rollbackErrors.push(`Could not refresh index: ${String(scanError)}`);
      }
      if (rollbackErrors.length) {
        throw new Error(`Task relocation failed and rollback needs attention: ${rollbackErrors.join("; ")}`);
      }
      throw new Error(`Task relocation failed: ${error instanceof Error ? error.message : String(error)}`);
    }

  }

  /** Recheck new/changed record files after the last scan without reading attachments or rewriting derived notes. */
  private async checkMoveIdentity(taskId: string, source: TFile, sourcePath: string, readId: string): Promise<void> {
    const { classify } = relocationObjectivePaths(this.getSettings());
    const scannedFiles = this.moveScanFiles;
    const conflicts: string[] = [];
    for (const file of this.app.vault.getMarkdownFiles()) {
      const path = file.path;
      if (file === source || !classify(path, file.name)) continue;
      const scanned = scannedFiles.get(path);
      if (scanned?.file === file && scanned.mtime === file.stat.mtime && scanned.size === file.stat.size) continue;
      const text = await this.app.vault.read(file);
      try {
        if (parseTaskMarkdown(text).record.task_id === taskId) conflicts.push(path);
      } catch {
        // As in the index, arbitrary or invalid Markdown is not an objective record.
      }
    }
    if (conflicts.length) {
      throw new Error(`Objective ${taskId} has conflicting copies. Reconcile them before editing: ${[sourcePath, ...conflicts].join("; ")}`);
    }
    // Catch conflicts published by a concurrent scan after the initial lookup.
    this.getById(taskId);
    if (readId !== taskId || source.path !== sourcePath || this.app.vault.getAbstractFileByPath(sourcePath) !== source) {
      throw new Error("This objective changed location or identity. Refresh the dashboard before moving it.");
    }
  }

  private async prepareMoveLinks(rewrites: Array<{from:string;to:string}>): Promise<Array<{file:TFile;oldPath:string;resolve:(link:string)=>string|undefined}>> {
    const links = this.app.metadataCache?.resolvedLinks || {};
    const affected = (path: string) => movedPath(path, rewrites) !== path;
    const settings = this.getSettings();
    const roots = [settings.activeRoot, settings.inboxRoot, settings.archiveRoot].map(normalizePath);
    const files = this.app.vault.getMarkdownFiles().filter(file => !this.isBriefingPath(file.path)
      && (affected(file.path) || roots.some(root => root && file.path.startsWith(root + "/"))));
    // Explicit vault paths do not need the resolved-links cache. Look at cached
    // Markdown contents in bounded batches; never read binary attachments.
    const sources: Array<{file:TFile;oldPath:string;resolve:(link:string)=>string|undefined}> = [];
    const batchSize = 16;
    for (let i = 0; i < files.length; i += batchSize) {
      const candidates = await Promise.all(files.slice(i, i + batchSize).map(async file => {
        const oldPath = file.path;
        const known = affected(oldPath) || Object.keys(links[oldPath] || {}).some(affected);
        const text = await this.app.vault.cachedRead(file);
        const explicit = (link: string): string | undefined => {
          if (!affected(link) || link.split("/").some(part => !part || part === "." || part === "..")) return undefined;
          const exact = [link, link + ".md"].filter(path => this.app.vault.getAbstractFileByPath(path) instanceof TFile);
          return exact.length === 1 ? exact[0] : undefined;
        };
        const resolved = new Map<string, string>();
        for (const match of text.matchAll(/\[\[([^\]\n]+)\]\]/g)) {
          let link: string;
          try { link = decodeURIComponent(match[1].split("|")[0].split("#")[0]); }
          catch { continue; }
          const exact = explicit(link);
          const indexed = known && !affected(link) ? this.app.metadataCache?.getFirstLinkpathDest?.(link, oldPath)?.path : undefined;
          const target = exact || indexed;
          if (target) resolved.set(link, target);
        }
        if (!known && ![...resolved.values()].some(affected)) return undefined;
        return {file, oldPath, resolve: (link: string) => resolved.get(link)};
      }));
      for (const candidate of candidates) if (candidate) sources.push(candidate);
    }
    return sources;
  }

  /** A scan or identity conflict is part of the transaction, not a post-move outcome. */
  private async validateMoveResult(taskId: string, expectedFile: TFile, expectedPath: string): Promise<IndexedTask> {
    await this.refresh();
    const indexed = this.getById(taskId);
    if (indexed.taskFile !== expectedFile || indexed.taskFile.path !== expectedPath) {
      throw new Error(`Moved objective did not reopen at ${expectedPath}.`);
    }
    return indexed;
  }

  private async relocateManagedTaskWorkspace(input: {
    task: IndexedTask;
    destination: string;
    currentLocation: string;
    actor: string;
    taskDocument: ReturnType<typeof parseTaskMarkdown>;
    oldTaskContent: string;
    updatesFile: TFile;
    oldUpdates: string;
  }): Promise<IndexedTask> {
    const {
      task,
      destination,
      currentLocation,
      actor,
      taskDocument,
      oldTaskContent,
      updatesFile,
      oldUpdates
    } = input;
    const targetBundle = (await this.availableRelocationPaths(destination, taskDocument.record)).bundlePath;
    const targetFiles = normalizePath(`${targetBundle}/Files`);
    const moves: TaskProjectMove[] = [];
    const pathRewrites: Array<{ from: string; to: string }> = [];
    let movedUpdatesFolderPath = "";

    if (task.legacyWorkspace || task.relocatedBundle) {
      const sourceRoot = normalizePath(task.folderPath);
      const sourceFolder = this.app.vault.getAbstractFileByPath(sourceRoot);
      if (!(sourceFolder instanceof TFolder)) throw new Error(`Task folder not found: ${sourceRoot}`);
      moves.push({ entry: sourceFolder, from: sourceRoot, to: targetBundle });

      if (task.legacyWorkspace) {
        const sourceAttachments = normalizePath(`${sourceRoot}/attachments`);
        const attachments = this.app.vault.getAbstractFileByPath(sourceAttachments);
        const sourceFiles = this.app.vault.getAbstractFileByPath(`${sourceRoot}/Files`);
        if (attachments && !(attachments instanceof TFolder)) {
          throw new Error(`A file blocks the legacy task attachment folder ${sourceAttachments}.`);
        }
        if (attachments instanceof TFolder && sourceFiles) {
          throw new Error("The legacy task contains both attachments and Files folders; merge them before moving the task.");
        }
        if (attachments instanceof TFolder) {
          moves.push({
            entry: attachments,
            from: sourceAttachments,
            to: targetFiles,
            rollbackTo: normalizePath(`${targetBundle}/attachments`)
          });
          pathRewrites.push({ from: sourceAttachments, to: targetFiles });
        }
      }
      pathRewrites.push({ from: sourceRoot, to: targetBundle });
    } else {
      const artifactName = artifactFolderNameForTask(task);
      const sourceTaskRoot = taskArtifactFolderPath(task.folderPath, "Tasks", artifactName);
      const sourceUpdatesRoot = taskArtifactFolderPath(task.folderPath, "Updates", artifactName);
      const sourceFilesRoot = taskArtifactFolderPath(task.folderPath, "Files", artifactName);
      const taskFolder = this.app.vault.getAbstractFileByPath(sourceTaskRoot);
      const updatesFolder = this.app.vault.getAbstractFileByPath(sourceUpdatesRoot);
      const filesFolder = this.app.vault.getAbstractFileByPath(sourceFilesRoot);
      if (!(taskFolder instanceof TFolder)) throw new Error(`Task folder not found: ${sourceTaskRoot}`);
      if (updatesFolder && !(updatesFolder instanceof TFolder)) {
        throw new Error(`A file blocks the task Updates folder path ${sourceUpdatesRoot}.`);
      }
      if (filesFolder && !(filesFolder instanceof TFolder)) {
        throw new Error(`A file blocks the task Files folder path ${sourceFilesRoot}.`);
      }
      if (updatesFolder && this.app.vault.getAbstractFileByPath(`${sourceTaskRoot}/Updates`)) {
        throw new Error("The task folder already contains an Updates item; rename it before moving the task.");
      }
      if (filesFolder && this.app.vault.getAbstractFileByPath(`${sourceTaskRoot}/Files`)) {
        throw new Error("The task folder already contains a Files item; merge or rename it before moving the task.");
      }
      if (this.app.vault.getAbstractFileByPath(`${sourceTaskRoot}/${updatesFile.name}`)) {
        throw new Error(`The task folder already contains ${updatesFile.name}; merge or rename it before moving the task.`);
      }

      moves.push({ entry: taskFolder, from: sourceTaskRoot, to: targetBundle });
      pathRewrites.push({ from: sourceTaskRoot, to: targetBundle });
      if (filesFolder instanceof TFolder) {
        moves.push({ entry: filesFolder, from: sourceFilesRoot, to: targetFiles });
        pathRewrites.unshift({ from: sourceFilesRoot, to: targetFiles });
      }
      if (updatesFolder instanceof TFolder) {
        movedUpdatesFolderPath = normalizePath(`${targetBundle}/Updates`);
        moves.push({ entry: updatesFolder, from: sourceUpdatesRoot, to: movedUpdatesFolderPath });
        moves.push({
          entry: updatesFile,
          from: updatesFile.path,
          to: normalizePath(`${targetBundle}/${updatesFile.name}`),
          rollbackTo: normalizePath(`${movedUpdatesFolderPath}/${updatesFile.name}`)
        });
        pathRewrites.unshift(
          { from: updatesFile.path, to: normalizePath(`${targetBundle}/${updatesFile.name}`) },
          { from: sourceUpdatesRoot, to: movedUpdatesFolderPath }
        );
      }
    }

    const destinations = new Set<string>();
    for (const move of moves) {
      const target = normalizePath(move.to);
      if (destinations.has(target)) throw new Error(`Task destination is ambiguous: ${target}`);
      destinations.add(target);
      if (this.app.vault.getAbstractFileByPath(target) || await this.app.vault.adapter.stat(target)) {
        throw new Error(`Task destination already exists: ${target}`);
      }
    }

    const rewritePath = (path: string) => rewriteVaultPath(path, pathRewrites);
    const at = new Date();
    const nextRecord = updateTaskFields(taskDocument.record, {
      location: targetBundle,
      related_files: taskDocument.record.related_files.map(rewritePath)
    }, at);
    const nextUpdates = appendUpdateMarkdown(oldUpdates, {
      actor,
      type: "fields-changed",
      text: `Task relocated from ${currentLocation} to ${destination}.`,
      createdAt: at.toISOString()
    });
    const referenceSnapshots = await this.projectChangeReferenceSnapshots(task.record.task_id, pathRewrites);
    const linkSources=await this.prepareMoveLinks(pathRewrites);
    const appliedLinks:Array<{file:TFile;before:string;after:string}>=[];
    const completed: TaskProjectMove[] = [];
    const createdFolders: TFolder[] = [];

    const expectedTaskPath = rewritePath(task.taskFile.path);
    let result: IndexedTask;
    const metadataWrites:Array<{file:TFile;before:string;after:string}>=[];
    const checkedWrite=async(file:TFile,expected:string,after:string)=>{
      await this.app.vault.process(file,current=>{
        if(current!==expected)throw new Error(`Concurrent edit in ${file.path}; move cancelled.`);
        metadataWrites.push({file,before:current,after});return after;
      });
    };
    try {
      await checkedWrite(updatesFile, oldUpdates, nextUpdates);
      await checkedWrite(task.taskFile, oldTaskContent, patchConversionMetadata(oldTaskContent, {location:nextRecord.location,related_files:nextRecord.related_files,updated_at:nextRecord.updated_at}));
      for (const snapshot of referenceSnapshots) {
        const relatedFiles = snapshot.document.record.related_files.map(rewritePath);
        await checkedWrite(
          snapshot.task.taskFile, snapshot.content,
          patchConversionMetadata(snapshot.content, {related_files:relatedFiles,updated_at:at.toISOString()})
        );
      }
      for (const move of moves) {
        await this.app.vault.rename(move.entry, move.to);
        completed.push(move);
      }
      for(const source of linkSources){
        await this.app.vault.process(source.file,current=>{
          const next=rewriteMovedLinks(current,source.oldPath,source.file.path,pathRewrites,source.resolve);
          if(next!==current)appliedLinks.push({file:source.file,before:current,after:next});
          return next;
        });
      }
      if (!this.app.vault.getAbstractFileByPath(targetFiles)) {
        await this.ensureFolder(targetFiles);
        const folder = this.app.vault.getAbstractFileByPath(targetFiles);
        if (folder instanceof TFolder) createdFolders.push(folder);
      }
      result = await this.validateMoveResult(task.record.task_id, task.taskFile, expectedTaskPath);
    } catch (error) {
      const rollbackErrors: string[] = [];
      for(const link of appliedLinks.reverse()){
        try{await this.app.vault.process(link.file,current=>{if(current!==link.after)throw new Error(`Concurrent edit in ${link.file.path}; recovery needs review.`);return link.before;});}catch(error){rollbackErrors.push(String(error));}
      }
      for (const folder of createdFolders.reverse()) {
        try {
          if (this.folderIsEmpty(folder.path)) await this.app.vault.delete(folder, true);
        } catch (rollbackError) {
          rollbackErrors.push(rollbackError instanceof Error ? rollbackError.message : String(rollbackError));
        }
      }
      for (const move of completed.reverse()) {
        try {
          const rollbackTarget = move.rollbackTo || move.from;
          await this.app.vault.rename(move.entry, rollbackTarget);
        } catch (rollbackError) {
          rollbackErrors.push(rollbackError instanceof Error ? rollbackError.message : String(rollbackError));
        }
      }
      for(const change of metadataWrites.reverse()){
        try{await this.app.vault.process(change.file,current=>{
          if(current!==change.after)throw new Error(`Concurrent edit in ${change.file.path}; recovery needs review.`);
          return change.before;
        });}catch(rollbackError){rollbackErrors.push(String(rollbackError));}
      }
      try { await this.refresh(); } catch (scanError) {
        rollbackErrors.push(`Could not refresh index: ${String(scanError)}`);
      }
      if (rollbackErrors.length) {
        throw new Error(`Task relocation failed and rollback needs attention: ${rollbackErrors.join("; ")}`);
      }
      throw new Error(`Task relocation failed: ${error instanceof Error ? error.message : String(error)}`);
    }

    if (movedUpdatesFolderPath) {
      const movedUpdatesFolder = this.app.vault.getAbstractFileByPath(movedUpdatesFolderPath);
      if (movedUpdatesFolder instanceof TFolder && this.folderIsEmpty(movedUpdatesFolder.path)) {
        try {
          await this.app.vault.delete(movedUpdatesFolder, true);
        } catch (error) {
          console.warn("[FJG Task Manager] Could not remove empty relocated Updates folder", error);
        }
      }
    }
    return result;
  }

  /** Set only the planning day; preserve deadline, status, body, and unknown metadata. */
  async changePlanningDay(taskId: string, day: string, observedPath: string, expected?: string): Promise<IndexedTask> {
    const planned = validatePlanningDay(day);
    const task = this.getById(taskId);
    if (task.archived || task.record.__fjgSourceArchived || task.record.converted_to || task.record.status === "completed" || task.taskFile.path !== observedPath)
      throw new Error("This objective changed or is closed. Refresh before scheduling.");
    const apply = (source: string) => {
      const { record } = parseTaskMarkdown(source);
      if (task.taskFile.path !== observedPath || record.task_id !== taskId || record.converted_to || ["archived", "completed"].includes(record.status))
        throw new Error("This objective changed or is closed. Refresh before scheduling.");
      const prior = record.scheduled_for || "";
      if (expected !== undefined && prior !== expected) throw new Error("The planning day changed. Nothing was overwritten.");
      return prior === planned ? source : patchConversionMetadata(source, { scheduled_for: planned, updated_at: new Date().toISOString() });
    };
    if (typeof this.app.vault.process === "function") await this.app.vault.process(task.taskFile, apply);
    else await this.app.vault.modify(task.taskFile, apply(await this.app.vault.read(task.taskFile)));
    await this.refresh();
    return this.getById(taskId);
  }

  /** Group selected records by objective note, and refresh once for the whole batch. */
  bulkChangePlanningDays(changes: readonly WhenChange[]): Promise<WhenResult> {
    return this.bulkChangeDates("scheduled_for", changes);
  }

  bulkChangeDueDates(changes: readonly WhenChange[]): Promise<WhenResult> {
    return this.bulkChangeDates("due", changes);
  }

  private async bulkChangeDates(field: BulkDateField, changes: readonly WhenChange[]): Promise<WhenResult> {
    const groups = new Map<string, WhenChange[]>();
    for (const change of changes) {
      validatePlanningDay(change.day);
      const group = groups.get(change.taskId) ?? [];
      group.push(change);
      groups.set(change.taskId, group);
    }
    const result: WhenResult = {changed: [], unchanged: [], skipped: []};
    const now = new Date().toISOString();
    for (const [id, group] of groups) {
      try {
        const task = this.getById(id);
        const file = task.taskFile;
        if (task.archived || task.record.__fjgSourceArchived || group.some(change => change.path !== file.path)) {
          throw new Error("The objective moved or is no longer open.");
        }
        await this.app.vault.process(file, source => {
          const current = this.getById(id);
          if (current.taskFile !== file || current.archived || group.some(change => change.path !== file.path)) {
            throw new Error("The objective moved or is no longer open.");
          }
          return patchBulkDate(source, id, group, now, field);
        });
        for (const change of group) {
          if (change.day === change.prior) result.unchanged.push(change);
          else result.changed.push(change);
        }
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        for (const target of group) result.skipped.push({target, reason});
      }
    }
    if (result.changed.length) await this.refresh();
    return result;
  }

  /** Apply one checked status transaction per note; append the normal objective history receipt. */
  async bulkChangeStatuses(changes: readonly StatusChange[]) {
    const groups=new Map<string,StatusChange[]>();
    for(const change of changes){
      if(!isBulkStatus(change.status))throw new Error("Choose a valid status. Bulk Status cannot archive.");
      const group=groups.get(change.taskId) ?? [];
      group.push(change);groups.set(change.taskId,group);
    }
    const result={changed:[] as SavedStatusChange[],unchanged:[] as StatusChange[],skipped:[] as Array<{target:StatusChange;reason:string}>};
    const at=new Date();
    for(const [id,group] of groups){
      try{
        const task=this.getById(id),file=task.taskFile;
        const check=()=>{
          if(this.getById(id).taskFile!==file || task.archived || group.some(target=>target.path!==file.path))
            throw new Error("This objective moved or is read-only.");
        };
        check();
        const source=await this.app.vault.read(file);
        const prepared=patchBulkStatus(source,id,group,at);
        const parent=prepared.saved.find(change=>!change.actionId);
        let journal:{file:TFile;before:string;after:string}|undefined;
        if(parent){
          const updates=await this.ensureUpdatesFile(task);
          const before=await this.app.vault.read(updates);
          const after=appendUpdateMarkdown(before,{
            actor:"Franklin",type:parent.status==="completed"?"completed":parent.prior==="completed"?"reopened":"status-change",
            text:"Changed by Bulk Status. Files remain in place.",previousStatus:parent.prior,newStatus:parent.status,createdAt:at.toISOString(),
          });
          await this.app.vault.process(updates,current=>{
            if(current!==before)throw new Error("The updates note changed. Reselect before trying again.");
            return after;
          });
          journal={file:updates,before,after};
        }
        try{
          if(prepared.saved.length)await this.app.vault.process(file,current=>{
            check();
            if(current!==source)throw new Error("The objective changed while saving its status.");
            return prepared.content;
          });
        }catch(error){
          if(journal){
            const {file,before,after}=journal;
            await this.app.vault.process(file,current=>current===after?before:current);
          }
          throw error;
        }
        result.changed.push(...prepared.saved);
        result.unchanged.push(...group.filter(change=>change.status===change.prior));
      }catch(error){
        const reason=error instanceof Error?error.message:String(error);
        for(const target of group)result.skipped.push({target,reason});
      }
    }
    if(result.changed.length)await this.refresh();
    return result;
  }

  async changeDueDate(
    taskId: string,
    dueDate: string,
    actor = "Franklin"
  ): Promise<IndexedTask> {
    const task = this.getById(taskId);
    const at = new Date();
    const oldTaskContent = await this.app.vault.read(task.taskFile);
    const taskDocument = parseTaskMarkdown(oldTaskContent);
    const nextRecord = updateTaskFields(taskDocument.record, { due: dueDate }, at);
    if (nextRecord.due === taskDocument.record.due) return task;

    const updatesFile = await this.ensureUpdatesFile(task);
    const oldUpdates = await this.app.vault.read(updatesFile);
    const previous = taskDocument.record.due;
    const nextUpdates = appendUpdateMarkdown(oldUpdates, {
      actor,
      type: "fields-changed",
      text: !previous
        ? `Due date set to ${nextRecord.due}.`
        : !nextRecord.due
          ? `Due date cleared (was ${previous}).`
          : `Due date changed from ${previous} to ${nextRecord.due}.`,
      createdAt: at.toISOString()
    });

    try {
      await this.app.vault.modify(updatesFile, nextUpdates);
      await this.app.vault.modify(task.taskFile, renderTaskMarkdown(nextRecord, taskDocument.body));
    } catch (error) {
      await this.app.vault.modify(task.taskFile, oldTaskContent);
      await this.app.vault.modify(updatesFile, oldUpdates);
      throw error;
    }

    await this.refresh();
    return this.getById(taskId);
  }

  async validateAll(): Promise<Array<{ path: string; issues: string[] }>> {
    const results: Array<{ path: string; issues: string[] }> = [];
    for (const task of this.list({ includeArchived: true })) {
      try {
        const document = parseTaskMarkdown(await this.app.vault.cachedRead(task.taskFile));
        const issues = validateTaskRecord(document.record).map((issue) => `${issue.field}: ${issue.message}`);
        if (!task.updatesFile) issues.push("Task update log is missing.");
        if (issues.length) results.push({ path: task.folderPath, issues });
      } catch (error) {
        results.push({ path: task.folderPath, issues: [error instanceof Error ? error.message : String(error)] });
      }
    }
    return results;
  }

  private async touchTask(task: IndexedTask, at: Date): Promise<void> {
    const current = await this.app.vault.read(task.taskFile);
    const document = parseTaskMarkdown(current);
    const next = { ...document.record, updated_at: at.toISOString() };
    await this.app.vault.modify(task.taskFile, renderTaskMarkdown(next, document.body));
  }

  private async addRelatedFileReference(task: IndexedTask, path: string): Promise<void> {
    const current = await this.app.vault.read(task.taskFile);
    const document = parseTaskMarkdown(current);
    const normalizedPath = normalizePath(path);
    if (document.record.related_files.some((entry) => normalizePath(entry) === normalizedPath)) return;
    const next = updateTaskFields(document.record, {
      related_files: [...document.record.related_files, normalizedPath]
    });
    await this.app.vault.modify(task.taskFile, renderTaskMarkdown(next, document.body));
  }

  private updateDirectory(file: TFile, workspace: string, bundled: boolean): string {
    if (bundled) return workspace;
    if (usesTaskArtifactLayout(file)) return taskArtifactFolderPath(workspace, "Updates", artifactFolderFromTaskPath(file.path));
    return taskUpdatesFolderPath(workspace);
  }

  private findUpdates(file: TFile, workspace: string, bundled: boolean): TFile | undefined {
    const folder = this.updateDirectory(file, workspace, bundled);
    const flat = !bundled && !usesTaskArtifactLayout(file);
    for (const name of updateNamesForTask(file.name, flat)) {
      const entry = this.app.vault.getAbstractFileByPath(`${folder}/${name}`);
      if (entry instanceof TFile) return entry;
    }
  }

  private async ensureUpdatesFile(task: IndexedTask): Promise<TFile> {
    if (task.updatesFile) return task.updatesFile;
    const bundled = task.legacyWorkspace || task.relocatedBundle;
    const folder = this.updateDirectory(task.taskFile, task.folderPath, bundled);
    await this.ensureFolder(folder);
    const name = updateNamesForTask(task.taskFile.name, !bundled && !usesTaskArtifactLayout(task.taskFile))[0];
    return this.app.vault.create(`${folder}/${name}`, renderUpdatesMarkdown());
  }

  private taskRenameMoves(task: IndexedTask, nextTitle: string): TaskRenameMove[] {
    if (task.legacyWorkspace || task.relocatedBundle) {
      const source = this.app.vault.getAbstractFileByPath(task.folderPath);
      if (!(source instanceof TFolder)) throw new Error(`Task folder not found: ${task.folderPath}`);
      return [{
        entry: source,
        from: normalizePath(task.folderPath),
        to: normalizePath(`${parentFolderPath(task.folderPath)}/${nextTitle}`)
      }];
    }
    if (!usesTaskArtifactLayout(task.taskFile)) {
      throw new Error("Migrate this older task to task folders before renaming it.");
    }

    const currentName = artifactFolderNameForTask(task);
    const moves: TaskRenameMove[] = [];
    for (const collection of ["Files", "Updates", "Tasks"]) {
      const from = taskArtifactFolderPath(task.folderPath, collection, currentName);
      const entry = this.app.vault.getAbstractFileByPath(from);
      if (!entry) {
        if (collection === "Tasks") throw new Error(`Task folder not found: ${from}`);
        continue;
      }
      if (!(entry instanceof TFolder)) throw new Error(`A file blocks the task folder path ${from}.`);
      moves.push({
        entry,
        from,
        to: taskArtifactFolderPath(task.folderPath, collection, nextTitle)
      });
    }
    return moves;
  }

  private async workspaceForRecord(record: TaskRecord): Promise<string> {
    // New records use Inbox storage even when legacy callers request a closed status.
    return normalizePath(this.getSettings().inboxRoot);
  }

  private async archiveWorkspace(): Promise<string> {
    return normalizePath(this.getSettings().archiveRoot);
  }

  private async recordForReopen(record: TaskRecord): Promise<TaskRecord> {
    return record;
  }

  private async projectChangeReferenceSnapshots(
    taskId: string,
    rewrites: Array<{ from: string; to: string }>
  ): Promise<Array<{ task: IndexedTask; content: string; document: ReturnType<typeof parseTaskMarkdown> }>> {
    if (!rewrites.length) return [];
    const candidates = this.list({ includeArchived: true }).filter((task) => {
      return task.record.task_id !== taskId
        && task.record.related_files.some((path) => rewriteVaultPath(path, rewrites) !== normalizePath(path));
    });
    return Promise.all(candidates.map(async (task) => {
      const content = await this.app.vault.read(task.taskFile);
      return { task, content, document: parseTaskMarkdown(content) };
    }));
  }

  private folderIsEmpty(path: string): boolean {
    const prefix = `${normalizePath(path)}/`;
    return !this.app.vault.getAllLoadedFiles().some((entry) => normalizePath(entry.path).startsWith(prefix));
  }

  private deletion?: ObjectiveDeleteTransaction;

  async previewDelete(taskId: string): Promise<DeletePreview> {
    const indexed = this.getById(taskId);
    const task = {...indexed, record:parseTaskMarkdown(await this.app.vault.read(indexed.taskFile)).record};
    if(task.record.task_id!==taskId)throw Error("Objective identity changed; refresh before deleting.");
    const others = await Promise.all(this.list({includeArchived:true}).map(async other => ({...other, record:parseTaskMarkdown(await this.app.vault.read(other.taskFile)).record})));
    return previewObjectiveDelete(this.app, task, this.taskOwnedFolderRoots(task), others, [this.briefingPath()]);
  }

  async deleteObjective(preview: DeletePreview, confirmation: DeleteConfirmation): Promise<string> {
    this.deletion ||= new ObjectiveDeleteTransaction(this.app, id => this.previewDelete(id));
    const recovery = await this.deletion.execute(preview, confirmation);
    try {await this.refresh();}
    catch {return `${recovery}; deletion completed, but derived index refresh failed. Rebuild the Objective Index.`;}
    return recovery;
  }

  private taskOwnedFolderRoots(task: IndexedTask): string[] {
    if (task.legacyWorkspace || task.relocatedBundle) return [normalizePath(task.folderPath)];
    if (!usesTaskArtifactLayout(task.taskFile)) return [];
    const name = artifactFolderNameForTask(task);
    return (["Tasks", "Updates", "Files"] as const)
      .map((collection) => taskArtifactFolderPath(task.folderPath, collection, name));
  }

  private async removeEmptyArchivedSourceFolders(root: string): Promise<void> {
    // Work only inside the objective's captured source roots, never shared parents.
    // Read the adapter so files absent from Obsidian's index also prevent removal.
    try {
      if ((await this.app.vault.adapter.stat(root))?.type !== "folder") return;
      const children = await this.app.vault.adapter.list(root);
      for (const folder of children.folders) {
        if (normalizePath(folder).startsWith(`${normalizePath(root)}/`)) {
          await this.removeEmptyArchivedSourceFolders(folder);
        }
      }
      const remaining = await this.app.vault.adapter.list(root);
      if (remaining.files.length || remaining.folders.length) return;
      // Nonrecursive removal also refuses hidden or newly created files at deletion time.
      await this.app.vault.adapter.rmdir(root, false);
    } catch (error) {
      // Cleanup is best effort after a successful archive, never part of move rollback.
      console.warn("[FJG Task Manager] Could not remove empty archived source folder", root, error);
    }
  }

  private async moveTaskFiles(
    task: IndexedTask,
    targetWorkspace: string,
    record: TaskRecord,
    options: {
      includeRelatedFiles?: boolean;
      relatedMoves?: Array<{ file: TFile; from: string; to: string }>;
    } = {}
  ): Promise<void> {
    const normalizedTarget = normalizePath(targetWorkspace);
    await this.ensureWorkspaceFolders(normalizedTarget);
    if (!task.legacyWorkspace && !task.relocatedBundle && normalizePath(task.folderPath) === normalizedTarget) return;
    const updatesFile = await this.ensureUpdatesFile(task);
    const paths = await this.availableTaskPaths(
      normalizedTarget,
      record,
      task.relocatedBundle ? "" : task.taskFile.path
    );
    const moves: Array<{ file: TFile; from: string; to: string }> = [
      { file: updatesFile, from: updatesFile.path, to: paths.updatesPath },
      { file: task.taskFile, from: task.taskFile.path, to: paths.taskPath }
    ];
    if (options.relatedMoves) {
      moves.unshift(...options.relatedMoves);
    } else if (options.includeRelatedFiles === true) {
      const filesPath = usesTaskArtifactLayout(task.taskFile) || task.relocatedBundle
        ? taskArtifactFilesPath(normalizedTarget, artifactFolderFromTaskPath(paths.taskPath))
        : this.relatedFilesPathForWorkspace(normalizedTarget, record, false, task.legacyWorkspace);
      await this.ensureFolder(filesPath);
      for (const related of task.relatedFiles) {
        const ownedRoot = `${this.relatedFilesPath(task)}/`;
        // Explicit references to another workspace are shared, not owned attachments.
        if (!related.file.path.startsWith(ownedRoot)) continue;
        const prefix = usesTaskArtifactLayout(task.taskFile) || task.relocatedBundle
          ? ""
          : `${sanitizeTitleForPath(record.title)} - `;
        const name = related.file.path.startsWith(`${ownedRoot}Subtasks/`)
          ? related.file.path.slice(ownedRoot.length)
          : related.file.name.startsWith(prefix)
          ? related.file.name
          : `${prefix}${related.file.name}`;
        await this.ensureFolder(`${filesPath}/${name}`.slice(0, `${filesPath}/${name}`.lastIndexOf("/")));
        moves.unshift({
          file: related.file,
          from: related.file.path,
          to: await this.availableFilePath(filesPath, name)
        });
      }
    }
    const completed: Array<{ file: TFile; from: string }> = [];
    try {
      for (const move of moves) {
        await this.app.fileManager.renameFile(move.file, move.to);
        completed.push({ file: move.file, from: move.from });
      }
      const document = parseTaskMarkdown(await this.app.vault.read(task.taskFile));
      await this.app.vault.modify(task.taskFile, renderTaskMarkdown(updateTaskFields(document.record, {
        related_files: document.record.related_files.map((path) => moves.find((move) => move.from === path)?.to || path)
      }), document.body));
    } catch (error) {
      for (const move of completed.reverse()) {
        try {
          await this.app.fileManager.renameFile(move.file, move.from);
        } catch (rollbackError) {
          console.error("[FJG Task Manager] Task move rollback failed", move.file.path, rollbackError);
        }
      }
      throw error;
    }
  }

  private async moveProjectWorkspace(currentPath: string, targetRoot: string, name: string): Promise<void> {
    await this.ensureFolder(targetRoot);
    const folder = this.app.vault.getAbstractFileByPath(currentPath);
    if (!(folder instanceof TFolder)) throw new Error(`Project folder not found: ${currentPath}`);
    const destination = await this.availableProjectPath(targetRoot, name);
    await this.app.vault.rename(folder, destination);
  }

  async normalizeVisibleFolderNames(): Promise<void> {
    let changed = false;
    for (const task of this.list({ includeArchived: true })) {
      if (!task.legacyWorkspace) continue;
      const root = task.archived ? this.getSettings().archiveRoot : this.getSettings().activeRoot;
      const destination = await this.availableWorkspacePath(root, task.record, task.folderPath);
      if (destination === task.folderPath) continue;
      const folder = this.app.vault.getAbstractFileByPath(task.folderPath);
      if (!(folder instanceof TFolder)) continue;
      await this.app.vault.rename(folder, destination);
      changed = true;
    }
    if (changed) await this.refresh();
  }

  private async normalizeProjectPropertySuggestions(): Promise<void> {
    let changed = false;
    for (const project of this.listProjects({ includeArchived: true })) {
      const current = await this.app.vault.read(project.projectFile);
      const document = parseProjectDocument(current);
      const next = renderProjectDocument({ ...document.record, location: project.folderPath }, document.body);
      if (next === current) continue;
      await this.app.vault.modify(project.projectFile, next);
      changed = true;
    }
    if (changed) await this.refresh();
  }

  private async availableWorkspacePath(
    root: string,
    record: TaskRecord,
    currentPath = ""
  ): Promise<string> {
    for (let copyNumber = 1; copyNumber <= 999; copyNumber += 1) {
      const candidate = taskFolderPath(root, record.task_id, record.title, copyNumber);
      if (candidate === currentPath) return candidate;
      const cached = this.app.vault.getAbstractFileByPath(candidate);
      const diskEntry = cached ? null : await this.app.vault.adapter.stat(candidate);
      if (!cached && !diskEntry) return candidate;
    }
    throw new Error(`Could not create a unique workspace folder for ${record.title}.`);
  }

  private async availableTaskPaths(
    workspace: string,
    record: TaskRecord,
    currentTaskPath = ""
  ): Promise<{ taskPath: string; updatesPath: string }> {
    const useArtifactLayout = !currentTaskPath || usesTaskArtifactPath(currentTaskPath);
    if (useArtifactLayout) {
      const folderName = await this.availableArtifactFolderName(workspace, record.title, currentTaskPath);
      const named = namedStem(currentTaskPath.split("/").at(-1) || "", "Task");
      const useReadableNames = (!currentTaskPath && this.useReadableNamesForNewObjectives) || !!named;
      const stem = named || folderName;
      const taskPath = useReadableNames ? `${taskArtifactFolderPath(workspace, "Tasks", folderName)}/${objectiveFileName(stem, "Task")}` : taskArtifactNotePath(workspace, folderName);
      const updatesPath = useReadableNames ? `${taskArtifactFolderPath(workspace, "Updates", folderName)}/${objectiveFileName(stem, "Updates")}` : taskArtifactUpdatesPath(workspace, folderName);
      await this.ensureFolder(taskArtifactFolderPath(workspace, "Tasks", folderName));
      await this.ensureFolder(taskArtifactFolderPath(workspace, "Updates", folderName));
      return { taskPath, updatesPath };
    }
    const tasksFolder = taskNotesFolderPath(workspace);
    const updatesFolder = taskUpdatesFolderPath(workspace);
    await this.ensureFolder(tasksFolder);
    await this.ensureFolder(updatesFolder);
    for (let copyNumber = 1; copyNumber <= 999; copyNumber += 1) {
      const useReadableNames = !!namedStem(currentTaskPath.split("/").at(-1) || "", "Task");
      const stem = taskArtifactFolderName(record.title, copyNumber);
      const taskPath = useReadableNames ? `${tasksFolder}/${objectiveFileName(stem, "Task")}` : normalizePath(taskNoteFilePath(workspace, record.title, copyNumber));
      const updatesPath = useReadableNames ? `${updatesFolder}/${objectiveFileName(stem, "Updates")}` : normalizePath(taskUpdateFilePath(workspace, record.title, copyNumber));
      if (taskPath === currentTaskPath) return { taskPath, updatesPath };
      const taskEntry = this.app.vault.getAbstractFileByPath(taskPath) || await this.app.vault.adapter.stat(taskPath);
      const updatesEntry = this.app.vault.getAbstractFileByPath(updatesPath) || await this.app.vault.adapter.stat(updatesPath);
      if (!taskEntry && !updatesEntry) return { taskPath, updatesPath };
    }
    throw new Error(`Could not create unique task files for ${record.title}.`);
  }

  private async availableRelocationPaths(
    workspace: string,
    record: TaskRecord,
    useReadableNames = this.useReadableNamesForNewObjectives
  ): Promise<{ bundlePath: string; taskPath: string; updatesPath: string; filesPath: string }> {
    await this.ensureFolder(workspace);
    const collectionPath = normalizePath(`${workspace}/${taskRelocationCollectionName(workspace)}`);
    await this.ensureFolder(collectionPath);
    for (let copyNumber = 1; copyNumber <= 999; copyNumber += 1) {
      const folderName = taskArtifactFolderName(record.title, copyNumber);
      const bundlePath = normalizePath(`${collectionPath}/${folderName}`);
      if (this.app.vault.getAbstractFileByPath(bundlePath) || await this.app.vault.adapter.stat(bundlePath)) continue;
      const filesPath = normalizePath(`${bundlePath}/Files`);
      return {
        bundlePath,
        taskPath: useReadableNames ? `${bundlePath}/${objectiveFileName(record.title, "Task")}` : taskFilePath(bundlePath),
        updatesPath: useReadableNames ? `${bundlePath}/${objectiveFileName(record.title, "Updates")}` : updatesFilePath(bundlePath),
        filesPath
      };
    }
    throw new Error(`Could not create a unique task folder for ${record.title}.`);
  }

  private relocationCollectionPath(task: IndexedTask): string {
    const bundleParent = parentFolderPath(task.folderPath);
    const destination = parentFolderPath(bundleParent);
    return isTaskRelocationDestination(destination)
      && bundleParent === normalizePath(`${destination}/${taskRelocationCollectionName(destination)}`)
      ? bundleParent
      : task.folderPath;
  }

  private async availableArtifactFolderName(workspace: string, title: string, currentTaskPath = ""): Promise<string> {
    for (let copyNumber = 1; copyNumber <= 999; copyNumber += 1) {
      const folderName = taskArtifactFolderName(title, copyNumber);
      const candidate = taskArtifactFolderPath(workspace, "Tasks", folderName);
      if (currentTaskPath.startsWith(`${candidate}/`) && !currentTaskPath.slice(candidate.length + 1).includes("/")) return folderName;
      const entry = this.app.vault.getAbstractFileByPath(candidate) || await this.app.vault.adapter.stat(candidate);
      if (!entry) return folderName;
    }
    throw new Error(`Could not create a unique task artifact folder for ${title}.`);
  }

  private async availableFilePath(folderPath: string, fileName: string): Promise<string> {
    const dot = fileName.lastIndexOf(".");
    const stem = dot > 0 ? fileName.slice(0, dot) : fileName;
    const extension = dot > 0 ? fileName.slice(dot) : "";
    for (let copyNumber = 1; copyNumber <= 999; copyNumber += 1) {
      const suffix = copyNumber === 1 ? "" : ` (${copyNumber})`;
      const candidate = normalizePath(`${folderPath}/${stem}${suffix}${extension}`);
      const cached = this.app.vault.getAbstractFileByPath(candidate);
      const diskEntry = cached ? null : await this.app.vault.adapter.stat(candidate);
      if (!cached && !diskEntry) return candidate;
    }
    throw new Error(`Could not create a unique file named ${fileName}.`);
  }

  private async availableProjectPath(root: string, name: string): Promise<string> {
    const base = sanitizeTitleForPath(name);
    for (let copyNumber = 1; copyNumber <= 999; copyNumber += 1) {
      const suffix = copyNumber === 1 ? "" : ` (${copyNumber})`;
      const candidate = normalizePath(`${root}/${base.slice(0, Math.max(1, 120 - suffix.length)).trim()}${suffix}`);
      const cached = this.app.vault.getAbstractFileByPath(candidate);
      const diskEntry = cached ? null : await this.app.vault.adapter.stat(candidate);
      if (!cached && !diskEntry) return candidate;
    }
    throw new Error(`Could not create a unique project folder for ${name}.`);
  }

  private async ensureFolder(path: string): Promise<void> {
    const normalized = normalizePath(path);
    const parts = normalized.split("/");
    let current = "";
    for (const part of parts) {
      current = current ? `${current}/${part}` : part;
      const existing = this.app.vault.getAbstractFileByPath(current);
      if (!existing) {
        const diskEntry = await this.app.vault.adapter.stat(current);
        if (diskEntry?.type === "folder") continue;
        if (diskEntry) throw new Error(`A file blocks the folder path ${current}.`);
        try {
          await this.app.vault.createFolder(current);
        } catch (error) {
          const afterCreate = await this.app.vault.adapter.stat(current);
          if (afterCreate?.type !== "folder") throw error;
        }
      } else if (!(existing instanceof TFolder)) {
        throw new Error(`A file blocks the folder path ${current}.`);
      }
    }
  }

  private async ensureWorkspaceFolders(path: string): Promise<void> {
    await this.ensureFolder(path);
    await this.ensureFolder(taskNotesFolderPath(path));
    await this.ensureFolder(taskUpdatesFolderPath(path));
    await this.ensureFolder(taskFilesFolderPath(path));
  }

  previewDoFirstFileNames() { return this.previewObjectiveFileNames("do-first"); }

  async previewObjectiveFileNames(scope: "all" | "do-first"): Promise<{
    groups: Array<{ id: string; moves: Array<{ from: string; to: string }> }>;
    skipped: Array<{ id: string; reason: string }>;
  }> {
    await this.refresh();
    const tasks = this.list({ includeArchived: true });
    const groups: Array<{ id: string; moves: Array<{ from: string; to: string }> }> = [];
    const skipped: Array<{ id: string; reason: string }> = [];
    const claimed = new Set<string>();
    const references = new Set(tasks.flatMap(task => task.record.related_files.map(p => normalizePath(p).toLowerCase())));
    const plan = async (id: string, files: Array<[TFile | null, string]>) => {
      const moves = files.flatMap(([file, name]) => file && file.name !== name
        ? [{ from: file.path, to: normalizePath(`${parentFolderPath(file.path)}/${name}`) }] : []);
      for (const { from, to } of moves) {
        const key = to.toLowerCase();
        if (references.has(from.toLowerCase())) {
          skipped.push({ id, reason: "A stored attachment reference points to this note." }); return;
        }
        if (claimed.has(key) || this.app.vault.getAbstractFileByPath(to) || await this.app.vault.adapter.stat(to)) {
          skipped.push({ id, reason: "Destination already exists or is ambiguous." }); return;
        }
      }
      for (const { to } of moves) claimed.add(to.toLowerCase());
      if (moves.length) groups.push({ id, moves });
    };
    for (const task of tasks) {
      if (scope === "do-first" && (task.archived || task.record.status !== "do-first")) continue;
      const id = task.record.task_id;
      if (this.duplicatePaths.has(id)) { skipped.push({ id, reason: "Conflicting objective copies." }); continue; }
      const existingStem = namedStem(task.taskFile.name, "Task");
      const title = existingStem || task.record.title;
      // Update first, then task. The pair is revalidated after applying both renames.
      await plan(id, [[task.updatesFile, objectiveFileName(title, "Updates")], [task.taskFile, objectiveFileName(title, "Task")]]);
    }
    return { groups, skipped };
  }

  private rewritingObjectiveFileNames = false;

  renameDoFirstFiles() { return this.renameObjectiveFiles("do-first"); }

  async renameObjectiveFiles(scope: "all" | "do-first") {
    const vault = this.app.vault as typeof this.app.vault & { getConfig?(key: string): unknown };
    if (vault.getConfig?.("alwaysUpdateLinks") === false) throw new Error("Turn on Obsidian’s Automatically update internal links before renaming.");
    if (this.rewritingObjectiveFileNames) throw new Error("An objective filename rename is already running.");
    this.rewritingObjectiveFileNames = true;
    try {
      const preview = await this.previewObjectiveFileNames(scope);
      const renamed: Array<{ from: string; to: string }> = [];
      const skipped = [...preview.skipped];
      for (const group of preview.groups) {
        const done: typeof renamed = [];
        try {
          const task = this.getById(group.id);
          const current = parseTaskMarkdown(await this.app.vault.read(task.taskFile)).record;
          if (current.task_id !== group.id || (scope === "do-first" && (task.archived || current.status !== "do-first"))) throw new Error("Objective status or identity changed.");
          const sources = [task.taskFile.path, task.updatesFile?.path];
          for (const move of group.moves) {
            const file = this.app.vault.getAbstractFileByPath(move.from);
            if (!sources.includes(move.from) || !(file instanceof TFile) || this.app.vault.getAbstractFileByPath(move.to) || await this.app.vault.adapter.stat(move.to)) {
              throw new Error("Source or destination changed after preview.");
            }
            await this.app.fileManager.renameFile(file, move.to);
            done.push(move);
          }
          await this.refresh();
          const updated = this.getById(group.id);
          const owned = [updated.taskFile.path, updated.updatesFile?.path];
          if (!done.every(move => owned.includes(move.to))) throw new Error("The renamed files did not re-index as the same objective.");
          renamed.push(...done);
        } catch (error) {
          for (const move of done.reverse()) {
            const file = this.app.vault.getAbstractFileByPath(move.to);
            if (!(file instanceof TFile) || this.app.vault.getAbstractFileByPath(move.from)) {
              throw new Error("Could not safely roll back a renamed file; stop and inspect the vault.");
            }
            await this.app.fileManager.renameFile(file, move.from);
          }
          skipped.push({ id: group.id, reason: error instanceof Error ? error.message : String(error) });
          await this.refresh();
        }
      }
      return { renamed, skipped };
    } finally { this.rewritingObjectiveFileNames = false; }
  }

  /** Read-only preview. Existing task files are never migrated automatically. */
  previewTaskArtifactMigration(): TaskArtifactMigrationPreview[] {
    return this.list({ includeArchived: true }).map((task) => {
      if (task.relocatedBundle) {
        return { taskId: task.record.task_id, title: task.record.title, from: task.taskFile.path, to: "", eligible: false, reason: "relocated task bundle" };
      }
      if (task.legacyWorkspace) {
        return { taskId: task.record.task_id, title: task.record.title, from: task.taskFile.path, to: "", eligible: false, reason: "legacy workspace layout" };
      }
      if (usesTaskArtifactLayout(task.taskFile)) {
        return { taskId: task.record.task_id, title: task.record.title, from: task.taskFile.path, to: task.taskFile.path, eligible: false, reason: "already uses task-specific folders" };
      }
      return { taskId: task.record.task_id, title: task.record.title, from: task.taskFile.path, to: taskArtifactNotePath(task.folderPath, taskArtifactFolderName(task.record.title)), eligible: true };
    });
  }

  /**
   * Moves one canonical task at a time into the task-ID layout. Only explicit,
   * uniquely referenced attachments travel with it. Each task is rolled back
   * if any record or file move fails; existing folders are intentionally kept.
   */
  async migrateTaskArtifacts(): Promise<TaskArtifactMigrationResult> {
    const result: TaskArtifactMigrationResult = { migrated: 0, attachmentMoves: 0, skippedShared: [], errors: [] };
    for (const task of this.list({ includeArchived: true })) {
      if (task.legacyWorkspace || task.relocatedBundle || usesTaskArtifactLayout(task.taskFile)) continue;
      try {
        const movedAttachments = await this.migrateTaskArtifactLayout(task, result.skippedShared);
        result.migrated += 1;
        result.attachmentMoves += movedAttachments;
        await this.refresh();
      } catch (error) {
        result.errors.push({ taskId: task.record.task_id, message: error instanceof Error ? error.message : String(error) });
        await this.refresh();
      }
    }
    return result;
  }

  previewTaskArtifactFolderRename(): TaskArtifactFolderRenamePreview[] {
    const reserved = new Set<string>();
    return this.list({ includeArchived: true }).map((task) => {
      if (!usesTaskArtifactLayout(task.taskFile)) {
        return { taskId: task.record.task_id, title: task.record.title, from: task.taskFile.path, to: "", eligible: false, reason: "not in task artifact layout" };
      }
      const current = artifactFolderNameForTask(task);
      let copy = 1;
      let next = taskArtifactFolderName(task.record.title, copy);
      while (reserved.has(`${task.folderPath}/${next}`) || (next !== current && this.app.vault.getAbstractFileByPath(taskArtifactFolderPath(task.folderPath, "Tasks", next)))) {
        next = taskArtifactFolderName(task.record.title, ++copy);
      }
      reserved.add(`${task.folderPath}/${next}`);
      return {
        taskId: task.record.task_id,
        title: task.record.title,
        from: task.taskFile.path,
        to: taskArtifactNotePath(task.folderPath, next),
        eligible: current !== next,
        reason: current === next ? "already uses readable task folder" : undefined
      };
    });
  }

  async renameTaskArtifactFolders(): Promise<{ renamed: number; skipped: number; errors: Array<{ taskId: string; message: string }> }> {
    const result = { renamed: 0, skipped: 0, errors: [] as Array<{ taskId: string; message: string }> };
    const preview = this.previewTaskArtifactFolderRename();
    for (const item of preview) {
      if (!item.eligible) { result.skipped += 1; continue; }
      const task = this.index.get(item.taskId);
      if (!task) continue;
      try {
        await this.renameTaskArtifactFolder(task, artifactFolderFromTaskPath(item.to));
        result.renamed += 1;
        await this.refresh();
      } catch (error) {
        result.errors.push({ taskId: item.taskId, message: error instanceof Error ? error.message : String(error) });
        await this.refresh();
      }
    }
    return result;
  }

  private async renameTaskArtifactFolder(task: IndexedTask, targetName: string): Promise<void> {
    const currentName = artifactFolderNameForTask(task);
    const moves = ["Tasks", "Updates", "Files"].map((collection) => ({
      from: taskArtifactFolderPath(task.folderPath, collection, currentName),
      to: taskArtifactFolderPath(task.folderPath, collection, targetName)
    }));
    const completed: Array<{ from: string; to: string }> = [];
    const oldContent = await this.app.vault.read(task.taskFile);
    try {
      for (const move of moves) {
        const folder = this.app.vault.getAbstractFileByPath(move.from);
        if (!(folder instanceof TFolder)) continue;
        if (this.app.vault.getAbstractFileByPath(move.to) || await this.app.vault.adapter.stat(move.to)) {
          throw new Error(`Task artifact destination already exists: ${move.to}`);
        }
        await this.app.vault.rename(folder, move.to);
        completed.push(move);
      }
      const currentTask = this.app.vault.getAbstractFileByPath(`${taskArtifactFolderPath(task.folderPath, "Tasks", targetName)}/${task.taskFile.name}`);
      if (!(currentTask instanceof TFile)) throw new Error("Renamed task record was not found.");
      const document = parseTaskMarkdown(oldContent);
      const relatedFiles = document.record.related_files.map((path) => path.replace(`/Files/${currentName}/`, `/Files/${targetName}/`));
      await this.app.vault.modify(currentTask, renderTaskMarkdown(updateTaskFields(document.record, { related_files: relatedFiles }), document.body));
    } catch (error) {
      for (const move of completed.reverse()) {
        const folder = this.app.vault.getAbstractFileByPath(move.to);
        if (folder instanceof TFolder) await this.app.vault.rename(folder, move.from);
      }
      const restored = this.app.vault.getAbstractFileByPath(task.taskFile.path);
      if (restored instanceof TFile) await this.app.vault.modify(restored, oldContent);
      throw error;
    }
  }

  private async migrateTaskArtifactLayout(task: IndexedTask, skippedShared: string[]): Promise<number> {
    const paths = await this.availableTaskPaths(task.folderPath, task.record);
    const oldTaskContent = await this.app.vault.read(task.taskFile);
    const updatesFile = task.updatesFile;
    const relatedMoves: Array<{ file: TFile; from: string; to: string }> = [];
    const relatedPaths = new Map<string, string>();
    const filesPath = taskArtifactFilesPath(task.folderPath, taskArtifactFolderName(task.record.title));
    await this.ensureFolder(filesPath);
    for (const related of task.relatedFiles) {
      const from = normalizePath(related.file.path);
      const referenceCount = this.list({ includeArchived: true })
        .filter((candidate) => candidate.record.related_files.some((path) => normalizePath(path) === from)).length;
      if (referenceCount > 1) {
        skippedShared.push(from);
        continue;
      }
      const to = await this.availableFilePath(filesPath, related.file.name);
      relatedMoves.push({ file: related.file, from, to });
      relatedPaths.set(from, to);
    }
    const document = parseTaskMarkdown(oldTaskContent);
    const nextRecord = updateTaskFields(document.record, {
      related_files: document.record.related_files.map((path) => relatedPaths.get(normalizePath(path)) || path)
    });
    const moves: Array<{ file: TFile; from: string; to: string }> = [
      ...relatedMoves,
      ...(updatesFile ? [{ file: updatesFile, from: updatesFile.path, to: paths.updatesPath }] : []),
      { file: task.taskFile, from: task.taskFile.path, to: paths.taskPath }
    ];
    const completed: Array<{ file: TFile; from: string }> = [];
    try {
      for (const move of moves) {
        await this.app.fileManager.renameFile(move.file, move.to);
        completed.push({ file: move.file, from: move.from });
      }
      await this.app.vault.modify(task.taskFile, renderTaskMarkdown(nextRecord, document.body));
      return relatedMoves.length;
    } catch (error) {
      for (const move of completed.reverse()) {
        try {
          await this.app.fileManager.renameFile(move.file, move.from);
        } catch (rollbackError) {
          console.error("[FJG Task Manager] Artifact migration rollback failed", move.file.path, rollbackError);
        }
      }
      const restored = this.app.vault.getAbstractFileByPath(task.taskFile.path);
      if (restored instanceof TFile) await this.app.vault.modify(restored, oldTaskContent);
      throw error;
    }
  }

  private relatedFilesPath(task: IndexedTask): string {
    if (task.relocatedBundle) return normalizePath(`${task.folderPath}/Files`);
    if (usesTaskArtifactLayout(task.taskFile)) {
      return taskArtifactFilesPath(task.folderPath, artifactFolderNameForTask(task));
    }
    return this.relatedFilesPathForWorkspace(task.folderPath, task.record, false, task.legacyWorkspace);
  }

  private relatedFilesPathForWorkspace(workspace: string, record: TaskRecord, artifactLayout: boolean, legacyWorkspace: boolean): string {
    if (legacyWorkspace) return normalizePath(`${workspace}/attachments`);
    return artifactLayout ? taskArtifactFilesPath(workspace, taskArtifactFolderName(record.title)) : taskFilesFolderPath(workspace);
  }

  private async rollbackTaskWorkspaces(taskIds: Set<string>): Promise<void> {
    const settings = this.getSettings();
    const roots = [
      `${normalizePath(settings.activeRoot)}/`,
      `${normalizePath(settings.archiveRoot)}/`
    ];
    const files: TFile[] = [];
    const cleanupRoots = new Set<string>();
    for (const file of this.app.vault.getMarkdownFiles()) {
      const inLegacyRoot = isObjectiveFileName(file.name, "Task") && roots.some((root) => file.path.startsWith(root));
      const inManagedTasks = file.path.includes("/Tasks/");
      const relocatedBundle = isTaskRelocationBundlePath(file.path);
      if (!inLegacyRoot && !inManagedTasks && !relocatedBundle) continue;
      try {
        const document = parseTaskMarkdown(await this.app.vault.read(file));
        if (taskIds.has(document.record.task_id)) {
          files.push(file);
          const workspace = inLegacyRoot || relocatedBundle ? file.parent?.path || "" : workspaceRootFromTaskPath(file.path);
          const update = this.findUpdates(file, workspace, inLegacyRoot || relocatedBundle);
          if (update instanceof TFile) files.push(update);
          if (relocatedBundle) cleanupRoots.add(workspace);
        }
      } catch {
        // An unrelated invalid task file must not prevent rollback of this batch.
      }
    }
    for (const file of [...new Set(files)].reverse()) {
      await this.app.vault.delete(file, true);
    }
    for (const root of cleanupRoots) await this.removeEmptyArchivedSourceFolders(root);
  }
}

function buildTaskBody(record: TaskRecord, details: string, outcome: string): string {
  const source = record.source_type === "email"
    ? (record.source_title ? `Email subject: ${record.source_title}` : "Email source: subject unavailable")
    : record.source_url
      ? `[${record.source_title || record.source_url}](${record.source_url})`
      : record.source_title;
  return [
    `# ${record.title}`,
    "",
    "## Outcome",
    "",
    outcome.trim(),
    "",
    "## Details",
    "",
    details.trim(),
    "",
    "## Source",
    "",
    source,
    "",
    "## Related files",
    "",
    ""
  ].join("\n").replace(/\n{3,}/g, "\n\n");
}

function normalizeSearch(value: string): string {
  return String(value || "")
    .toLowerCase()
    .replace(/\.md$/i, "")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function frontmatterHasProjectTag(markdown: string): boolean {
  const frontmatter = String(markdown || "").match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1] || "";
  return /(?:^|[\s,["'])#?project\/[A-Za-z0-9_/-]+/im.test(frontmatter);
}

function normalizeTaskTitle(value: unknown): string {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

function projectIndexKey(name: string, archived: boolean): string {
  return `${archived ? "archived" : "active"}:${normalizeSearch(name)}`;
}

function relocationObjectivePaths(settings: TaskManagerSettings) {
  const activePrefix = `${normalizePath(settings.activeRoot)}/`;
  const inboxPrefix = `${normalizePath(settings.inboxRoot)}/`;
  const archivePrefix = `${normalizePath(settings.archiveRoot)}/`;
  const projectPrefix = `${normalizePath(settings.projectRoot)}/`;
  const projectArchivePrefix = `${normalizePath(settings.projectArchiveRoot)}/`;
  return {
    inboxPrefix, archivePrefix, projectPrefix, projectArchivePrefix,
    classify(path: string, name: string): { legacyWorkspace: boolean; relocatedBundle: boolean } | undefined {
      if (path.includes("/Subtasks/")) return;
      const inTasks = path.includes("/Tasks/");
      const legacyWorkspace = isObjectiveFileName(name, "Task") && !inTasks && (path.startsWith(activePrefix) || path.startsWith(archivePrefix));
      const splitTask = inTasks && [projectPrefix, inboxPrefix, archivePrefix].some(prefix => path.startsWith(prefix));
      const inboxBundle = isObjectiveFileName(name, "Task") && path.startsWith(`${inboxPrefix}Files/`)
        && !path.slice(`${inboxPrefix}Files/`.length).includes("/Tasks/");
      const relocatedTask = isTaskRelocationPath(path);
      if (legacyWorkspace || splitTask || inboxBundle || relocatedTask) {
        return { legacyWorkspace, relocatedBundle: inboxBundle || (relocatedTask && isTaskRelocationBundlePath(path)) };
      }
    }
  };
}

function workspaceRootFromTaskPath(path: string): string {
  const marker = "/Tasks/";
  const normalized = normalizePath(path);
  const index = normalized.lastIndexOf(marker);
  if (index < 0) throw new Error(`Task note is outside a managed Tasks folder: ${path}`);
  return normalized.slice(0, index);
}

function parentFolderPath(path: string): string {
  const normalized = normalizePath(path);
  const index = normalized.lastIndexOf("/");
  if (index < 1) throw new Error(`File path has no parent folder: ${path}`);
  return normalized.slice(0, index);
}

function replaceVaultPathPrefix(value: string, previousPrefix: string, nextPrefix: string): string {
  const path = normalizePath(value);
  const previous = normalizePath(previousPrefix);
  if (path === previous) return normalizePath(nextPrefix);
  if (!path.startsWith(`${previous}/`)) return path;
  return normalizePath(`${nextPrefix}/${path.slice(previous.length + 1)}`);
}

function rewriteVaultPath(value: string, rewrites: Array<{ from: string; to: string }>): string {
  let path = normalizePath(value);
  for (const rewrite of rewrites) {
    const next = replaceVaultPathPrefix(path, rewrite.from, rewrite.to);
    if (next !== path) return next;
  }
  return path;
}

function usesTaskArtifactLayout(file: TFile): boolean {
  return usesTaskArtifactPath(file.path);
}

function usesTaskArtifactPath(path: string): boolean {
  return !!taskArtifactPathParts(normalizePath(path));
}

function artifactFolderNameForTask(task: IndexedTask): string {
  return artifactFolderFromTaskPath(task.taskFile.path);
}

function artifactFolderFromTaskPath(path: string): string {
  const normalized = normalizePath(path);
  const marker = "/Tasks/";
  const start = normalized.lastIndexOf(marker);
  if (start < 0) throw new Error(`Task note is outside a task artifact folder: ${path}`);
  return normalized.slice(start + marker.length, normalized.lastIndexOf("/"));
}

/** Patch only the conversion-owned keys, preserving custom YAML and original body. */
function patchConversionMetadata(markdown:string,patch:Record<string,unknown>):string {
  const frontmatter=markdown.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if(!frontmatter)throw new Error("Objective frontmatter is missing.");
  const metadata=YAML.parseDocument(frontmatter[1]);
  if(metadata.errors.length)throw new Error("Invalid objective metadata.");
  for(const [key,value] of Object.entries(patch))metadata.set(key,value);
  return `---\n${metadata.toString()}---${markdown.slice(frontmatter[0].length)}`;
}
