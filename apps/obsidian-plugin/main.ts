import { actionSnapshot, isOpenObjective, isOpenAction, type CaptureActionSnapshot, type CaptureActionPatch } from "./src/capture-action-bridge";
import { personKey } from "./src/people-model";
import { ActionWorkspaceModal } from "./src/action-workspace-modal";
import { WeeklyPlannerView, WEEKLY_PLANNER_VIEW } from "./src/weekly-planner-view";
import { ObjectiveAiUpdateService } from "./src/objective-ai-update";
import { ObjectiveAiUpdateModal } from "./src/objective-ai-update-modal";
import { ObjectiveFilesBrowser } from "./src/objective-files-browser";
import { captureActionLink, hasCaptureActionLink, type CaptureActionSource } from "./src/related-captures";
import { ObjectiveCardView } from "./src/objective-card-view";
import { OBJECTIVE_CARD_VIEW } from "./src/objective-card-view-type";
import { revealInFileFocus } from "./src/file-focus-integration";
import { DeleteCapabilities, validDeleteProtocol } from "./src/delete-capability";
import { DeleteObjectiveModal } from "./src/delete-objective-modal";
import { PeopleModal, ActionPeopleModal } from "./src/people-modal";
import {
  Notice,
  normalizePath,
  Platform,
  Plugin,
  TAbstractFile,
  TFile,
  WorkspaceLeaf
} from "obsidian";
import { decodeProtocolPayload } from "@fjg/task-protocol";
import { TaskCatalogServer } from "./src/catalog-server";
import { ObjectiveWorkspaceModal } from "./src/objective-workspace-modal";
import { ObjectiveFileReviewService } from "./src/objective-file-review";
import { isReviewStorePath, VaultObjectiveReviewWorkspace } from "./src/objective-file-review-vault";
import { ObjectiveFileReviewModal, type ObjectiveFileReviewMode } from "./src/objective-file-review-ui";
import { SubtaskEditModal } from "./src/subtask-modals";
import { TaskDashboardView, TASK_DASHBOARD_VIEW } from "./src/dashboard-view";
import { OBJECTIVES_APP_VIEW, canEditAppObjective } from "./src/objectives-app-model";
import { ObjectivesAppView } from "./src/objectives-app-view";
import {
  ArchiveProjectModal,
  ArchiveTaskModal,
  CreateProjectModal,
  CreateTaskModal,
  RenameProjectModal,
  RenameTaskModal,
  TaskProjectPickerModal,
  TaskFileModal,
  TaskFolderEntry,
  TaskFolderModal,
  TaskRelocationModal,
  TaskDueDateModal,
  TaskUpdateCaptureModal,
  TextEntryModal
} from "./src/modals";
import { QuickCaptureModal } from "./src/quick-capture-modal";
import type { LiveObjectiveScope } from "./src/live-objective-files";
import { LiveVoiceModal } from "./src/live-voice-modal";
import { LIVE_CONVERSATION_VIEW, LiveConversationView } from "./src/live-conversation-view";
import type { TaskCaptureDraft } from "./src/quick-capture-model";
import { UnifiedCaptureModal } from "./src/unified-capture-modal";
import type { UnifiedCaptureRequest } from "./src/unified-capture-model";
import {
  DEFAULT_SETTINGS,
  normalizeSettings,
  TaskManagerSettings,
  TaskManagerSettingTab
} from "./src/settings";
import { ObjectiveSelection } from "./src/objective-selection";
import { legacyOpenAiApiKey } from "./src/settings-migration";
import { decodeSystemCaptureClipboard } from "./src/system-capture-clipboard";
import { taskFolderClipboardPath } from "./src/task-folder-path";
import { TaskWorkspaceService } from "./src/workspace-service";
import {
  markGmailTaskIntakeImported,
  parseGmailTaskIntake
} from "./src/gmail-task-intake";

export default class FjgTaskManagerPlugin extends Plugin {
  private pendingAppView?: Promise<void>;
  private liveVoiceModal: LiveVoiceModal | null = null;
  declare settings: TaskManagerSettings;
  workspaceService!: TaskWorkspaceService;
  private objectiveFilesWorkspace!: VaultObjectiveReviewWorkspace;
  private objectiveFileReviewService!: ObjectiveFileReviewService;
  private objectiveAiUpdates!: ObjectiveAiUpdateService;
  readonly objectiveSelection = new ObjectiveSelection();
  private readonly deleteCapabilities = new DeleteCapabilities();
  private readonly catalogServer = new TaskCatalogServer();
  private refreshTimer: number | null = null;
  private gmailIntakeTimer: number | null = null;
  private gmailIntakeRunning = false;
  private gmailIntakePending = false;
  private systemCaptureCheckRunning = false;
  private lastSystemCaptureMarker = "";

