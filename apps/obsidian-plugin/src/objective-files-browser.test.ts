import { describe, expect, it, vi } from "vitest";

class Element {
  children: Element[] = [];
  listeners = new Map<string, (event?: unknown) => void>();
  disabled = false;
  value = "";
  scrollTop = 0;
  constructor(public text = "", public attrs: Record<string, string> = {}) {}
  createEl(_tag: string, options: { text?: string; attr?: Record<string, string> } = {}) {
    const child = new Element(options.text, options.attr);
    this.children.push(child);
    return child;
  }
  createDiv(options = {}) { return this.createEl("div", options); }
  createSpan(options = {}) { return this.createEl("span", options); }
  addClass() {}
  empty() { this.children = []; }
  setText(text: string) { this.text = text; }
  setAttribute(key: string, value: string) { this.attrs[key] = value; }
  addEventListener(name: string, run: (event?: unknown) => void) { this.listeners.set(name, run); }
  click(event = {}) { if (!this.disabled) this.listeners.get("click")?.(event); }
  all(): Element[] { return this.children.flatMap(node => [node, ...node.all()]); }
  button(label: string) { return this.all().find(node => node.attrs["aria-label"] === label)!; }
}

const { File, Folder } = vi.hoisted(() => {
  class Entry {
    constructor(public path: string, public parent?: Folder) {}
    get name() { return this.path.split("/").pop()!; }
  }
  class File extends Entry {}
  class Folder extends Entry {
    children: (Folder | File)[] = [];
  }
  return { File, Folder };
});

vi.mock("obsidian", () => ({
  Modal: class {
    constructor(public app: unknown) {}
    contentEl = new Element();
    modalEl = new Element();
    close = vi.fn();
    setTitle() {}
  },
  Notice: vi.fn(),
  TFile: File,
  TFolder: Folder,
  setIcon: vi.fn()
}));

import { ObjectiveFilesBrowser, objectiveFilesBoundary } from "./objective-files-browser";

function fixture(separate = false) {
  const workspace = new Folder("Recruitment/Example");
  const files = new Folder(separate ? "Recruitment/Files/Example" : workspace.path + "/Files", workspace);
  const sibling = new Folder(workspace.path + "/Drafts", workspace);
  const deeper = new Folder(sibling.path + "/Old", sibling);
  const direct = new File(workspace.path + "/Timeline.md", workspace);
  const attachment = new File(files.path + "/Timeline.md", files);
  const nested = new File(deeper.path + "/Timeline.md", deeper);
  const unrelated = new File("Recruitment/Elsewhere/Private.md");
  workspace.children = [direct, ...(separate ? [] : [files]), sibling];
  files.children = [attachment];
  sibling.children = [deeper];
  deeper.children = [nested];
  const entries = new Map([workspace, files, sibling, deeper, direct, attachment, nested, unrelated].map(entry => [entry.path, entry]));
  const openFile = vi.fn(async () => {});
  const app = { vault: { adapter: { getFullPath: (path: string) => "/Users/Test/FJG Vault/" + path }, getAbstractFileByPath: (path: string) => entries.get(path) }, workspace: { getLeaf: () => ({ openFile }) } };
  const modal = new ObjectiveFilesBrowser(app as never, "Example", files.path, workspace.path);
  modal.onOpen();
  return { root: modal.contentEl as unknown as Element, openFile, nested };
}

describe("Show in file navigation", () => {
  it("starts in Files, then shows direct and deep files with disambiguating paths after Up", () => {
    const { root, openFile, nested } = fixture();
    expect(root.button("Open file Timeline.md")).toBeDefined();
    expect(root.button("Open file Files/Timeline.md")).toBeUndefined();
    expect(root.button("Up").disabled).toBe(false);
    root.button("Up").click();
    expect(root.button("Up").disabled).toBe(true);
    expect(root.button("Open file Timeline.md")).toBeDefined();
    expect(root.button("Open file Files/Timeline.md")).toBeDefined();
    expect(root.button("Open file Drafts/Old/Timeline.md")).toBeDefined();
    expect(root.all().some(node => node.text === "Drafts/Old")).toBe(true);
    expect(root.all().some(node => node.text === "Private.md")).toBe(false);
    root.button("Back").click();
    expect(root.button("Open file Files/Timeline.md")).toBeUndefined();
    root.button("Forward").click();
    const filter = root.button("Filter files and subfolders");
    filter.value = "drafts/old";
    filter.listeners.get("input")!();
    expect(root.button("Open file Timeline.md")).toBeUndefined();
    root.button("Open file Drafts/Old/Timeline.md").click();
    expect(openFile).toHaveBeenCalledExactlyOnceWith(nested);
  });

  it("copies a subfolder’s full system path without leaving the current folder", () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    try {
      const { root, openFile } = fixture();
      root.button("Up").click();
      const drafts = root.button("Open folder Drafts");
      drafts.click({ button: 0, shiftKey: true, altKey: true, preventDefault: vi.fn(), stopPropagation: vi.fn() });
      expect(writeText).toHaveBeenCalledExactlyOnceWith("/Users/Test/FJG Vault/Recruitment/Example/Drafts");
      expect(root.button("Up").disabled).toBe(true);
      expect(root.button("Open folder Drafts")).toBe(drafts);
      expect(openFile).not.toHaveBeenCalled();
      drafts.click();
      expect(root.button("Open folder Old")).toBeDefined();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("does not ascend to shared or similarly named parent folders", () => {
    expect(objectiveFilesBoundary("Recruitment/Example 2/Files", "Recruitment/Example")).toBe("Recruitment/Example 2/Files");
    expect(objectiveFilesBoundary("Files", "")).toBe("Files");
    const {root} = fixture(true);
    expect(root.button("Up").disabled).toBe(true);
    expect(root.button("Open file Drafts/Old/Timeline.md")).toBeUndefined();
  });
});
