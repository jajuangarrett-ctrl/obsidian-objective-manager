import { App, Modal, Notice, Platform, setIcon } from "obsidian";
import { statusLabel, TASK_STATUSES, type TaskSubtask } from "@fjg/task-core";
import type FjgTaskManagerPlugin from "../main";
import type { IndexedTask } from "./workspace-service";
import { TaskFileModal } from "./modals";
import { PromoteSubtaskModal, SubtaskVaultFileModal } from "./subtask-modals";
import { renderObjectiveFilesDisclosure } from "./objective-file-review-ui";
import { revealInFileFocus } from "./file-focus-integration";
import { taskFolderClipboardPath } from "./task-folder-path";

export function renderActionWorkspaceButton(parent: HTMLElement, task: IndexedTask, action: TaskSubtask, plugin: FjgTaskManagerPlugin, home: boolean | "title" = false): HTMLButtonElement {
  const isTitle = home === "title";
  const open = parent.createEl("button", { text: home ? "" : "Action details",
    cls: isTitle ? "fjg-focus-action-title" : "fjg-action-workspace-open",
    attr: { type: "button", "aria-label": isTitle ? `Open action: ${action.title}` : `Open action details for ${action.title}`, title: "Action details" } });
  if (isTitle) open.createSpan({ text: action.title, cls: "fjg-focus-action-name" });
  else if (home) setIcon(open, "ellipsis");
  open.addEventListener("click", () => new ActionWorkspaceModal(plugin.app, plugin, task.record.task_id, task.taskFile.path, action.id).open());
  return open;
}

export function renderActionPeopleButton(parent: HTMLElement, task: IndexedTask, action: TaskSubtask,
  plugin: FjgTaskManagerPlugin, done?:()=>void): HTMLButtonElement {
  const label = (names?: string[]) => `People: ${(names || []).join(", ") || "None"}`;
  const button=parent.createEl("button",{text:label(action.people),cls:"fjg-action-people",
    attr:{type:"button", "aria-label":`Assign People for action: ${action.title}`,title:label(action.people)}});
  button.disabled=task.archived || ["completed","archived"].includes(task.record.status) || Boolean(task.record.converted_to) || action.status==="archived";
  button.addEventListener("click",()=>plugin.openActionPeoplePicker(task.record.task_id,task.taskFile.path,action.id,()=>{
    const fresh=plugin.workspaceService.getById(task.record.task_id).record.subtasks.find(item=>item.id===action.id);
    if (fresh) {button.textContent=label(fresh.people);button.title=label(fresh.people);}
    done?.();
  }));
  return button;
}

export class ActionWorkspaceModal extends Modal {
  private closed = false;
  private saving = false;
  constructor(app: App, private plugin: FjgTaskManagerPlugin, private parentId: string, private observedPath: string, private actionId: string, private readonly onClosed?: () => void) { super(app); }

  onOpen(): void {
    this.modalEl.addClass("fjg-action-workspace", "fjg-objective-workspace-shell");
    this.render();
  }

  onClose(): void {
    this.closed = true;
    this.plugin.releaseObjectiveChatHost(this.modalEl);
    this.contentEl.empty();
    this.onClosed?.();
  }

  private current(edit = false) {
    if (this.closed) throw Error("The action details are closed.");
    const task = this.plugin.workspaceService.getById(this.parentId);
    const matches = task.record.subtasks.filter(item => item.id === this.actionId);
    if (task.taskFile.path !== this.observedPath || matches.length !== 1) throw Error("This action moved or changed. Reopen it to continue.");
    const action = matches[0];
    if (edit && (task.archived || task.record.status === "completed" || task.record.converted_to)) throw Error("Reopen the parent objective to change this action.");
    return { task, action };
  }

  private async run(work: () => Promise<unknown>, rerender = false): Promise<void> {
    if (this.saving) return;
    this.saving = true;
    try {
      await work();
      if (rerender && !this.closed) {
        this.plugin.refreshDashboard();
        this.render();
      }
    } catch (error) { new Notice(error instanceof Error ? error.message : String(error)); }
    finally { this.saving = false; }
  }