  async onload(): Promise<void> {
    this.settings = normalizeSettings(await this.loadData() || DEFAULT_SETTINGS);
    const importedLegacyKey = await this.restoreOpenAiApiKey();
    await this.saveData(this.settings);
    this.workspaceService = new TaskWorkspaceService(this.app, () => this.settings);
    await this.workspaceService.initialize();
    this.objectiveFilesWorkspace = new VaultObjectiveReviewWorkspace(this.app, this.workspaceService, () => this.settings);
    this.objectiveFileReviewService = new ObjectiveFileReviewService(
      this.objectiveFilesWorkspace,
      () => this.settings.openAiApiKey,
    );

    this.objectiveAiUpdates = new ObjectiveAiUpdateService(
      new VaultObjectiveReviewWorkspace(this.app, this.workspaceService, () => this.settings, "update."),
      () => this.settings.openAiApiKey,
    );

    this.registerView(WEEKLY_PLANNER_VIEW, leaf => new WeeklyPlannerView(leaf, this));
    this.addCommand({ id: "open-weekly-planner", name: "Open Weekly Planner", callback: () => void this.openWeeklyPlannerV1() });
    this.registerView(TASK_DASHBOARD_VIEW, (leaf) => new TaskDashboardView(leaf, this));
    this.registerView(OBJECTIVES_APP_VIEW, (leaf) => new ObjectivesAppView(leaf, this));
    this.registerView(OBJECTIVE_CARD_VIEW, leaf => new ObjectiveCardView(leaf, this));
    this.registerView(LIVE_CONVERSATION_VIEW, leaf => new LiveConversationView(leaf));
    this.addCommand({ id: "talk-to-dashboard", name: "Talk to Dashboard", callback: () => this.openLiveVoice() });
    this.addRibbonIcon("list-checks", "Open FJG Objective Manager", () => this.activateDashboard());
    this.addRibbonIcon("circle-plus", "Quick capture an objective", () => this.openQuickCaptureModal());
    this.addRibbonIcon("clipboard-paste", "Capture objective, agenda, or update", () => this.openUnifiedCaptureModal());
    this.addSettingTab(new TaskManagerSettingTab(this.app, this));
    this.registerObsidianProtocolHandler("fjg-task-clipper", (params) => this.handleClipperPayload(String(params.payload || "")));
    this.registerObsidianProtocolHandler("fjg-objective-delete", async params => {
      if(!validDeleteProtocol(params,this.app.vault.getName())) {new Notice("Deletion request rejected.");return;}
      const accepted=await this.deleteCapabilities.execute(String(params.capability||""),
        ()=>this.workspaceService.refresh(), id=>this.workspaceService.previewDelete(id),
        preview=>this.workspaceService.deleteObjective(preview,{acknowledgeLinks:true}));
      new Notice(accepted?"Deletion batch finished. Read its receipt for each result.":"Deletion request expired, already used, or belongs to another session.");
      this.refreshDashboard();
    });
    this.registerObsidianProtocolHandler("fjg-task-manager", (params) => {
      this.openQuickCaptureModal(String(params.text || ""));
    });
    this.registerObsidianProtocolHandler("fjg-unified-capture", async (params) => {
      let text = String(params.text || "");
      if (!text && String(params.clipboard || "") === "1") {
        try {
          text = await navigator.clipboard.readText();
        } catch (error) {
          console.error("[FJG Objective Manager] System-wide clipboard read failed", error);
          new Notice("Obsidian could not read the clipboard. Paste or type in the capture window.", 8000);
        }
      }
      this.openUnifiedCaptureModal(text);
    });
    this.registerSystemCaptureClipboardWatcher();

    this.addCommand({ id: "open-dashboard", name: "Open Objective Dashboard", callback: () => this.activateDashboard() });
    this.addCommand({ id: "open-objectives-app-view", name: "Open Objectives App View", callback: () => void this.activateObjectivesAppView() });
    this.addCommand({ id: "open-task-briefing", name: "Open Objective Briefing", callback: () => void this.openTaskBriefing() });
    this.addCommand({ id: "quick-capture", name: "Quick Capture Objective", callback: () => this.openQuickCaptureModal() });
    this.addCommand({ id: "unified-capture", name: "Capture Objective, Agenda, or Update", callback: () => this.openUnifiedCaptureModal() });
    this.addCommand({ id: "create-task-workspace", name: "Create Objective Workspace", callback: () => this.openCreateModal() });
    this.addCommand({ id: "append-task-update", name: "Append Objective Update", checkCallback: (checking) => {
      const task = this.workspaceService.resolveFromFile(this.app.workspace.getActiveFile());
      if (!task) return false;
      if (!checking) this.openUpdateModal(task.record.task_id);
      return true;
    }});
    this.addCommand({ id: "add-task-file", name: "Add File to Objective Workspace", checkCallback: (checking) => {
      const task = this.workspaceService.resolveFromFile(this.app.workspace.getActiveFile());
      if (!task) return false;
      if (!checking) this.openTaskFileModal(task.record.task_id);
      return true;
    }});
    this.addCommand({ id: "open-task-folder", name: "Open Objective Folder", checkCallback: (checking) => {
      const task = this.workspaceService.resolveFromFile(this.app.workspace.getActiveFile());
      if (!task) return false;
      if (!checking) void this.openTaskFolder(task.record.task_id);
      return true;
    }});
    this.addCommand({ id: "rename-task", name: "Rename Objective", checkCallback: (checking) => {
      const task = this.workspaceService.resolveFromFile(this.app.workspace.getActiveFile());
      if (!task) return false;
      if (!checking) this.openRenameTaskModal(task.record.task_id);
      return true;
    }});
    this.addCommand({ id: "open-task-file-location", name: "Open Objective File Location in Finder", checkCallback: (checking) => {
      const task = this.workspaceService.resolveFromFile(this.app.workspace.getActiveFile());
      if (!task) return false;
      if (!checking) void this.openTaskFileLocation(task.record.task_id);
      return true;
    }});
    this.addCommand({ id: "show-task-file-location-in-file-focus", name: "Show Objective File Location in FJG File Focus", checkCallback: (checking) => {
      const task = this.workspaceService.resolveFromFile(this.app.workspace.getActiveFile());
      if (!task) return false;
      if (!checking) void this.showTaskFileLocationInFileFocus(task.record.task_id);
      return true;
    }});
    this.addCommand({ id: "copy-task-folder-path", name: "Copy Objective Folder Path", checkCallback: (checking) => {
      const task = this.workspaceService.resolveFromFile(this.app.workspace.getActiveFile());
      if (!task) return false;
      if (!checking) void this.copyTaskFolderPath(task.record.task_id);
      return true;
    }});
    this.addCommand({ id: "move-task-to-program-or-area", name: "Move Objective to Program or Area Folder", checkCallback: (checking) => {
      const task = this.workspaceService.resolveFromFile(this.app.workspace.getActiveFile());
      if (!task || task.archived) return false;
      if (!checking) this.openTaskRelocationModal(task.record.task_id);
      return true;
    }});
    this.addCommand({ id: "mark-task-completed", name: "Mark Objective Completed", checkCallback: (checking) => {
      const task = this.workspaceService.resolveFromFile(this.app.workspace.getActiveFile());
      if (!task) return false;
      if (!checking) this.changeStatus(task.record.task_id, "completed");
      return true;
    }});
    this.addCommand({ id: "archive-task", name: "Complete Objective (confirm)", checkCallback: (checking) => {
      const task = this.workspaceService.resolveFromFile(this.app.workspace.getActiveFile());
      if (!task || task.archived) return false;
      if (!checking) this.openArchiveTaskModal(task.record.task_id);
      return true;
    }});
    this.addCommand({ id: "reopen-task-do-first", name: "Reopen Completed Objective", checkCallback: (checking) => {
      const task = this.workspaceService.resolveFromFile(this.app.workspace.getActiveFile());
      if (!task || !["completed", "archived"].includes(task.record.status)) return false;
      if (!checking) this.changeStatus(task.record.task_id, "restore");
      return true;
    }});
    this.addCommand({ id: "copy-task-id", name: "Copy Objective ID", checkCallback: (checking) => {
      const task = this.workspaceService.resolveFromFile(this.app.workspace.getActiveFile());
      if (!task) return false;
      if (!checking) navigator.clipboard.writeText(task.record.task_id).then(() => new Notice("Objective ID copied."));
      return true;
    }});
    this.addCommand({ id: "rename-do-first-files", name: "Rename Do First objective files to readable titles", callback: async () => {
      try {
        const result = await this.workspaceService.renameDoFirstFiles();
        new Notice(`Renamed ${result.renamed.length} files. Skipped ${result.skipped.length} objectives or projects.`, 7000);
      } catch (error) {
        new Notice(error instanceof Error ? error.message : String(error), 10000);
      }
    }});
    this.addCommand({ id: "rename-all-objective-files", name: "Rename objective files across all statuses", callback: async () => {
      const working = new Notice("Checking objective filenames. Keep Obsidian open while renaming.", 0);
      try {
        const result = await this.workspaceService.renameObjectiveFiles("all");
        new Notice(`Renamed ${result.renamed.length} files across all statuses. Skipped ${result.skipped.length} objectives with conflicts.`, 8000);
      } catch (error) {
        new Notice(error instanceof Error ? error.message : String(error), 10000);
      } finally { working.hide(); }
    }});
    this.addCommand({ id: "validate-task-workspaces", name: "Validate Objective Workspaces", callback: () => this.validateWorkspaces() });
    this.addCommand({ id: "preview-task-artifact-migration", name: "Preview Objective Artifact Migration", callback: () => this.previewTaskArtifactMigration() });
    this.addCommand({ id: "migrate-task-artifacts", name: "Migrate Objective Artifacts to Objective Folders", callback: () => this.migrateTaskArtifacts() });
    this.addCommand({ id: "preview-readable-task-folders", name: "Preview Readable Objective Folder Rename", callback: () => this.previewReadableTaskFolders() });
    this.addCommand({ id: "rename-readable-task-folders", name: "Rename Objective Folders to Readable Titles", callback: () => this.renameReadableTaskFolders() });
    this.addCommand({ id: "rebuild-task-index", name: "Rebuild Objective Index", callback: async () => {
      await this.workspaceService.refresh();
      new Notice(`Objective index rebuilt: ${this.workspaceService.list({ includeArchived: true }).length} objectives.`);
    }});

    this.registerEvent(this.app.vault.on("create", (file) => {
      if (isReviewStorePath(file.path, this.settings.activeRoot)) return;
      if (!(file instanceof TFile) || this.workspaceService.affectsWorkspace(file.path)) this.scheduleRefresh();
      this.scheduleGmailTaskIntake(file);
    }));
    this.registerEvent(this.app.vault.on("modify", (file) => {
      if (isReviewStorePath(file.path, this.settings.activeRoot)) return;
      if (this.workspaceService.affectsWorkspace(file.path)) this.scheduleRefresh();
      this.scheduleGmailTaskIntake(file);
    }));
    this.registerEvent(this.app.vault.on("delete", (file) => {
      if (isReviewStorePath(file.path, this.settings.activeRoot)) return;
      if (!(file instanceof TFile) || this.workspaceService.affectsWorkspace(file.path)) this.scheduleRefresh();
    }));
    this.registerEvent(this.app.vault.on("rename", (file, oldPath) => {
      if (isReviewStorePath(file.path, this.settings.activeRoot) && isReviewStorePath(oldPath, this.settings.activeRoot)) return;
      if (!(file instanceof TFile) || this.workspaceService.affectsWorkspace(file.path) || this.workspaceService.affectsWorkspace(oldPath)) this.scheduleRefresh();
    }));

    this.app.workspace.onLayoutReady(() => {
      if (importedLegacyKey) {
        new Notice("FJG Objective Manager reused the OpenAI key already saved by Task Capture.");
      }
      void this.finishStartupAfterLayoutReady();
    });
    await this.restartCatalog();
  }

