import { App, Modal, Notice, setIcon, TFile, TFolder } from "obsidian";

/** A read-only browser scoped to the objective's own attachment folder. */
export class ObjectiveFilesBrowser extends Modal {
  private currentPath: string;
  private readonly backPaths: string[] = [];
  private readonly forwardPaths: string[] = [];
  private controls!: HTMLElement;
  private pathLabel!: HTMLElement;
  private input!: HTMLInputElement;
  private list!: HTMLElement;

  constructor(app: App, private readonly objectiveTitle: string, private readonly rootPath: string) {
    super(app);
    this.currentPath = rootPath;
  }

  onOpen(): void {
    this.modalEl.addClass("fjg-task-folder-modal-shell", "fjg-objective-files-browser");
    this.setTitle("Objective files");
    const label = this.contentEl.createDiv({ cls: "fjg-objective-files-title", text: this.objectiveTitle });
    label.title = this.objectiveTitle;
    this.controls = this.contentEl.createDiv({ cls: "fjg-objective-files-controls" });
    this.pathLabel = this.contentEl.createDiv({ cls: "fjg-task-folder-path" });
    this.input = this.contentEl.createEl("input", {
      cls: "fjg-objective-files-filter",
      attr: { type: "search", placeholder: "Filter this folder", "aria-label": "Filter this folder" }
    });
    this.input.addEventListener("input", () => this.renderRows());
    this.list = this.contentEl.createDiv({ cls: "fjg-task-folder-list" });
    this.render();
  }

  onClose(): void {
    this.contentEl.empty();
  }

  private folder(): TFolder | null {
    const entry = this.app.vault.getAbstractFileByPath(this.currentPath);
    return entry instanceof TFolder ? entry : null;
  }

  private navigate(path: string): void {
    if (path === this.currentPath || !(path === this.rootPath || path.startsWith(this.rootPath + "/"))) return;
    this.backPaths.push(this.currentPath);
    this.forwardPaths.length = 0;
    this.show(path);
  }

  private history(from: string[], to: string[]): void {
    const path = from.pop();
    if (path === undefined) return;
    to.push(this.currentPath);
    this.show(path);
  }

  private show(path: string): void {
    this.currentPath = path;
    this.input.value = "";
    this.render();
    this.list.scrollTop = 0;
  }

  private render(): void {
    this.controls.empty();
    const button = (label: string, icon: string, disabled: boolean, run: () => void): void => {
      const el = this.controls.createEl("button", { attr: { type: "button", "aria-label": label, title: label } });
      setIcon(el.createSpan(), icon);
      el.createSpan({ text: label });
      el.disabled = disabled;
      el.addEventListener("click", run);
    };
    button("Back", "arrow-left", !this.backPaths.length, () => this.history(this.backPaths, this.forwardPaths));
    button("Forward", "arrow-right", !this.forwardPaths.length, () => this.history(this.forwardPaths, this.backPaths));
    const parent = this.currentPath.slice(0, this.currentPath.lastIndexOf("/"));
    button("Up", "arrow-up", this.currentPath === this.rootPath, () => this.navigate(parent));
    button("Close", "x", false, () => this.close());
    const relative = this.currentPath.slice(this.rootPath.length);
    this.pathLabel.setText((this.rootPath.split("/").pop() || "Files") + relative);
    this.pathLabel.title = this.currentPath;
    this.renderRows();
  }

  private renderRows(): void {
    this.list.empty();
    const folder = this.folder();
    const filter = this.input.value.trim().toLocaleLowerCase();
    const entries = (folder?.children ?? [])
      .filter((entry): entry is TFolder | TFile => entry instanceof TFolder || entry instanceof TFile)
      .filter(entry => entry.name.toLocaleLowerCase().includes(filter))
      .sort((a, b) => Number(b instanceof TFolder) - Number(a instanceof TFolder)
        || a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }));
    if (!entries.length) {
      this.list.createEl("p", { cls: "fjg-task-folder-eyebrow", text:
        folder?.children.length && filter ? "No matches in this folder."
          : this.currentPath === this.rootPath ? "No files have been added to this objective yet." : "This folder is empty." });
      return;
    }
    for (const entry of entries) {
      const isFolder = entry instanceof TFolder;
      const row = this.list.createEl("button", {
        cls: "fjg-task-folder-entry",
        attr: { type: "button", "aria-label": `Open ${isFolder ? "folder" : "file"} ${entry.name}`, title: entry.name }
      });
      setIcon(row.createSpan({ cls: "fjg-task-folder-entry-icon" }), isFolder ? "folder" : "file");
      row.createSpan({ text: entry.name, cls: "fjg-task-folder-entry-name" });
      setIcon(row.createSpan({ cls: "fjg-task-folder-entry-chevron" }), isFolder ? "chevron-right" : "arrow-up-right");
      row.addEventListener("click", () => {
        if (entry instanceof TFolder) this.navigate(entry.path);
        else void this.openFile(entry);
      });
    }
  }

  private async openFile(file: TFile): Promise<void> {
    try {
      if (this.app.vault.getAbstractFileByPath(file.path) !== file || !file.path.startsWith(this.rootPath + "/")) {
        new Notice("That file is no longer in this objective’s folder.");
        this.renderRows();
        return;
      }
      await this.app.workspace.getLeaf("tab").openFile(file);
      this.close();
    } catch (error) {
      new Notice(`Could not open file: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}
