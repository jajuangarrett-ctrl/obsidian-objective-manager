import { App, Modal, Notice, setIcon, TFile, TFolder } from "obsidian";

/** Only ascend into the workspace when it is the immediate, objective-owned parent. */
export function objectiveFilesBoundary(filesPath: string, workspacePath: string): string {
  return workspacePath && filesPath.lastIndexOf("/") > 0
    && filesPath.slice(0, filesPath.lastIndexOf("/")) === workspacePath ? workspacePath : filesPath;
}

/** A read-only browser scoped to the objective's own files or its dedicated workspace. */
export class ObjectiveFilesBrowser extends Modal {
  private currentPath: string;
  private readonly boundaryPath: string;
  private readonly backPaths: string[] = [];
  private readonly forwardPaths: string[] = [];
  private controls!: HTMLElement;
  private pathLabel!: HTMLElement;
  private input!: HTMLInputElement;
  private list!: HTMLElement;

  constructor(app: App, private readonly objectiveTitle: string, private readonly filesPath: string, workspacePath: string) {
    super(app);
    this.currentPath = filesPath;
    this.boundaryPath = objectiveFilesBoundary(filesPath, workspacePath);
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

  private includes(path: string): boolean {
    return path === this.boundaryPath || path.startsWith(this.boundaryPath + "/");
  }

  private get isWorkspaceView(): boolean {
    return this.boundaryPath !== this.filesPath && this.currentPath === this.boundaryPath;
  }

  private navigate(path: string): void {
    if (path === this.currentPath || !this.includes(path)) return;
    if (!(this.app.vault.getAbstractFileByPath(path) instanceof TFolder)) return;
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
    button("Up", "arrow-up", this.currentPath === this.boundaryPath, () => this.navigate(parent));
    button("Close", "x", false, () => this.close());
    // Keep the opening label short; when at the workspace root, signal the broader view.
    const anchor = this.isWorkspaceView ? this.boundaryPath : this.filesPath;
    const relative = this.currentPath.startsWith(anchor + "/") ? this.currentPath.slice(anchor.length) : "";
    this.pathLabel.setText(
      this.isWorkspaceView ? "Objective folder · includes subfolder files"
        : this.currentPath === anchor || relative ? (anchor.split("/").pop() || "Files") + relative
          : this.currentPath.slice(this.boundaryPath.length + 1)
    );
    const filterLabel = this.isWorkspaceView ? "Filter files and subfolders" : "Filter this folder";
    this.input.placeholder = filterLabel;
    this.input.setAttribute("aria-label", filterLabel);
    this.pathLabel.title = this.currentPath;
    this.renderRows();
  }

  private renderRows(): void {
    this.list.empty();
    const folder = this.folder();
    const filter = this.input.value.trim().toLocaleLowerCase();
    const directEntries = (folder?.children ?? [])
      .filter((entry): entry is TFolder | TFile => entry instanceof TFolder || entry instanceof TFile);
    const entries = [...directEntries];
    if (this.isWorkspaceView) {
      const pending = directEntries.filter((entry): entry is TFolder => entry instanceof TFolder);
      while (pending.length) {
        for (const child of pending.pop()!.children) {
          if (child instanceof TFolder) pending.push(child);
          else if (child instanceof TFile) entries.push(child);
        }
      }
    }
    const relativeToCurrent = (path: string): string => path.slice(this.currentPath.length + 1);
    const visible = entries
      .filter(entry => relativeToCurrent(entry.path).toLocaleLowerCase().includes(filter))
      .sort((a, b) => Number(b instanceof TFolder) - Number(a instanceof TFolder)
        || Number(b.parent === folder) - Number(a.parent === folder)
        || a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" })
        || a.path.localeCompare(b.path));
    if (!visible.length) {
      this.list.createEl("p", { cls: "fjg-task-folder-eyebrow", text:
        entries.length && filter ? "No matching files or folders."
          : this.currentPath === this.filesPath ? "No files have been added to this objective yet." : "This folder is empty." });
      return;
    }
    for (const entry of visible) {
      const isFolder = entry instanceof TFolder;
      const relativePath = relativeToCurrent(entry.path);
      const folderLabel = relativePath.slice(0, relativePath.lastIndexOf("/"));
      const row = this.list.createEl("button", {
        cls: "fjg-task-folder-entry",
        attr: { type: "button", "aria-label": `Open ${isFolder ? "folder" : "file"} ${relativePath}`, title: isFolder ? relativePath + " · Shift–Option–click to copy full folder path" : relativePath }
      });
      setIcon(row.createSpan({ cls: "fjg-task-folder-entry-icon" }), isFolder ? "folder" : "file");
      const label = row.createSpan({ cls: "fjg-objective-files-row-label" });
      label.createSpan({ text: entry.name, cls: "fjg-task-folder-entry-name" });
      if (folderLabel) label.createSpan({ text: folderLabel, cls: "fjg-objective-files-relative-folder" });
      setIcon(row.createSpan({ cls: "fjg-task-folder-entry-chevron" }), isFolder ? "chevron-right" : "arrow-up-right");
      row.addEventListener("click", event => {
        if (entry instanceof TFolder) {
          if (event.button === 0 && event.shiftKey && event.altKey && !event.metaKey && !event.ctrlKey) {
            event.preventDefault();
            event.stopPropagation();
            void this.copyFullPath(entry);
            return;
          }
          this.navigate(entry.path);
        } else void this.openFile(entry);
      });
    }
  }

  private async copyFullPath(folder: TFolder): Promise<void> {
    const vault = this.app.vault;
    if (!this.includes(folder.path) || vault.getAbstractFileByPath(folder.path) !== folder) {
      new Notice("That folder is no longer in this objective.");
      return;
    }
    let full: unknown;
    try {
      const adapter = vault.adapter;
      if ("getFullPath" in adapter && typeof adapter.getFullPath === "function") {
        full = adapter.getFullPath(folder.path);
      }
    } catch { /* No usable system path. */ }
    if (typeof full !== "string" || !/^(?:\/|[A-Za-z]:[\\/]|\\\\)/.test(full)) {
      new Notice("Full system paths are not available here. Nothing copied.");
      return;
    }
    try {
      await navigator.clipboard.writeText(full);
      new Notice("Copied full folder path.");
    } catch {
      new Notice("Could not copy folder path.");
    }
  }

  private async openFile(file: TFile): Promise<void> {
    try {
      if (this.app.vault.getAbstractFileByPath(file.path) !== file || !this.includes(file.path)) {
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