  async onunload(): Promise<void> {
    this.objectiveFileReviewService?.dispose();
    this.liveVoiceModal?.shutdown();
    if (this.refreshTimer !== null) window.clearTimeout(this.refreshTimer);
    if (this.gmailIntakeTimer !== null) window.clearTimeout(this.gmailIntakeTimer);
    await this.catalogServer.stop();
    this.app.workspace.detachLeavesOfType(WEEKLY_PLANNER_VIEW);
    this.app.workspace.detachLeavesOfType(TASK_DASHBOARD_VIEW);
    this.app.workspace.detachLeavesOfType(OBJECTIVES_APP_VIEW);
    this.app.workspace.detachLeavesOfType(OBJECTIVE_CARD_VIEW);
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }

  async resolveOpenAiApiKey(): Promise<string> {
    const currentKey = this.settings.openAiApiKey.trim();
    if (currentKey) return currentKey;

    const savedSettings = normalizeSettings(await this.loadData() || DEFAULT_SETTINGS);
    if (savedSettings.openAiApiKey) {
      this.settings.openAiApiKey = savedSettings.openAiApiKey;
      return savedSettings.openAiApiKey;
    }

    if (await this.restoreOpenAiApiKey()) {
      await this.saveSettings();
      new Notice("FJG Objective Manager recovered your saved OpenAI key.");
      return this.settings.openAiApiKey;
    }
    return "";
  }

  async processGmailTaskIntake(): Promise<number> {
    if (!this.settings.gmailTaskIntakeEnabled) return 0;
    if (this.gmailIntakeRunning) {
      this.gmailIntakePending = true;
      return 0;
    }

    this.gmailIntakeRunning = true;
    let imported = 0;
    let attached = 0;
    let failed = 0;
    try {
      const root = normalizePath(this.settings.gmailTaskIntakeRoot);
      const files = this.app.vault.getMarkdownFiles()
        .filter((file) => file.parent?.path === root)
        .sort((left, right) => left.path.localeCompare(right.path));

      for (const file of files) {
        try {
          const markdown = await this.app.vault.read(file);
          const intake = parseGmailTaskIntake(markdown);
          if (!intake) continue;

          let task = this.workspaceService.list({ includeArchived: true })
            .find((candidate) => candidate.record.task_id === intake.taskId);
          if (!task) {
            task = await this.workspaceService.createTask({
              taskId: intake.taskId,
              title: intake.title,
              status: intake.status,
              source: { type: "email", title: intake.emailSubject },
              tags: ["task"],
              createdAt: intake.emailDate,
              updatedAt: intake.emailDate
            }, { requestId: intake.requestId, actor: "Gmail intake" });
            imported++;
          }

          if (intake.importedTaskId && intake.importedTaskId !== task.record.task_id) {
            throw new Error(
              `Gmail intake objective ID ${intake.importedTaskId} does not match ${task.record.task_id}.`
            );
          }

          if (intake.attachmentPath) {
            const existingAttachment = this.app.vault.getAbstractFileByPath(normalizePath(intake.attachmentPath));
            if (existingAttachment instanceof TFile) {
              throw new Error(
                `The objective attachment already exists while the original email remains in intake: ${intake.attachmentPath}`
              );
            }
          }

          const attachmentPath = await this.workspaceService.availableAttachmentPath(
            task.record.task_id,
            file.name,
            intake.attachmentPath
          );

          const latest = await this.app.vault.read(file);
          const marked = markGmailTaskIntakeImported(latest, {
            taskId: task.record.task_id,
            attachmentPath
          });
          if (marked !== latest) await this.app.vault.modify(file, marked);
          const moved = await this.workspaceService.moveVaultFileToTaskAttachments(
            task.record.task_id,
            file,
            attachmentPath
          );
          attached++;
          try {
            await this.workspaceService.appendUpdate(task.record.task_id, {
              actor: "Gmail intake",
              type: "attachment",
              text: "Original Gmail email moved into the objective attachments folder.",
              relatedFiles: [moved.path],
              source: { type: "email", title: intake.emailSubject },
              requestId: `${intake.requestId}_attachment`
            });
          } catch (updateError) {
            console.warn("[FJG Objective Manager] Gmail attachment update log failed", moved.path, updateError);
          }
        } catch (error) {
          failed++;
          console.error("[FJG Objective Manager] Gmail objective intake file failed", file.path, error);
        }
      }

      if (imported > 0 || attached > 0) {
        const taskText = `${imported} Gmail ${imported === 1 ? "objective" : "objectives"} added`;
        const attachmentText = `${attached} original ${attached === 1 ? "email" : "emails"} moved to objective attachments`;
        new Notice(`${taskText}; ${attachmentText}.`);
        this.refreshDashboard();
      }
      if (failed > 0) {
        new Notice(`${failed} Gmail ${failed === 1 ? "intake needs" : "intakes need"} attention. See Developer Console.`, 10000);
      }
      return imported;
    } catch (error) {
      console.error("[FJG Objective Manager] Gmail objective intake failed", error);
      new Notice(`Gmail objective intake failed: ${error instanceof Error ? error.message : String(error)}`, 10000);
      return imported;
    } finally {
      this.gmailIntakeRunning = false;
      if (this.gmailIntakePending) {
        this.gmailIntakePending = false;
        this.scheduleGmailTaskIntake();
      }
    }
  }

  async restartCatalog(): Promise<void> {
    await this.catalogServer.stop();
    if (!Platform.isDesktopApp || !this.settings.catalogEnabled) return;
    try {
      await this.catalogServer.start({
        port: this.settings.catalogPort,
        token: this.settings.catalogToken,
        getTasks: () => this.workspaceService.catalog(),
        getProjects: () => this.workspaceService.projectNames(),
        getPeople: () => this.workspaceService.peopleNames(),
        getDeleteReceipt: id => this.deleteCapabilities.receipt(id),
        getSelection: () => this.workspaceService.checkedObjectiveContext(this.objectiveSelection),
        queryTasks: (question, limit) => this.workspaceService.queryForClaudian(question, new Date(), limit)
      });
    } catch (error) {
      console.error("[FJG Objective Manager] Catalog failed to start", error);
      new Notice(`Objective catalog could not start: ${error instanceof Error ? error.message : String(error)}`, 10000);
    }
  }

  async activateDashboard(): Promise<void> {
    let leaf = this.app.workspace.getLeavesOfType(TASK_DASHBOARD_VIEW)[0];
    if (!leaf) {
      leaf = this.app.workspace.getLeaf("tab");
      await leaf.setViewState({ type: TASK_DASHBOARD_VIEW, active: true });
    }
    this.app.workspace.revealLeaf(leaf);
  }

