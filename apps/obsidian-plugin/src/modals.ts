import { CaptureVoice, captureKey, settingFields } from "./capture-live/panel";
import { App, Modal, Notice, setIcon, Setting, TFile } from "obsidian";
import { statusLabel, TASK_STATUSES, TaskStatus } from "@fjg/task-core";
import type { CatalogTask } from "@fjg/task-protocol";
import {
  filterProjectPickerOptions,
  normalizeProjectPickerText,
  projectPickerCreationError
} from "./project-picker-model";
import { filterTaskUpdateOptions } from "./task-update-capture-model";

export interface CreateTaskFormValue {
  title: string;
  details: string;
  status: TaskStatus;
  people?: string[];
  project: string;
  due: string;
  delegatedTo: string;
}

export interface CreateProjectFormValue {
  name: string;
  description: string;
}

export interface DashboardProjectPickerOption {
  key: string;
  name: string;
}

export class ArchiveTaskModal extends Modal {
  constructor(
    app: App,
    private readonly taskTitle: string,
    private readonly submit: () => Promise<void>
  ) {
    super(app);
  }

  onOpen(): void {
    this.modalEl.addClass("fjg-archive-task-modal");
    this.setTitle("Are you sure?");
    this.contentEl.createEl("p", {
      text: `Complete ${this.taskTitle}?`
    });
    this.contentEl.createEl("p", {
      text: "The objective will be marked Completed. Its folders and files stay in place. You can reopen it later.",
      cls: "setting-item-description"
    });
    new Setting(this.contentEl)
      .addButton((button) => button
        .setButtonText("No")
        .onClick(() => this.close()))
      .addButton((button) => button
        .setButtonText("Yes")
        .setWarning()
        .onClick(async () => {
          button.setDisabled(true);
          try {
            await this.submit();
            this.close();
          } catch (error) {
            new Notice(error instanceof Error ? error.message : String(error), 8000);
          } finally {
            button.setDisabled(false);
          }
        }));
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

export class TaskDueDateModal extends Modal {
  private saving = false;

  constructor(
    app: App,
    private readonly taskTitle: string,
    private readonly currentDate: string,
    private readonly submit: (date: string) => Promise<void>,
    private readonly dateLabel: "Due date" | "When date" = "Due date"
  ) {
    super(app);
  }

  onOpen(): void {
    this.modalEl.addClass("fjg-task-due-date-modal");
    this.setTitle(`${this.dateLabel}: ${this.taskTitle}`);
    this.contentEl.createEl("p", {
      text: this.dateLabel === "When date"
        ? "Choose when to work on this objective. This does not change its due date."
        : "Choose a due date for this objective, or clear the current date.",
      cls: "fjg-task-due-date-intro"
    });

    let input!: HTMLInputElement;
    new Setting(this.contentEl)
      .setName(this.dateLabel)
      .addText((text) => {
        input = text.inputEl;
        text.inputEl.type = "date";
        text.inputEl.value = this.currentDate;
        text.inputEl.setAttribute("aria-label", `${this.dateLabel} for ${this.taskTitle}`);
      });

    const persist = async (clear = false): Promise<void> => {
      if (this.saving) return;
      if (!clear && !input.checkValidity()) {
        input.reportValidity();
        return;
      }
      this.saving = true;
      const controls = this.contentEl.querySelectorAll<HTMLButtonElement>("button");
      controls.forEach(button => button.disabled = true);
      try {
        // iOS can show the new native date before Obsidian's text change callback fires.
        await this.submit(clear ? "" : input.value);
        this.close();
      } catch (error) {
        new Notice(error instanceof Error ? error.message : String(error), 8000);
      } finally {
        this.saving = false;
        controls.forEach(button => button.disabled = false);
      }
    };
    const actions = new Setting(this.contentEl)
      .addButton((button) => button
        .setButtonText("Cancel").onClick(() => this.close()));
    if (this.currentDate) {
      actions.addButton((button) => button
        .setButtonText(this.dateLabel === "When date" ? "Clear When date" : "Clear due date").setWarning().onClick(() => persist(true)));
    }
    actions.addButton((button) => button
      .setButtonText("Save").setCta().onClick(() => persist()));
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

/** Search-only picker for dashboard scope; it deliberately cannot create projects. */
export class DashboardProjectPickerModal extends Modal {
  private query = "";

  constructor(
    app: App,
    private readonly currentProject: string,
    private readonly options: readonly DashboardProjectPickerOption[],
    private readonly selectProject: (projectKey: string) => void
  ) {
    super(app);
  }

  onOpen(): void {
    this.modalEl.addClass("fjg-task-project-picker-modal");
    this.setTitle("Filter objectives by objective tag");
    this.render();
  }

  onClose(): void {
    this.contentEl.empty();
  }

  private render(): void {
    this.contentEl.empty();
    this.contentEl.createEl("p", {
      text: "Search objective tags to scope the current objective view. Your current view and objective search stay in place.",
      cls: "fjg-project-picker-intro"
    });
    const search = this.contentEl.createEl("input", {
      type: "search",
      cls: "fjg-project-picker-search",
      attr: { autocapitalize: "none", placeholder: "Search objective tags", "aria-label": "Search dashboard objective tags" }
    });
    search.value = this.query;
    search.addEventListener("input", () => {
      this.query = search.value;
      this.render();
    });
    const choices = this.contentEl.createDiv({ cls: "fjg-project-picker-choices", attr: { role: "listbox", "aria-label": "Objective tags" } });
    const matches = this.options.filter((option) => normalizeProjectPickerText(option.name).includes(normalizeProjectPickerText(this.query)));
    if (!matches.length) {
      choices.createDiv({ cls: "fjg-project-picker-empty", text: "No objective tags match this search." });
    } else {
      for (const option of matches) {
        const selected = option.key === this.currentProject;
        const button = choices.createEl("button", {
          cls: `fjg-project-picker-option${selected ? " is-selected" : ""}`,
          text: option.name,
          attr: { type: "button", role: "option", "aria-selected": String(selected) }
        });
        button.addEventListener("click", () => {
          this.selectProject(option.key);
          this.close();
        });
      }
    }
    window.setTimeout(() => search.focus(), 0);
  }
}

export class TaskProjectPickerModal extends Modal {
  private query = "";
  private error = "";

  constructor(
    app: App,
    private readonly taskTitle: string,
    private readonly currentProject: string,
    private readonly projectNames: () => string[],
    private readonly assignProject: (projectName: string) => Promise<void>,
    private readonly createAndAssignProject: (projectName: string) => Promise<void>
  ) {
    super(app);
  }

  onOpen(): void {
    this.modalEl.addClass("fjg-task-project-picker-modal");
    this.setTitle(`Objective tag: ${this.taskTitle}`);
    this.render();
  }

  onClose(): void {
    this.contentEl.empty();
  }

  private render(): void {
    this.contentEl.empty();
    this.contentEl.createEl("p", {
      text: "Search an existing objective tag, choose No objective tag, or create a new tag. Objective tags never move the objective.",
      cls: "fjg-project-picker-intro"
    });
    const search = this.contentEl.createEl("input", {
      type: "search",
      cls: "fjg-project-picker-search",
      attr: { autocapitalize: "none", placeholder: "Search objective tags", "aria-label": "Search objective tags" }
    });
    search.value = this.query;
    search.addEventListener("input", () => {
      this.query = search.value;
      this.error = "";
      this.render();
    });
    if (this.error) this.contentEl.createDiv({ cls: "fjg-project-picker-error", text: this.error });

    const choices = this.contentEl.createDiv({ cls: "fjg-project-picker-choices" });
    this.projectButton(choices, "No objective tag", "", !this.currentProject);
    const options = filterProjectPickerOptions(this.projectNames(), this.query);
    if (!options.length) {
      choices.createDiv({ cls: "fjg-project-picker-empty", text: "No existing objective tags match this search." });
    } else {
      for (const project of options) this.projectButton(choices, project, project, project === this.currentProject);
    }

    const createName = this.query.replace(/\s+/g, " ").trim();
    if (createName) {
      const create = this.contentEl.createEl("button", {
        cls: "mod-cta fjg-project-picker-create",
        text: `Create objective tag “${createName}” and assign`,
        attr: { type: "button" }
      });
      create.addEventListener("click", async () => {
        const validationError = projectPickerCreationError(this.projectNames(), createName);
        if (validationError) {
          this.error = validationError;
          this.render();
          return;
        }
        create.disabled = true;
        try {
          await this.createAndAssignProject(createName);
          this.close();
        } catch (error) {
          this.error = error instanceof Error ? error.message : String(error);
          this.render();
        }
      });
    }
    window.setTimeout(() => search.focus(), 0);
  }

  private projectButton(parent: HTMLElement, label: string, value: string, selected: boolean): void {
    const button = parent.createEl("button", {
      cls: `fjg-project-picker-option${selected ? " is-selected" : ""}`,
      text: label,
      attr: { type: "button", "aria-pressed": String(selected) }
    });
    button.addEventListener("click", async () => {
      button.disabled = true;
      try {
        await this.assignProject(value);
        this.close();
      } catch (error) {
        this.error = error instanceof Error ? error.message : String(error);
        this.render();
      }
    });
  }
}

export class TaskRelocationModal extends Modal {
  private query = "";
  private selectedDestination = "";
  private error = "";
  private moving = false;

  constructor(
    app: App,
    private readonly taskTitle: string,
    private readonly currentLocation: string,
    private readonly destinations: readonly string[],
    private readonly submit: (destination: string) => Promise<void>,
    private readonly purpose: "move" | "capture" = "move"
  ) {
    super(app);
  }

  onOpen(): void {
    this.modalEl.addClass("fjg-task-project-picker-modal", "fjg-task-relocation-modal");
    this.setTitle(this.purpose === "capture" ? "Choose objective save folder" : `Move objective: ${this.taskTitle}`);
    this.render();
  }

  onClose(): void {
    this.contentEl.empty();
  }

  private render(): void {
    this.contentEl.empty();
    this.contentEl.createEl("p", {
      text: this.purpose === "capture"
        ? "Choose a folder inside 02 Programs or 03 Areas. The new objective, update log and attachment folder will be created together here when you save."
        : "Choose a folder inside 02 Programs or 03 Areas. The complete objective-named workspace, including user-created notes and subfolders inside it, will move together; sibling material stays in place, and status and objective tag stay unchanged.",
      cls: "fjg-project-picker-intro"
    });
    this.contentEl.createEl("p", {
      text: `${this.purpose === "capture" ? "Save location" : "Current location"}: ${this.currentLocation}`,
      cls: "setting-item-description"
    });
    const search = this.contentEl.createEl("input", {
      type: "search",
      cls: "fjg-project-picker-search",
      attr: { autocapitalize: "none", placeholder: "Search Programs and Areas", "aria-label": "Search objective destination folders" }
    });
    search.value = this.query;
    search.disabled = this.moving;
    search.addEventListener("input", () => {
      this.query = search.value;
      this.error = "";
      error.hidden = true;
      renderChoices();
    });
    const error = this.contentEl.createDiv({ cls: "fjg-project-picker-error", text: this.error });
    error.hidden = !this.error;

    const choices = this.contentEl.createDiv({
      cls: "fjg-project-picker-choices",
      attr: { role: "listbox", "aria-label": "Objective destination folders" }
    });
    const summary = this.contentEl.createDiv({
      cls: "fjg-relocation-selection",
      attr: { role: "status", "aria-atomic": "true" }
    });
    let setConfirmDisabled: (disabled: boolean) => void = () => {};
    const rows: Array<{ path: string; button: HTMLButtonElement; marker: HTMLElement }> = [];
    const updateSelection = () => {
      for (const { path, button, marker } of rows) {
        const selected = path === this.selectedDestination;
        button.setAttribute("aria-selected", String(selected));
        marker.hidden = !selected;
      }
      summary.textContent = this.selectedDestination ? `Selected folder: ${this.selectedDestination}` : "";
      summary.hidden = !this.selectedDestination;
      setConfirmDisabled(this.moving || !this.selectedDestination);
    };
    const renderChoices = () => {
      choices.empty();
      rows.length = 0;
      const normalizedQuery = normalizeProjectPickerText(this.query);
      const matches = this.destinations.filter((path) => path !== this.currentLocation
        && normalizeProjectPickerText(path).includes(normalizedQuery));
      if (!matches.length) {
        choices.createDiv({
          cls: "fjg-project-picker-empty",
          text: this.destinations.length
            ? "No destination folders match this search."
            : "No eligible Program or Area folders are available."
        });
      } else {
        for (const path of matches) {
          const button = choices.createEl("button", {
            cls: "fjg-project-picker-option",
            attr: {
              type: "button",
              role: "option",
              "aria-selected": "false"
            }
          });
          button.createSpan({ cls: "fjg-relocation-path", text: path });
          const marker = button.createSpan({
            cls: "fjg-relocation-marker",
            text: "✓ Selected",
            attr: { "aria-hidden": "true" }
          });
          rows.push({ path, button, marker });
          button.disabled = this.moving;
          button.addEventListener("click", () => {
            this.selectedDestination = path;
            this.error = "";
            error.hidden = true;
            updateSelection();
          });
        }
      }
      updateSelection();
    };

    new Setting(this.contentEl)
      .addButton((button) => button
        .setButtonText("Cancel")
        .setDisabled(this.moving)
        .onClick(() => this.close()))
      .addButton((button) => {
        setConfirmDisabled = (disabled) => { button.setDisabled(disabled); };
        button.setButtonText(this.purpose === "capture" ? (this.moving ? "Selecting…" : "Use this folder") : (this.moving ? "Moving…" : "Move objective"))
        .setCta()
        .onClick(async () => {
          if (this.moving || !this.selectedDestination) return;
          const destination = this.selectedDestination;
          this.moving = true;
          this.error = "";
          this.render();
          try {
            await this.submit(destination);
            this.close();
          } catch (error) {
            this.moving = false;
            this.error = error instanceof Error ? error.message : String(error);
            this.render();
          }
        });
      });
    renderChoices();
    if (!this.moving) window.setTimeout(() => { if (search.isConnected) search.focus(); }, 0);
  }
}

export class ArchiveProjectModal extends Modal {
  constructor(
    app: App,
    private readonly projectName: string,
    private readonly completedTaskCount: number,
    private readonly submit: () => Promise<void>
  ) {
    super(app);
  }

  onOpen(): void {
    this.setTitle(`Archive ${this.projectName}?`);
    this.contentEl.createEl("p", {
      text: "This removes the project from your active dashboard without deleting anything."
    });
    const list = this.contentEl.createEl("ul");
    list.createEl("li", {
      text: `Close the project without moving its folder.`
    });
    list.createEl("li", {
      text: `Move ${this.completedTaskCount} completed ${this.completedTaskCount === 1 ? "objective" : "objectives"} to Completed, without moving their files.`
    });
    list.createEl("li", {
      text: "Keep every objective update, related file, attachment, and project note."
    });
    this.contentEl.createEl("p", {
      text: "You can reopen the project later from Archived Projects. Its objectives stay Completed until you reopen them individually.",
      cls: "setting-item-description"
    });
    new Setting(this.contentEl)
      .addButton((button) => button
        .setButtonText("Cancel")
        .onClick(() => this.close()))
      .addButton((button) => button
        .setButtonText("Archive Project")
        .setWarning()
        .onClick(async () => {
          button.setDisabled(true);
          try {
            await this.submit();
            this.close();
          } catch (error) {
            new Notice(error instanceof Error ? error.message : String(error), 8000);
          } finally {
            button.setDisabled(false);
          }
        }));
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

export class CreateProjectModal extends Modal {
  private value: CreateProjectFormValue = {
    name: "",
    description: ""
  };

  constructor(app: App, private readonly submit: (value: CreateProjectFormValue) => Promise<void>) {
    super(app);
  }

  onOpen(): void {
    this.setTitle("Create Project");
    new Setting(this.contentEl)
      .setName("Project name")
      .setDesc("This name will appear in the dashboard, Quick Capture, and Chrome clipper.")
      .addText((text) => {
        text.inputEl.setAttribute("autocapitalize", "none");
        text.setPlaceholder("Project name");
        text.onChange((value) => this.value.name = value);
        window.setTimeout(() => text.inputEl.focus(), 0);
      });
    new Setting(this.contentEl)
      .setName("Description")
      .setDesc("Optional starting context for the project workspace.")
      .addTextArea((area) => {
        area.inputEl.rows = 5;
        area.inputEl.setAttribute("autocapitalize", "none");
        area.onChange((value) => this.value.description = value);
      });
    new Setting(this.contentEl).addButton((button) => button
      .setButtonText("Create Project")
      .setCta()
      .onClick(async () => {
        if (!this.value.name.trim()) {
          new Notice("Enter a project name.");
          return;
        }
        button.setDisabled(true);
        try {
          await this.submit(this.value);
          this.close();
        } catch (error) {
          new Notice(error instanceof Error ? error.message : String(error), 8000);
        } finally {
          button.setDisabled(false);
        }
      }));
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

export class RenameProjectModal extends Modal {
  private value: string;

  constructor(
    app: App,
    private readonly currentName: string,
    private readonly submit: (name: string) => Promise<void>
  ) {
    super(app);
    this.value = currentName;
  }

  onOpen(): void {
    this.modalEl.addClass("fjg-rename-project-modal");
    this.setTitle(`Rename ${this.currentName}`);
    this.contentEl.createEl("p", {
      text: "The project folder, project metadata, and assigned objective metadata will be renamed together. Notes, updates, and files will stay in place inside the project.",
      cls: "fjg-project-picker-intro"
    });
    const error = this.contentEl.createDiv({
      cls: "fjg-project-picker-error",
      attr: { role: "alert", "aria-live": "polite" }
    });
    let input: HTMLInputElement | null = null;
    new Setting(this.contentEl)
      .setName("Project name")
      .setDesc("Use a unique name without folder-path characters.")
      .addText((text) => {
        input = text.inputEl;
        input.setAttribute("autocapitalize", "none");
        text.setValue(this.currentName);
        text.inputEl.setAttribute("aria-label", `New name for ${this.currentName}`);
        text.onChange((value) => {
          this.value = value;
          error.setText("");
        });
      });
    new Setting(this.contentEl)
      .addButton((button) => button
        .setButtonText("Cancel")
        .onClick(() => this.close()))
      .addButton((button) => button
        .setButtonText("Rename Project")
        .setCta()
        .onClick(async () => {
          button.setDisabled(true);
          error.setText("");
          try {
            await this.submit(this.value);
            this.close();
          } catch (renameError) {
            error.setText(renameError instanceof Error ? renameError.message : String(renameError));
          } finally {
            button.setDisabled(false);
          }
        }));
    window.setTimeout(() => {
      input?.focus();
      input?.select();
    }, 0);
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

export class RenameTaskModal extends Modal {
  private value: string;

  constructor(
    app: App,
    private readonly currentTitle: string,
    private readonly submit: (title: string) => Promise<void>
  ) {
    super(app);
    this.value = currentTitle;
  }

  onOpen(): void {
    this.modalEl.addClass("fjg-rename-task-modal");
    this.setTitle(`Rename ${this.currentTitle}`);
    this.contentEl.createEl("p", {
      text: "The whole objective folder moves with its files and actions. Files and subfolders using the old objective title are renamed too. Other names, status, due dates, and file contents stay intact.",
      cls: "fjg-project-picker-intro"
    });
    const error = this.contentEl.createDiv({
      cls: "fjg-project-picker-error",
      attr: { role: "alert", "aria-live": "polite" }
    });
    let input: HTMLInputElement | null = null;
    new Setting(this.contentEl)
      .setName("Objective name")
      .setDesc("Use a unique name without folder-path characters.")
      .addText((text) => {
        input = text.inputEl;
        input.setAttribute("autocapitalize", "none");
        text.setValue(this.currentTitle);
        text.inputEl.setAttribute("aria-label", `New name for ${this.currentTitle}`);
        text.onChange((value) => {
          this.value = value;
          error.setText("");
        });
      });
    new Setting(this.contentEl)
      .addButton((button) => button
        .setButtonText("Cancel")
        .onClick(() => this.close()))
      .addButton((button) => button
        .setButtonText("Rename Objective")
        .setCta()
        .onClick(async () => {
          button.setDisabled(true);
          error.setText("");
          try {
            await this.submit(this.value);
            this.close();
          } catch (renameError) {
            error.setText(renameError instanceof Error ? renameError.message : String(renameError));
          } finally {
            button.setDisabled(false);
          }
        }));
    window.setTimeout(() => {
      input?.focus();
      input?.select();
    }, 0);
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

export class CreateTaskModal extends Modal {
  private value: CreateTaskFormValue = {
    title: "",
    details: "",
    status: "inbox",
    project: "",
    due: "",
    delegatedTo: ""
  };

  constructor(
    app: App,
    private readonly projectNames: string[],
    private readonly submit: (value: CreateTaskFormValue) => Promise<void>
  ) {
    super(app);
  }

  onOpen(): void {
    this.setTitle("Create Objective Workspace");
    new Setting(this.contentEl).setName("Title").addText((text) => { text.inputEl.setAttribute("autocapitalize", "none"); text.onChange((value) => this.value.title = value); });
    new Setting(this.contentEl).setName("Details").addTextArea((area) => {
      area.inputEl.rows = 6;
      area.inputEl.setAttribute("autocapitalize", "none");
      area.onChange((value) => this.value.details = value);
    });
    new Setting(this.contentEl).setName("Status").addDropdown((dropdown) => {
      for (const status of TASK_STATUSES.filter((item) => item !== "archived" && item !== "completed")) {
        dropdown.addOption(status, statusLabel(status));
      }
      dropdown.onChange((value) => this.value.status = value as TaskStatus);
    });
    new Setting(this.contentEl).setName("Due date").setDesc("YYYY-MM-DD").addText((text) => text.onChange((value) => this.value.due = value));
    new Setting(this.contentEl).setName("Delegated to").addText((text) => text.onChange((value) => this.value.delegatedTo = value));
    new Setting(this.contentEl).addButton((button) => button
      .setButtonText("Create Objective")
      .setCta()
      .onClick(async () => {
        button.setDisabled(true);
        try {
          await this.submit(this.value);
          this.close();
        } finally {
          button.setDisabled(false);
        }
      }));
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

export class TextEntryModal extends Modal {
  private text = "";

  constructor(
    app: App,
    private readonly titleText: string,
    private readonly buttonText: string,
    private readonly submit: (text: string) => Promise<void>,
    private readonly draftFromFiles?: () => void
  ) {
    super(app);
  }

  onOpen(): void {
    this.setTitle(this.titleText);
    if (this.draftFromFiles) new Setting(this.contentEl).addButton(button => button
      .setButtonText("Draft from new files")
      .onClick(() => {
        try { this.draftFromFiles?.(); }
        catch (error) { new Notice(error instanceof Error ? error.message : "Could not open AI update."); }
      }));
    new Setting(this.contentEl).setName("Manual update").addTextArea((area) => {
      area.inputEl.rows = 8;
      area.inputEl.setAttribute("autocapitalize", "none");
      area.onChange((value) => this.text = value);
    });
    new Setting(this.contentEl).addButton((button) => button
      .setButtonText(this.buttonText)
      .setCta()
      .onClick(async () => {
        if (!this.text.trim()) return;
        button.setDisabled(true);
        try {
          await this.submit(this.text.trim());
          this.close();
        } finally {
          button.setDisabled(false);
        }
      }));
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

export class TaskUpdateCaptureModal extends Modal {
  private voice?: CaptureVoice;
  private closed = false;
  private saving = false;
  private query = "";
  private text: string;
  private selectedTaskId = "";
  private resultsEl!: HTMLElement;
  private submitEl!: HTMLButtonElement;

  constructor(
    app: App,
    private readonly tasks: readonly CatalogTask[],
    initialText: string,
    private readonly submit: (taskId: string, text: string) => Promise<void>
  ) {
    super(app);
    this.text = initialText;
  }

  onOpen(): void {
    this.modalEl.addClass("fjg-task-update-capture-modal");
    this.setTitle("Add Update to Existing Objective");
    this.contentEl.createEl("p", {
      text: "Choose one exact objective, review the prefilled update, then confirm. Opening this form does not change any objective.",
      cls: "fjg-task-update-capture-intro"
    });

    const search = this.contentEl.createEl("input", {
      type: "search",
      cls: "fjg-task-update-capture-search",
      attr: { autocapitalize: "none", placeholder: "Search objective title, project, person, or ID", "aria-label": "Search existing objectives" }
    });
    search.addEventListener("input", () => {
      this.query = search.value;
      this.renderResults();
    });

    this.resultsEl = this.contentEl.createDiv({
      cls: "fjg-task-update-capture-results",
      attr: { role: "listbox", "aria-label": "Matching objectives" }
    });
    this.renderResults();

    new Setting(this.contentEl).setName("Update").setDesc("Review or edit before saving.").addTextArea((area) => {
      area.inputEl.rows = 8;
      area.inputEl.setAttribute("autocapitalize", "none");
      area.inputEl.value = this.text;
      area.onChange((value) => {
        this.text = value;
        this.syncSubmitState();
      });
    });
    new Setting(this.contentEl).addButton((button) => {
      button.setButtonText("Add Update").setCta().setDisabled(true).onClick(async () => {
        const text = this.text.trim();
        if (!this.selectedTaskId || !text || this.saving) return;
        this.saving = true;
        button.setDisabled(true);
        try {
          await this.submit(this.selectedTaskId, text);
          this.close();
        } catch (error) {
          new Notice(error instanceof Error ? error.message : String(error), 8000);
          this.syncSubmitState();
        } finally { this.saving = false; }
      });
      this.submitEl = button.buttonEl;
    });
    this.voice = new CaptureVoice(this.contentEl, this.app, "Update an existing objective", {
      fields: () => [{ id: "objective_id", label: "Objective", value: this.selectedTaskId, required: true,
        options: this.tasks.filter(t => !t.archived).map(t => ({ value: t.task_id, label: `${t.title} — ${t.task_id}` })),
        set: (value: string) => { this.selectedTaskId = value; this.query = value; search.value = value; this.renderResults(); this.syncSubmitState(); }
      }, ...settingFields(this.contentEl, ["Update"])],
      ready: () => !this.closed && !this.saving,
      save: async () => {
        if (!this.selectedTaskId || !this.text.trim() || this.saving) return false;
        this.saving = true; this.submitEl.disabled = true;
        try { await this.submit(this.selectedTaskId, this.text.trim()); this.close(); return true; }
        finally { this.saving = false; if (!this.closed) this.syncSubmitState(); }
      }
    }, () => captureKey(this.app));
    window.setTimeout(() => search.focus(), 0);
  }

  onClose(): void {
    this.closed = true; this.voice?.close();
    this.contentEl.empty();
  }

  private renderResults(): void {
    this.resultsEl.empty();
    const matches = filterTaskUpdateOptions(this.tasks, this.query, 20);
    if (!matches.length) {
      this.resultsEl.createDiv({ cls: "fjg-task-update-capture-empty", text: "No objectives match this search." });
      return;
    }
    for (const task of matches) {
      const selected = task.task_id === this.selectedTaskId;
      const button = this.resultsEl.createEl("button", {
        cls: `fjg-task-update-capture-option${selected ? " is-selected" : ""}`,
        attr: {
          type: "button",
          role: "option",
          "aria-selected": String(selected),
          title: `Objective ID: ${task.task_id}`
        }
      });
      button.createEl("strong", { text: task.title });
      const metadata = [statusLabel(task.status), task.project, task.delegated_to, task.archived ? "Archived" : ""]
        .filter(Boolean)
        .join(" · ");
      button.createEl("span", { text: metadata || task.task_id });
      button.addEventListener("click", () => {
        this.selectedTaskId = task.task_id;
        this.renderResults();
        this.syncSubmitState();
      });
    }
  }

  private syncSubmitState(): void {
    if (this.submitEl) this.submitEl.disabled = !this.selectedTaskId || !this.text.trim();
  }
}

export class TaskFileModal extends Modal {
  private mode: "note" | "attachment" = "note";
  private noteTitle = "";
  private noteBody = "";
  private attachments: File[] = [];

  constructor(
    app: App,
    private readonly taskTitle: string,
    private readonly createNote: (title: string, body: string) => Promise<void>,
    private readonly attachFiles: (files: File[]) => Promise<void>,
    private readonly entityLabel: "objective" | "action" = "objective"
  ) {
    super(app);
  }

  onOpen(): void {
    this.modalEl.addClass("fjg-task-file-modal-shell");
    this.setTitle(`Add file to ${this.taskTitle}`);
    const intro = this.contentEl.createEl("p", {
      text: `Create a working note or attach an existing document. It will stay in this ${this.entityLabel}'s attachment folder.`,
      cls: "fjg-task-file-intro"
    });
    intro.setAttr("data-mode", this.mode);
    this.render();
  }

  onClose(): void {
    this.contentEl.empty();
  }

  private render(): void {
    this.contentEl.querySelectorAll(".fjg-task-file-content").forEach((element) => element.remove());
    const shell = this.contentEl.createDiv({ cls: "fjg-task-file-content" });
    const tabs = shell.createDiv({
      cls: "fjg-task-file-tabs",
      attr: { role: "tablist", "aria-label": "File type" }
    });
    this.createTab(tabs, "note", "New note");
    this.createTab(tabs, "attachment", "Attach files");
    if (this.mode === "note") this.renderNoteForm(shell);
    else this.renderAttachmentForm(shell);
  }

  private createTab(parent: HTMLElement, mode: "note" | "attachment", label: string): void {
    const button = parent.createEl("button", {
      text: label,
      cls: this.mode === mode ? "is-active" : "",
      attr: {
        type: "button",
        role: "tab",
        "aria-selected": String(this.mode === mode)
      }
    });
    button.addEventListener("click", () => {
      this.mode = mode;
      this.render();
    });
  }

  private renderNoteForm(parent: HTMLElement): void {
    const panel = parent.createDiv({ cls: "fjg-task-file-panel" });
    const titleLabel = panel.createEl("label", { text: "Note title" });
    const title = panel.createEl("input", {
      type: "text",
      placeholder: "Meeting notes, draft, research…",
      attr: { "aria-label": "Related note title", autocapitalize: "none" }
    });
    title.id = "fjg-task-related-note-title";
    title.value = this.noteTitle;
    title.addEventListener("input", () => this.noteTitle = title.value);
    const bodyLabel = panel.createEl("label", { text: "Starting notes (optional)" });
    const body = panel.createEl("textarea", {
      placeholder: "Add context now, or leave this blank and write in the new note.",
      attr: { "aria-label": "Starting note content", rows: "7", autocapitalize: "none" }
    });
    body.id = "fjg-task-related-note-body";
    body.value = this.noteBody;
    body.addEventListener("input", () => this.noteBody = body.value);
    const submit = panel.createEl("button", { text: "Create and open note", cls: "mod-cta" });
    submit.addEventListener("click", async () => {
      if (!this.noteTitle.trim()) {
        title.focus();
        return;
      }
      submit.disabled = true;
      try {
        await this.createNote(this.noteTitle.trim(), this.noteBody.trim());
        this.close();
      } catch (error) {
        new Notice(error instanceof Error ? error.message : String(error), 8000);
      } finally {
        submit.disabled = false;
      }
    });
    window.setTimeout(() => title.focus(), 0);
    titleLabel.htmlFor = title.id;
    bodyLabel.htmlFor = body.id;
  }

  private renderAttachmentForm(parent: HTMLElement): void {
    const panel = parent.createDiv({ cls: "fjg-task-file-panel" });
    const drop = panel.createEl("label", { cls: "fjg-task-file-picker" });
    drop.createEl("span", { text: "Choose one or more files", cls: "fjg-task-file-picker-title" });
    drop.createEl("span", {
      text: "Documents, PDFs, images, spreadsheets, and other supporting files are accepted.",
      cls: "fjg-task-file-picker-copy"
    });
    const input = drop.createEl("input", {
      type: "file",
      attr: { multiple: "true", "aria-label": "Choose related files" }
    });
    input.addEventListener("change", () => {
      this.attachments = Array.from(input.files || []);
      this.renderAttachmentSelection(panel, submit);
    });
    const selection = panel.createDiv({ cls: "fjg-task-file-selection" });
    if (this.attachments.length) {
      selection.setText(fileSelectionLabel(this.attachments));
    }
    const submit = panel.createEl("button", {
      text: `Add to ${this.entityLabel}`,
      cls: "mod-cta"
    });
    submit.disabled = !this.attachments.length;
    submit.addEventListener("click", async () => {
      if (!this.attachments.length) return;
      submit.disabled = true;
      try {
        await this.attachFiles(this.attachments);
        this.close();
      } catch (error) {
        new Notice(error instanceof Error ? error.message : String(error), 8000);
      } finally {
        submit.disabled = false;
      }
    });
  }

  private renderAttachmentSelection(panel: HTMLElement, submit: HTMLButtonElement): void {
    const selection = panel.querySelector<HTMLElement>(".fjg-task-file-selection");
    if (selection) selection.setText(fileSelectionLabel(this.attachments));
    submit.disabled = !this.attachments.length;
  }
}

function fileSelectionLabel(files: File[]): string {
  if (files.length === 1) return files[0].name;
  return files.length ? `${files.length} files selected` : "";
}

export interface TaskFolderEntry {
  file: TFile;
  description: string;
  icon: string;
}

export class TaskFolderModal extends Modal {
  constructor(
    app: App,
    private readonly taskTitle: string,
    private readonly folderPath: string,
    private readonly entries: TaskFolderEntry[],
    private readonly openFile: (file: TFile) => Promise<void>
  ) {
    super(app);
  }

  onOpen(): void {
    this.modalEl.addClass("fjg-task-folder-modal-shell");
    this.setTitle(this.taskTitle);
    this.contentEl.createEl("p", {
      text: "Objective attachments folder",
      cls: "fjg-task-folder-eyebrow"
    });
    this.contentEl.createEl("code", {
      text: this.folderPath,
      cls: "fjg-task-folder-path"
    });
    const list = this.contentEl.createDiv({ cls: "fjg-task-folder-list" });
    for (const entry of this.entries) {
      const button = list.createEl("button", {
        cls: "fjg-task-folder-entry",
        attr: {
          type: "button",
          "aria-label": `Open ${entry.file.name}`
        }
      });
      const icon = button.createSpan({ cls: "fjg-task-folder-entry-icon" });
      setIcon(icon, entry.icon);
      const copy = button.createSpan({ cls: "fjg-task-folder-entry-copy" });
      copy.createSpan({ text: entry.file.name, cls: "fjg-task-folder-entry-name" });
      copy.createSpan({ text: entry.description, cls: "fjg-task-folder-entry-description" });
      const chevron = button.createSpan({ cls: "fjg-task-folder-entry-chevron" });
      setIcon(chevron, "chevron-right");
      button.addEventListener("click", async () => {
        await this.openFile(entry.file);
        this.close();
      });
    }
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