  private render(): void {
    this.contentEl.empty();
    let selected;
    try { selected = this.current(); }
    catch (error) { this.contentEl.createEl("p", { text: String(error) }); return; }
    const { task, action } = selected;
    const service = this.plugin.workspaceService;
    const locked = task.archived || task.record.status === "completed" || Boolean(task.record.converted_to);
    const target = { id: this.parentId, observedPath: this.observedPath, actionId: this.actionId };
    this.setTitle(action.title);
    const body = this.contentEl.createDiv({ cls: "fjg-action-workspace-body" });
    body.createEl("p", { cls: "fjg-task-static-meta", text: `Action in ${task.record.title}${locked ? " · Read-only" : ""}` });
    const button = (parent: HTMLElement, name: string, onClick: () => void) => {
      const b = parent.createEl("button", { text: name, attr: { type: "button" } });
      b.addEventListener("click", onClick);
      return b;
    };
    const fields = body.createEl("form", { cls: "fjg-action-workspace-fields" });
    const label = (name: string) => {
      const el = fields.createEl("label");
      el.createSpan({ text: name });
      return el;
    };
    const title = label("Title").createEl("input", { type: "text", attr: { required: "", autocapitalize: "none" } });
    title.value = action.title;
    const status = label("Status").createEl("select");
    for (const value of TASK_STATUSES) status.createEl("option", { value, text: statusLabel(value) });
    status.value = action.status;
    const when = label("When to work on it").createEl("input", { type: "date" }); when.value = action.scheduled_for ?? "";
    const due = label("Deadline").createEl("input", { type: "date" }); due.value = action.due;
    const estimate=label("Estimated minutes").createEl("input",{type:"number",attr:{min:"1",max:"1440",step:"1",placeholder:"Optional"}}); estimate.value=action.estimated_minutes===undefined?"":String(action.estimated_minutes);
    const owner = label("Delegated to").createEl("input", { type: "text", attr: { maxlength: "200", autocapitalize: "none" } }); owner.value = action.delegated_to ?? "";
    const peopleField=fields.createDiv({cls:"fjg-action-people-field"});
    peopleField.createEl("span",{text:"People"});
    renderActionPeopleButton(peopleField,task,action,this.plugin);
    const notes = label("Notes").createEl("textarea", { attr: { rows: "3", autocapitalize: "none" } }); notes.value = action.notes;
    for (const field of [title, status, when, due, owner, notes, estimate]) field.disabled = locked;
    if (!locked) {
      fields.createEl("button", { text: "Save action", cls: "mod-cta", attr: { type: "submit" } });
      fields.addEventListener("submit", event => {
        event.preventDefault();
        void this.run(async () => {
          this.current(true);
          await service.patchActionDetails(target, action, { title: title.value, status: status.value as TaskSubtask["status"],
            scheduled_for: when.value, due: due.value, delegated_to: owner.value, notes: notes.value, estimated_minutes:estimate.value===""?undefined:Number(estimate.value) });
          new Notice("Action saved.");
        }, true);
      });
    }

    const tools = body.createEl("details", { cls: "fjg-action-workspace-more" });
    tools.createEl("summary", { text: "More action options" });
    const controls = tools.createDiv({ cls: "fjg-task-controls" });
    const folder = (edit: boolean) => {
      const fresh = this.current(edit).action;
      return fresh.attachment_folder ? Promise.resolve(service.subtaskFolder(this.parentId, this.actionId))
        : edit ? service.ensureSubtaskFolder(this.parentId, this.actionId) : Promise.reject(Error("No action folder has been assigned."));
    };
    button(controls, "Copy folder path", () => void this.run(async () => {
      await navigator.clipboard.writeText(taskFolderClipboardPath(await folder(false)));
      new Notice("Action folder path copied.");
    }));
    button(controls, "Show in Files", () => void this.run(async () => {
      const name = await revealInFileFocus((this.app as App & { plugins?: { getPlugin?: (id: string) => unknown } }).plugins, () => folder(false), Platform.isMobile);
      if (!name) throw Error("Enable FJG File Focus or FJG File Focus Duo to reveal this action folder.");
    }));
    if (!locked) {
      button(controls, "Attach file", () => new TaskFileModal(this.app, action.title, async (name, text) => {
        this.current(true);
        const file = await service.addSubtaskNote(this.parentId, this.actionId, name, text);
        await this.app.workspace.getLeaf("tab").openFile(file, { active: true });
        if (!this.closed) { this.plugin.refreshDashboard(); this.render(); }
      }, async files => {
        this.current(true);
        await service.importSubtaskFiles(this.parentId, this.actionId, files);
        if (!this.closed) { this.plugin.refreshDashboard(); this.render(); }
      }, "action").open());
      button(controls, "From vault", () => new SubtaskVaultFileModal(this.app, async file => {
        this.current(true);
        await service.copyVaultFileToSubtask(this.parentId, this.actionId, file);
        if (!this.closed) { this.plugin.refreshDashboard(); this.render(); }
      }).open());
      if (action.status !== "archived") button(controls, "Promote to objective", () => new PromoteSubtaskModal(this.app, action.title, async () => {
        this.current(true);
        await service.promoteSubtask(this.parentId, this.actionId);
        this.close(); this.plugin.refreshDashboard();
      }).open());
    }

    let files: ReturnType<typeof service.subtaskFiles> = [];
    try { files = service.subtaskFiles(this.parentId, this.actionId); }
    catch { body.createEl("p", { text: "Could not verify this action’s file folder." }); }
    renderObjectiveFilesDisclosure(body, {
      count: files.length, scope: "action",
      openReview: mode => this.plugin.openObjectiveFileReview(this.parentId, this.observedPath, mode, this.actionId),
      openChat: () => this.plugin.openObjectiveChat(this.parentId, this.observedPath, this.modalEl, this.actionId, () => this.close()),
    }, section => {
      if (!files.length) section.createEl("p", { text: "No action files yet." });
      for (const file of files) button(section, file.name, () => void this.run(async () => {
        this.current();
        const fresh = service.subtaskFiles(this.parentId, this.actionId).find(candidate => candidate.path === file.path);
        if (!fresh) throw Error("This file is no longer attached to the action.");
        await this.app.workspace.getLeaf("tab").openFile(fresh, { active: true });
        this.close();
      }));
    });
    const updates = body.createEl("details", { cls: "fjg-action-workspace-more" });
    updates.createEl("summary", { text: "Updates" });
    if (action.history) updates.createEl("pre", { cls: "fjg-subtask-notes", text: action.history });
    else updates.createEl("p", { text: "No updates yet." });
    if (!locked) {
      const update = updates.createEl("textarea", { attr: { "aria-label": "New action update", rows: "3", maxlength: "8000" } });
      button(updates, "Add update", () => void this.run(async () => {
        this.current(true);
        await service.appendActionUpdate(target, update.value);
        new Notice("Action update saved.");
      }, true));
    }
  }
}