  activateObjectivesAppView(): Promise<void> {
    if (this.pendingAppView) return this.pendingAppView;
    this.pendingAppView = this.revealObjectivesAppView().catch(error => {
      new Notice(`Could not open Objectives App View: ${error instanceof Error ? error.message : String(error)}`);
    }).finally(() => { this.pendingAppView = undefined; });
    return this.pendingAppView;
  }

  private async revealObjectivesAppView(): Promise<void> {
    const workspace = this.app.workspace;
    let leaf = workspace.getLeavesOfType(OBJECTIVES_APP_VIEW)[0];
    if (!leaf) {
      leaf = workspace.getLeaf("tab");
      await leaf.setViewState({ type: OBJECTIVES_APP_VIEW, active: true });
    }
    await workspace.revealLeaf(leaf);
  }

  openCreateModal(): void {
    new CreateTaskModal(this.app, this.projectNames(), async (value) => {
      const task = await this.workspaceService.createTask({
        title: value.title,
        details: value.details,
        status: value.status,
        project: value.project,
        people: value.people,
        due: value.due,
        delegatedTo: value.delegatedTo,
        tags: ["task"]
      });
      new Notice(`Objective workspace created: ${task.record.title}`);
      this.refreshDashboard();
    }).open();
  }

  async openTaskBriefing(): Promise<void> {
    try {
      const file = await this.workspaceService.refreshBriefingNote();
      await this.app.workspace.getLeaf("tab").openFile(file);
    } catch (error) {
      console.error("[FJG Objective Manager] Could not open Objective Manager briefing", error);
      new Notice(
        `Objective briefing could not open: ${error instanceof Error ? error.message : String(error)}`,
        10000
      );
    }
  }

  openCreateProjectModal(): void {
    new CreateProjectModal(this.app, async (value) => {
      const project = await this.workspaceService.createProject(value.name, value.description);
      new Notice(`Project created: ${project.record.name}`);
      this.refreshDashboard();
    }).open();
  }

  openRenameProjectModal(projectName: string, onRenamed?: (name: string) => void): void {
    new RenameProjectModal(this.app, projectName, async (nextName) => {
      const result = await this.workspaceService.renameProject(projectName, nextName);
      new Notice(
        `Project renamed to ${result.project.record.name}. `
        + `${result.updatedTaskCount} ${result.updatedTaskCount === 1 ? "objective" : "objectives"} updated.`
      );
      onRenamed?.(result.project.record.name);
      this.refreshDashboard();
    }).open();
  }

  openPeoplePicker(taskId: string, done?:()=>void): void { new PeopleModal(this.app,this,taskId,done).open(); }
  openActionPeoplePicker(taskId: string, observedPath: string, actionId: string, done?:()=>void): void {
    try { new ActionPeopleModal(this.app,this,{id:taskId,observedPath,actionId},done).open(); }
    catch(error) { new Notice(error instanceof Error ? error.message : String(error)); }
  }

  openTaskProjectPicker(taskId: string): void {
    const task = this.workspaceService.getById(taskId);
    new TaskProjectPickerModal(
      this.app,
      task.record.title,
      task.record.project,
      () => this.projectNames(),
      async (projectName) => this.changeProject(taskId, projectName),
      async (projectName) => this.changeProject(taskId, projectName)
    ).open();
  }

  openTaskDueDateModal(taskId: string, done?: () => void): void {
    const task = this.workspaceService.getById(taskId);
    new TaskDueDateModal(
      this.app,
      task.record.title,
      task.record.due,
      async (dueDate) => { await this.changeDueDate(taskId, dueDate); done?.(); }
    ).open();
  }

  openTaskWhenDateModal(taskId: string, done?: () => void): void {
    try {
      const task = this.workspaceService.getById(taskId);
      const prior = task.record.scheduled_for || "";
      const path = task.taskFile.path;
      new TaskDueDateModal(this.app, task.record.title, prior, async (day) => {
        await this.workspaceService.changePlanningDay(taskId, day, path, prior);
        this.refreshDashboard(); done?.();
      }, "When date").open();
    } catch (error) {
      new Notice(error instanceof Error ? error.message : String(error));
    }
  }

  openRenameTaskModal(taskId: string, done?: () => void): void {
    const task = this.workspaceService.getById(taskId);
    new RenameTaskModal(this.app, task.record.title, async (nextTitle) => {
      const renamed = await this.workspaceService.renameTask(taskId, nextTitle);
      new Notice(`Objective renamed to ${renamed.record.title}.`);
      this.refreshDashboard(); done?.();
    }).open();
  }

  createDeletePrompt(): string {
    const entries=this.objectiveSelection.entries();
    const labels=entries.map(entry=>{
      const task=this.workspaceService.getById(entry.task_id);
      return {task_id:entry.task_id,title:task.record.title,observed_path:task.taskFile.path};
    });
    return this.deleteCapabilities.issue(entries.map(entry=>entry.task_id),this.app.vault.getName(),labels).prompt;
  }

  async openDeleteObjectiveModal(taskId: string, done?: () => void): Promise<void> {
    try {
      const preview = await this.workspaceService.previewDelete(taskId);
      new DeleteObjectiveModal(this.app, preview, async confirmation => {
        const recovery = await this.workspaceService.deleteObjective(preview, confirmation);
        new Notice(`Objective moved to recoverable vault Trash: ${recovery}`, 12000);
        this.refreshDashboard(); done?.();
      }).open();
    } catch(error) { new Notice(error instanceof Error ? error.message : String(error), 10000); }
  }

  openArchiveTaskModal(taskId: string, done?: () => void): void {
    const task = this.workspaceService.getById(taskId);
    if (task.archived || task.record.status === "archived") return;
    new ArchiveTaskModal(this.app, task.record.title, async () => {
      await this.changeStatus(taskId, "archived"); done?.();
    }).open();
  }

  openTaskRelocationModal(taskId: string, done?: () => void): void {
    const task = this.workspaceService.getById(taskId);
    new TaskRelocationModal(
      this.app,
      task.record.title,
      this.workspaceService.relocationLocationForTask(taskId),
      this.workspaceService.listRelocationDestinations(),
      async (destination) => { await this.relocateTask(taskId, destination); done?.(); }
    ).open();
  }

  openArchiveProjectModal(projectName: string, completedTaskCount: number): void {
    new ArchiveProjectModal(this.app, projectName, completedTaskCount, async () => {
      const result = await this.workspaceService.archiveProject(projectName);
      new Notice(
        `Project archived: ${result.project.record.name}. `
        + `${result.archivedTaskCount} completed ${result.archivedTaskCount === 1 ? "objective" : "objectives"} archived.`
      );
      this.clearArchivedProjectSelections(result.project.record.name);
      this.refreshDashboard();
    }).open();
  }

  async reopenProject(projectName: string): Promise<void> {
    const project = await this.workspaceService.reopenProject(projectName);
    new Notice(`Project reopened: ${project.record.name}. Archived objectives were left unchanged.`);
    this.refreshDashboard();
  }

  openQuickCaptureModal(initialText = "", initialDraft?: TaskCaptureDraft): void {
    new QuickCaptureModal(this.app, this, initialText, initialDraft).open();
  }

  openUnifiedCaptureModal(initialText = ""): void {
    new UnifiedCaptureModal(
      this.app,
      (request) => this.continueUnifiedCapture(request),
      initialText
    ).open();
  }

  private registerSystemCaptureClipboardWatcher(): void {
    // This handoff belongs to the macOS Shortcut. Mobile clipboard access must
    // remain user-initiated: registering it on iOS causes repeated paste banners.
    if (!Platform.isDesktopApp || Platform.isMobile) return;
    this.registerDomEvent(window, "focus", () => void this.consumeSystemCaptureClipboard());
    this.registerInterval(window.setInterval(() => void this.consumeSystemCaptureClipboard(), 400));
  }

  private async consumeSystemCaptureClipboard(): Promise<void> {
    // Also guard the consumer so a stale callback cannot read on mobile.
    if (!Platform.isDesktopApp || Platform.isMobile || this.systemCaptureCheckRunning || !document.hasFocus()) return;
    const clipboard = getElectronClipboard();
    if (!clipboard) return; // Never fall back to browser clipboard reads in a background watcher.

    this.systemCaptureCheckRunning = true;
    try {
      const marker = clipboard.readText();
      const text = decodeSystemCaptureClipboard(marker);
      if (text === null || marker === this.lastSystemCaptureMarker) return;

      this.lastSystemCaptureMarker = marker;
      window.setTimeout(() => {
        if (this.lastSystemCaptureMarker === marker) this.lastSystemCaptureMarker = "";
      }, 2000);

      try {
        clipboard.writeText(text);
      } catch (error) {
        console.warn("[FJG Objective Manager] Could not restore captured clipboard text", error);
      }
      this.openUnifiedCaptureModal(text);
    } catch (error) {
      console.warn("[FJG Objective Manager] Could not inspect the system capture clipboard", error);
    } finally {
      this.systemCaptureCheckRunning = false;
    }
  }

  private continueUnifiedCapture(request: UnifiedCaptureRequest): void {
    if (request.action === "new-task") {
      this.openQuickCaptureModal(request.text);
      return;
    }
    if (request.action === "task-update") {
      this.openUpdateCaptureModal(request.text);
      return;
    }
    this.openAgendaCaptureModal(request.text);
  }

  private openAgendaCaptureModal(initialText: string): void {
    type AgendaCaptureApi = { openCaptureModal?: (text?: string) => void };
    type PluginHost = {
      getPlugin?: (id: string) => unknown;
      plugins?: Record<string, unknown>;
    };
    const host = (this.app as typeof this.app & { plugins?: PluginHost }).plugins;
    const agenda = (host?.getPlugin?.("agenda-capture")
      ?? host?.plugins?.["agenda-capture"]) as AgendaCaptureApi | undefined;
    if (typeof agenda?.openCaptureModal !== "function") {
      new Notice("Enable the Agenda Capture plugin to create an agenda item.", 8000);
      return;
    }
    agenda.openCaptureModal(initialText);
  }

  projectNames(): string[] {
    return this.workspaceService.projectNames();
  }

  async createCapturedTask(value: TaskCaptureDraft): Promise<void> {
    await this.createCapturedTasks([value]);
  }

  async createCapturedTasks(values: TaskCaptureDraft[]): Promise<void> {
    const tasks = await this.workspaceService.createTasks(values.map((value) => ({
      title: value.title,
      details: value.details,
      status: value.status,
      project: value.project,
      people: value.people,
      due: value.due,
      delegatedTo: value.delegatedTo,
      tags: ["task"],
      source: value.source,
      destination: value.destination
    })), { actor: "Franklin" });
    new Notice(
      tasks.length === 1
        ? `Objective workspace created: ${tasks[0].record.title}`
        : `${tasks.length} objective workspaces created.`
    );
    this.refreshDashboard();
  }

  openUpdateModal(taskId: string, options?: { appView: true }, done?: () => void): void {
    const task = this.workspaceService.getById(taskId);
    const observedPath = task.taskFile.path;
    const guard = () => {
      if (!options?.appView) return;
      const current = this.workspaceService.getById(taskId);
      if (!canEditAppObjective(current) || current.taskFile.path !== observedPath) throw new Error("The objective moved or became read-only. Reopen it before updating.");
    };
    guard();
    new TextEntryModal(this.app, `Update: ${task.record.title}`, "Add Update", async (text) => {
      guard();
      await this.workspaceService.appendUpdate(taskId, { actor: "Franklin", text, type: "update" });
      new Notice(`Objective updated: ${task.record.title}`);
      this.refreshDashboard(); done?.();
    }, () => {
      guard();
      const target = { id: taskId, observedPath };
      new ObjectiveAiUpdateModal(this.app, this.objectiveAiUpdates, target, async (draft, text) => {
        guard();
        const current = this.workspaceService.getById(taskId);
        if (current.taskFile.path !== observedPath || current.archived || current.record.converted_to)
          throw new Error("The objective moved or became read-only. No update was saved.");
        const folder = this.workspaceService.copyFolderForTask(taskId).folderPath;
        await this.workspaceService.appendUpdate(taskId, {
          actor: "Franklin (AI-assisted)", text, type: "update", requestId: draft.id,
          relatedFiles: draft.sources.map(path => folder + "/" + path).filter(path => !/[\[\]#|<>\r\n]/.test(path)),
        });
        this.refreshDashboard(); done?.();
      }).open();
    }).open();
  }

  openUpdateCaptureModal(initialText = ""): void {
    new TaskUpdateCaptureModal(
      this.app,
      this.workspaceService.catalog(),
      initialText,
      async (taskId, text) => {
        const task = this.workspaceService.getById(taskId);
        await this.workspaceService.appendUpdate(taskId, { actor: "Franklin", text, type: "update" });
        new Notice(`Objective updated: ${task.record.title}`);
        this.refreshDashboard();
      }
    ).open();
  }

  async changeStatus(taskId: string, status: string): Promise<void> {
    const task = await this.workspaceService.changeStatus(taskId, status);
    new Notice(`Objective moved to ${task.record.status}: ${task.record.title}`);
    this.refreshDashboard();
  }

  async changeProject(taskId: string, projectName: string): Promise<void> {
    const task = await this.workspaceService.changeProject(taskId, projectName);
    const assignment = task.record.project
      ? `Objective tag set to ${task.record.project}: ${task.record.title}. Folder unchanged.`
      : `Objective tag removed: ${task.record.title}. Folder unchanged.`;
    new Notice(assignment);
    this.refreshDashboard();
  }

  async relocateTask(taskId: string, destination: string): Promise<void> {
    const task = await this.workspaceService.relocateTask(taskId, destination);
    new Notice(`Objective moved to ${task.folderPath}: ${task.record.title}`);
    this.refreshDashboard();
  }

  async changeDueDate(taskId: string, dueDate: string): Promise<void> {
    const task = await this.workspaceService.changeDueDate(taskId, dueDate);
    new Notice(
      task.record.due
        ? `Objective due date set to ${task.record.due}: ${task.record.title}`
        : `Objective due date cleared: ${task.record.title}`
    );
    this.refreshDashboard();
  }

  openObjectiveFileReview(taskId: string, observedPath: string, mode: ObjectiveFileReviewMode, actionId?: string): void {
    const target = { id: taskId, observedPath, actionId };
    new ObjectiveFileReviewModal(this.app, this.objectiveFileReviewService, target, mode,
      (source) => this.objectiveFilesWorkspace.openSource(target, source.path)).open();
  }

  openObjectiveWorkspace(taskId: string, folder = false, actions = false): void {
    new ObjectiveWorkspaceModal(this.app, this, taskId, folder, actions).open();
  }

  /** Exact canonical route for saved folder homepages; never opens a markdown leaf. */
  openHomepageObjectiveV1(taskId: string, observedPath: string, onClosed?: () => void): void {
    const task = this.workspaceService.getById(taskId);
    if (task.taskFile.path !== observedPath) throw Error("The objective moved. Refresh the homepage and try again.");
    new ObjectiveWorkspaceModal(this.app, this, taskId, false, false, onClosed).open();
  }

  openHomepageActionV1(taskId: string, observedPath: string, actionId: string, onClosed?: () => void): void {
    const task = this.workspaceService.getById(taskId);
    if (task.taskFile.path !== observedPath || task.record.subtasks.filter(a => a.id === actionId).length !== 1)
      throw Error("The objective or action moved. Refresh the homepage and try again.");
    new ActionWorkspaceModal(this.app, this, taskId, observedPath, actionId, onClosed).open();
  }

  openObjectiveActionModal(taskId: string, done: () => void = () => {}, options?: { appView: true }): void {
    const task = this.workspaceService.getById(taskId);
    if (task.archived) { new Notice("Reopen this objective before adding an action."); return; }
    const observedPath = task.taskFile.path;
    const guard = () => {
      if (!options?.appView) return;
      const current = this.workspaceService.getById(taskId);
      if (!canEditAppObjective(current) || current.record.status === "completed" || current.taskFile.path !== observedPath) {
        throw new Error("The objective moved, closed or became read-only. Reopen it before adding an action.");
      }
    };
    guard();
    new SubtaskEditModal(this.app, null, async (title, due, notes, status) => {
      guard();
      await this.workspaceService.addSubtask(taskId, title, { due, notes, status });
      this.refreshDashboard(); done(); new Notice("Action added.");
    }).open();
  }

  private readonly captureActionWrites = new Set<string>();

  async createActionFromCaptureV1(path: string, source: CaptureActionSource, done: () => void = () => {}): Promise<void> {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) throw new Error("The linked objective is unavailable.");
    const taskId = this.resolveVoiceObjective(file);
    if (!taskId) throw new Error("This link is not an objective note.");
    const link = captureActionLink(source);
    const key = source.blockId;
    const verify = () => {
      const task = this.workspaceService.getById(taskId);
      if (task.taskFile !== file || task.taskFile.path !== path || !canEditAppObjective(task) || task.record.status === "completed") {
        throw new Error("The linked objective moved, closed or is read-only.");
      }
      if (task.record.subtasks.some(action => hasCaptureActionLink(action.notes, source.blockId))) {
        throw new Error("This capture already has an action on this objective.");
      }
    };
    verify();
    if (!await source.validate()) throw new Error("The original bullet or objective link changed. Refresh the captures and try again.");
    verify();
    new SubtaskEditModal(this.app, null, async (title, due, notes, status) => {
      if (this.captureActionWrites.has(key)) throw new Error("An action from this capture is already being saved.");
      this.captureActionWrites.add(key);
      try {
        verify();
        if (!await source.validate()) throw new Error("The original bullet or objective link changed. Refresh the captures and try again.");
        verify();
        await this.workspaceService.saveCapturedAction(taskId,path,source,{title,due,status,notes},null);
        this.refreshDashboard(); done(); new Notice("Action added. Original capture unchanged.");
      } finally { this.captureActionWrites.delete(key); }
    }, undefined, { title: source.title, source: link }).open();
  }

  async captureActionV2(path:string,source:CaptureActionSource):Promise<CaptureActionSnapshot|null> {
    const file=this.app.vault.getAbstractFileByPath(path);
    const id=file instanceof TFile ? this.resolveVoiceObjective(file) : undefined;
    if(!id || !canEditAppObjective(this.workspaceService.getById(id))) throw Error("The linked objective is unavailable or read-only.");
    return this.workspaceService.readCapturedAction(id,path,source);
  }

  async saveCaptureActionV2(path:string,source:CaptureActionSource,patch:CaptureActionPatch,expected:CaptureActionSnapshot|null):Promise<CaptureActionSnapshot> {
    captureActionLink(source);
    const file=this.app.vault.getAbstractFileByPath(path);
    const id=file instanceof TFile ? this.resolveVoiceObjective(file) : undefined;
    if(!id || !canEditAppObjective(this.workspaceService.getById(id))) throw Error("The linked objective is unavailable or read-only.");
    const key=source.blockId;
    if(this.captureActionWrites.has(key)) throw Error("An action from this capture is already being saved.");
    this.captureActionWrites.add(key);
    try{
      const result=await this.workspaceService.saveCapturedAction(id,path,source,patch,expected);
      this.refreshDashboard();
      return result;
    }finally{this.captureActionWrites.delete(key);}
  }

  capturePeopleV1():string[]{ return this.workspaceService.peopleNames(); }

  relatedActionsV1(notePath:string):CaptureActionSnapshot[]{
    const file=this.app.vault.getAbstractFileByPath(notePath);
    if(!(file instanceof TFile) || file.path!==notePath || file.extension!=="md") return [];
    const objective=this.resolveVoiceObjective(file);
    const tasks=this.workspaceService.list().filter(t=>isOpenObjective(t.record) && !t.archived);
    if(objective) return tasks.filter(t=>t.record.task_id===objective && t.taskFile===file).flatMap(t=>t.record.subtasks.filter(isOpenAction).map(a=>actionSnapshot(t.taskFile.path,t.record.task_id,a)));
    // Person records must be actual unique notes under People, with exact roster identity.
    if(!notePath.startsWith("05 People/") || notePath.startsWith("05 People/Agenda Items/"))return [];
    const key=personKey(file.basename);
    const roster=this.workspaceService.peopleNames().filter(name=>personKey(name)===key);
    if(roster.length!==1 || this.app.vault.getMarkdownFiles().filter(f=>f.path.startsWith("05 People/") && !f.path.startsWith("05 People/Agenda Items/") && personKey(f.basename)===key).length!==1)return [];
    return tasks.flatMap(t=>t.record.subtasks.filter(a=>isOpenAction(a)&&(a.people||[]).some(name=>personKey(name)===key)).map(a=>actionSnapshot(t.taskFile.path,t.record.task_id,a)));
  }

  openCaptureActionV1(taskId:string,actionId:string):void {
    const task=this.workspaceService.getById(taskId);
    if(task.record.subtasks.filter(a=>a.id===actionId).length!==1)throw Error("The action moved or no longer exists.");
    new ActionWorkspaceModal(this.app,this,taskId,task.taskFile.path,actionId).open();
  }

  async openWeeklyPlannerV1():Promise<void>{
    let leaf=this.app.workspace.getLeavesOfType(WEEKLY_PLANNER_VIEW)[0];
    if(!leaf){leaf=this.app.workspace.getLeaf("tab");await leaf.setViewState({type:WEEKLY_PLANNER_VIEW,active:true});}
    await this.app.workspace.revealLeaf(leaf);
  }

  /** Read-only navigation bridge for the global Talk to Vault plugin. */
  resolveVoiceObjective(file: TFile): string | undefined {
    // Only the authoritative objective note routes to a card. Updates, files and
    // similarly named notes continue to use their own native views.
    const candidate = this.workspaceService.resolveFromFile(file);
    if (!candidate || candidate.taskFile !== file) return;
    return this.workspaceService.getById(candidate.record.task_id).taskFile === file
      ? candidate.record.task_id : undefined;
  }

  async showVoiceObjective(leaf: WorkspaceLeaf, id: string, expectedFile: TFile): Promise<void> {
    if (this.workspaceService.getById(id).taskFile !== expectedFile) {
      throw new Error("The objective changed; search again.");
    }
    await leaf.setViewState({ type: OBJECTIVE_CARD_VIEW, active: false, state: { objectiveId: id } });
    if (leaf.view.getViewType() !== OBJECTIVE_CARD_VIEW || leaf.view.getState().objectiveId !== id) {
      throw new Error("The objective card could not be opened.");
    }
  }

  async openTask(taskId: string): Promise<void> {
    const task = this.workspaceService.getById(taskId);
    await this.app.workspace.getLeaf("tab").openFile(task.taskFile, { active: true });
  }

  async openTaskUpdates(taskId: string): Promise<void> {
    const task = this.workspaceService.getById(taskId);
    if (!task.updatesFile) {
      new Notice(`No update log exists for ${task.record.title}.`);
      return;
    }
    await this.app.workspace.getLeaf("tab").openFile(task.updatesFile);
  }

  openTaskFileModal(taskId: string, done?: () => void): void {
    const task = this.workspaceService.getById(taskId);
    new TaskFileModal(
      this.app,
      task.record.title,
      async (title, body) => {
        const file = await this.workspaceService.createRelatedNote(taskId, title, body);
        await this.app.workspace.getLeaf("tab").openFile(file);
        new Notice(`Note added to ${task.record.title}.`);
        this.refreshDashboard(); done?.();
      },
      async (files) => {
        const created = await this.workspaceService.importRelatedFiles(taskId, files);
        new Notice(`${created.length} ${created.length === 1 ? "file" : "files"} added to ${task.record.title}.`);
        this.refreshDashboard(); done?.();
      }
    ).open();
  }

  async openRelatedFile(taskId: string, path: string): Promise<void> {
    const task = this.workspaceService.getById(taskId);
    const file = task.relatedFiles.find((related) => related.file.path === path)?.file;
    if (!file) {
      new Notice("That related file is no longer available.");
      return;
    }
    await this.app.workspace.getLeaf("tab").openFile(file);
  }

  async openTaskFolder(taskId: string): Promise<void> {
    const task = this.workspaceService.getById(taskId);
    const destination = this.workspaceService.copyFolderForTask(taskId);
    const entries: TaskFolderEntry[] = [
      { file: task.taskFile, description: "Canonical objective record", icon: "list-checks" }
    ];
    if (task.updatesFile) {
      entries.push({ file: task.updatesFile, description: "Complete chronological update log", icon: "history" });
    }
    entries.push(...task.relatedFiles.map((related) => ({
      file: related.file,
      description: related.file.path.slice(task.folderPath.length + 1),
      icon: related.kind === "image"
        ? "image"
        : related.kind === "note"
          ? "notebook-pen"
          : related.kind === "pdf"
            ? "file-text"
            : "file"
    })));
    new TaskFolderModal(
      this.app,
      task.record.title,
      destination.folderPath,
      entries,
      async (file) => this.app.workspace.getLeaf("tab").openFile(file)
    ).open();
  }

  async openTaskFileLocation(taskId: string): Promise<void> {
    if (!Platform.isDesktopApp) {
      new Notice("Opening objective file locations is only available in the desktop app.");
      return;
    }

    try {
      const task = this.workspaceService.getById(taskId);
      const destination = await this.workspaceService.ensureFilesFolderForTask(taskId);
      const adapter = this.app.vault.adapter as typeof this.app.vault.adapter & {
        getFullPath?: (path: string) => string;
      };
      const fullPath = adapter.getFullPath?.(destination.folderPath);
      if (!fullPath) {
        new Notice("Full system paths are not available in this Obsidian environment.");
        return;
      }

      const shell = getElectronShell();
      if (!shell) {
        new Notice("Finder access is not available in this Obsidian environment.");
        return;
      }

      const error = await shell.openPath(fullPath);
      if (error) {
        new Notice(`Could not open file location: ${error}`);
        return;
      }

      new Notice(`Opened file location for ${task.record.title}.`);
    } catch (error) {
      console.error("[FJG Objective Manager] Could not open objective file location", error);
      new Notice(`Could not open file location: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  browseTaskFiles(taskId: string): void {
    const task = this.workspaceService.getById(taskId);
    const { folderPath } = this.workspaceService.copyFolderForTask(taskId);
    // Split layouts can use a shared Files collection; never browse the shared workspace.
    const dedicatedWorkspace = task.relocatedBundle || task.legacyWorkspace ? task.folderPath : "";
    new ObjectiveFilesBrowser(this.app, task.record.title, folderPath, dedicatedWorkspace).open();
  }

  async showTaskFileLocationInFileFocus(taskId: string): Promise<void> {
    try {
      const task = this.workspaceService.getById(taskId);
      const navigatorName = await revealInFileFocus(
        (this.app as typeof this.app & {
          plugins?: { getPlugin?: (id: string) => unknown };
        }).plugins,
        async () => (await this.workspaceService.ensureFilesFolderForTask(taskId)).folderPath,
        Platform.isMobile
      );

      if (!navigatorName) {
        new Notice(Platform.isMobile
          ? "Enable or update FJG File Focus Duo or FJG File Focus to reveal objective file locations in Obsidian."
          : "Enable or update FJG File Focus to reveal objective file locations in Obsidian.");
        return;
      }

      new Notice(`Shown in ${navigatorName}: ${task.record.title}.`);
    } catch (error) {
      console.error("[FJG Objective Manager] Could not reveal objective file location in FJG File Focus", error);
      new Notice(`Could not show file location in FJG File Focus: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  async copyTaskFolderPath(taskId: string, options?: { createMissing: false }): Promise<void> {
    try {
      const destination = options?.createMissing === false ? this.workspaceService.copyFolderForTask(taskId)
        : await this.workspaceService.ensureFilesFolderForTask(taskId);
      const path = taskFolderClipboardPath(destination.folderPath);
      await navigator.clipboard.writeText(path);
      new Notice(`${destination.legacy ? "Legacy objective attachments" : "Objective attachments"} folder copied: ${path}`);
    } catch (error) {
      console.error("[FJG Objective Manager] Could not copy objective folder path", error);
      new Notice("Could not copy the objective attachments folder path.");
    }
  }

  private async handleClipperPayload(encoded: string): Promise<void> {
    try {
      if (!encoded) throw new Error("Missing objective clipper payload.");
      const payload = decodeProtocolPayload(encoded);
      if (this.settings.processedRequestIds.includes(payload.request_id)) {
        new Notice("This objective clipper request was already processed.");
        return;
      }
      if (payload.action === "create-tasks") {
        const created = [];
        for (const item of payload.items) {
          created.push(await this.workspaceService.createFromClip(item, payload.request_id, payload.created_at));
        }
        await this.recordRequest(payload.request_id);
        new Notice(`Created ${created.length} objective workspace${created.length === 1 ? "" : "s"}: ${created.map((task) => task.record.title).join(", ")}`);
      } else {
        const task = this.workspaceService.findByIdOrQuery(payload.task_id, payload.task_query);
        await this.workspaceService.appendUpdate(task.record.task_id, {
          actor: "Browser clipper",
          type: "update",
          text: payload.update_text,
          source: payload.source,
          createdAt: payload.created_at,
          requestId: payload.request_id
        });
        await this.recordRequest(payload.request_id);
        new Notice(`Objective update added: ${task.record.title}`);
      }
      this.refreshDashboard();
    } catch (error) {
      console.error("[FJG Objective Manager] Clipper request failed", error);
      new Notice(`Objective clip failed: ${error instanceof Error ? error.message : String(error)}`, 10000);
    }
  }

  private async recordRequest(requestId: string): Promise<void> {
    this.settings.processedRequestIds = [...this.settings.processedRequestIds, requestId].slice(-500);
    await this.saveSettings();
  }

  private async restoreOpenAiApiKey(): Promise<boolean> {
    if (this.settings.openAiApiKey.trim()) return false;
    const legacyDataPath = normalizePath(
      `${this.app.vault.configDir}/plugins/task-capture/data.json`
    );
    try {
      if (!(await this.app.vault.adapter.exists(legacyDataPath))) return false;
      const legacyData = JSON.parse(
        await this.app.vault.adapter.read(legacyDataPath)
      ) as unknown;
      const key = legacyOpenAiApiKey(legacyData);
      if (!key) return false;
      this.settings.openAiApiKey = key;
      return true;
    } catch (error) {
      console.warn(
        "[FJG Objective Manager] Could not read legacy Task Capture settings.",
        error
      );
      return false;
    }
  }

  private recoverMissedAdvancedUriLaunch(): void {
    const advancedUri = (this.app as any).plugins?.getPlugin?.("obsidian-advanced-uri");
    if (advancedUri?.lastParameters?.commandid === `${this.manifest.id}:quick-capture`) {
      window.setTimeout(() => this.openQuickCaptureModal(), 250);
    }
  }

  private async finishStartupAfterLayoutReady(): Promise<void> {
    try {
      // Obsidian may call plugin onload before its vault file cache is complete.
      // Refreshing again here ensures existing task workspaces can be renamed
      // without losing them from the dashboard during startup.
      await this.workspaceService.refresh();
      await this.workspaceService.normalizeVisibleFolderNames();
      await this.processGmailTaskIntake();
      this.refreshDashboard();
      this.recoverMissedAdvancedUriLaunch();
    } catch (error) {
      console.error("[FJG Objective Manager] Post-layout startup failed", error);
      new Notice(`Objective workspaces could not finish loading: ${error instanceof Error ? error.message : String(error)}`, 10000);
    }
  }

  private async validateWorkspaces(): Promise<void> {
    const issues = await this.workspaceService.validateAll();
    if (!issues.length) {
      new Notice(`All ${this.workspaceService.list({ includeArchived: true }).length} objective workspaces are valid.`);
      return;
    }
    console.warn("[FJG Objective Manager] Validation issues", issues);
    new Notice(`${issues.length} objective workspace${issues.length === 1 ? "" : "s"} need attention. See Developer Console.`, 10000);
  }

  private previewTaskArtifactMigration(): void {
    const preview = this.workspaceService.previewTaskArtifactMigration();
    const eligible = preview.filter((item) => item.eligible);
    console.info("[FJG Objective Manager] Objective artifact migration preview", preview);
    new Notice(`${eligible.length} objective ${eligible.length === 1 ? "workspace is" : "workspaces are"} ready for objective-folder migration. No files were changed.`, 8000);
  }

  private async migrateTaskArtifacts(): Promise<void> {
    const preview = this.workspaceService.previewTaskArtifactMigration();
    const eligible = preview.filter((item) => item.eligible);
    if (!eligible.length) {
      new Notice("No objective workspaces need objective-folder migration.");
      return;
    }
    const result = await this.workspaceService.migrateTaskArtifacts();
    console.info("[FJG Objective Manager] Objective artifact migration result", result);
    this.refreshDashboard();
    new Notice(
      `Migrated ${result.migrated} objective ${result.migrated === 1 ? "workspace" : "workspaces"}; `
      + `${result.attachmentMoves} attachment ${result.attachmentMoves === 1 ? "moved" : "moved"}; `
      + `${result.skippedShared.length} shared file ${result.skippedShared.length === 1 ? "skipped" : "skipped"}; `
      + `${result.errors.length} ${result.errors.length === 1 ? "error" : "errors"}.`,
      12000
    );
  }

  private previewReadableTaskFolders(): void {
    const preview = this.workspaceService.previewTaskArtifactFolderRename();
    const eligible = preview.filter((item) => item.eligible);
    console.info("[FJG Objective Manager] Readable objective folder rename preview", preview);
    new Notice(`${eligible.length} objective ${eligible.length === 1 ? "folder is" : "folders are"} ready for readable-title rename. No files were changed.`, 8000);
  }

  private async renameReadableTaskFolders(): Promise<void> {
    const preview = this.workspaceService.previewTaskArtifactFolderRename();
    if (!preview.some((item) => item.eligible)) {
      new Notice("No objective folders need readable-title renaming.");
      return;
    }
    const result = await this.workspaceService.renameTaskArtifactFolders();
    console.info("[FJG Objective Manager] Readable objective folder rename result", result);
    this.refreshDashboard();
    new Notice(`Renamed ${result.renamed} objective folders; ${result.skipped} skipped; ${result.errors.length} errors.`, 12000);
  }

  private scheduleRefresh(): void {
    if (this.refreshTimer !== null) window.clearTimeout(this.refreshTimer);
    this.refreshTimer = window.setTimeout(async () => {
      await this.workspaceService.refresh();
      this.refreshDashboard();
    }, 300);
  }

  private scheduleGmailTaskIntake(file?: TAbstractFile): void {
    if (!this.settings.gmailTaskIntakeEnabled) return;
    if (file) {
      if (!(file instanceof TFile) || file.extension !== "md") return;
      const root = normalizePath(this.settings.gmailTaskIntakeRoot);
      if (file.parent?.path !== root) return;
    }
    if (this.gmailIntakeTimer !== null) window.clearTimeout(this.gmailIntakeTimer);
    this.gmailIntakeTimer = window.setTimeout(() => {
      this.gmailIntakeTimer = null;
      void this.processGmailTaskIntake();
    }, 500);
  }

  openObjectiveChat(id: string, observedPath: string, host?: HTMLElement, actionId?: string, onOpenSource?: () => void): void {
    try {
      const task = this.workspaceService.getById(id);
      if (task.taskFile.path !== observedPath) throw new Error("This objective moved. Reopen it before starting chat.");
      const matching = actionId ? task.record.subtasks.filter(item => item.id === actionId) : [];
      if (actionId && matching.length !== 1) throw Error("This action is no longer available.");
      this.openLiveVoice(undefined, { id, observedPath, actionId, title: matching[0]?.title ?? task.record.title }, host, onOpenSource);
    } catch (error) {
      new Notice(error instanceof Error ? error.message : "Could not open this objective chat.");
    }
  }

  releaseObjectiveChatHost(host: HTMLElement): void { this.liveVoiceModal?.releaseObjectiveHost(host); }

  openLiveVoice(context?: () => string, scope?: LiveObjectiveScope, host?: HTMLElement, onOpenSource?: () => void): void {
    if (this.liveVoiceModal) {
      if (!this.liveVoiceModal.matchesObjective(scope)) {
        new Notice("Close the current Talk to Vault conversation before switching what you’re chatting with.");
      }
      this.liveVoiceModal.restore();
      return;
    }
    const describe = () => JSON.stringify({
      local_date: new Date().toLocaleDateString("en-CA"),
      time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      ...(scope
        ? { dashboard: scope.actionId ? "One selected action, not its parent or siblings, and its exclusively owned files; read-only. The tools have objective in their names but only return this action." : "One selected objective and its owned files; read-only." }
        : { dashboard: context?.() || "All objectives; no specific objective selected.",
            active_objectives: this.workspaceService.list().length })
    });
    this.liveVoiceModal = new LiveVoiceModal(this.app, this, describe, () => { this.liveVoiceModal = null; },
      scope ? { objective: scope, workspace: this.objectiveFilesWorkspace, host, onOpenSource } : undefined);
    this.liveVoiceModal.open();
  }

  refreshDashboard(): void {
    for(const leaf of this.app.workspace.getLeavesOfType(WEEKLY_PLANNER_VIEW)) if(leaf.view instanceof WeeklyPlannerView)leaf.view.render();
    for (const leaf of this.app.workspace.getLeavesOfType(OBJECTIVE_CARD_VIEW)) {
      if (leaf.view instanceof ObjectiveCardView) leaf.view.refresh();
    }
    for (const leaf of this.app.workspace.getLeavesOfType(TASK_DASHBOARD_VIEW)) {
      const view = leaf.view;
      if (view instanceof TaskDashboardView) view.render();
    }
    for (const leaf of this.app.workspace.getLeavesOfType(OBJECTIVES_APP_VIEW)) {
      if (leaf.view instanceof ObjectivesAppView) leaf.view.render();
    }
  }

  private clearArchivedProjectSelections(projectName: string): void {
    for (const leaf of this.app.workspace.getLeavesOfType(TASK_DASHBOARD_VIEW)) {
      const view = leaf.view;
      if (view instanceof TaskDashboardView) view.clearArchivedProjectSelection(projectName);
    }
  }
}

interface ElectronShell {
  openPath: (fullPath: string) => Promise<string>;
}

interface ElectronClipboard {
  readText(): string;
  writeText(text: string): void;
}

function getElectronShell(): ElectronShell | null {
  try {
    const electronRequire = (window as any).require || (globalThis as any).require;
    return typeof electronRequire === "function" ? electronRequire("electron")?.shell || null : null;
  } catch {
    return null;
  }
}

function getElectronClipboard(): ElectronClipboard | null {
  try {
    const electronRequire = (window as any).require || (globalThis as any).require;
    return typeof electronRequire === "function" ? electronRequire("electron")?.clipboard || null : null;
  } catch {
    return null;
  }
}
