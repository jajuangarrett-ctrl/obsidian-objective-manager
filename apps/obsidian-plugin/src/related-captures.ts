import { Notice, type App } from "obsidian";

export interface CaptureActionSource {
  sourcePath: string;
  blockId: string;
  title: string;
  validate(): Promise<boolean>;
}

/** Canonical link used for traceability and per-objective duplicate detection. */
export function captureActionLink(source: CaptureActionSource): string {
  if (!source || typeof source.sourcePath !== "string" || !source.sourcePath.endsWith(".md") ||
    /[\[\]|#\r\n]/.test(source.sourcePath) || !/^[a-z0-9-]+$/i.test(source.blockId) ||
    typeof source.title !== "string" || !source.title.trim() || source.title.length > 150 ||
    /[\r\n]/.test(source.title) || typeof source.validate !== "function") {
    throw new Error("Choose a capture with a unique Markdown block link.");
  }
  return `[[${source.sourcePath}#^${source.blockId}]]`;
}

export function hasCaptureActionLink(notes: string, blockId: string): boolean {
  return typeof notes === "string" && Array.from(notes.matchAll(/\[\[[^\[\]#|]+#\^([a-z0-9-]+)(?:\|[^\[\]]+)?\]\]/gi), match => match[1]).includes(blockId);
}

interface CapturePreview {
  sourcePath: string;
  line: number;
  anchored: boolean;
  preview: string;
  open(): Promise<void>;
  actionSource?: CaptureActionSource | null;
}
interface CaptureBridge {
  objectiveCapturesV1(path: string): { total: number; entries: CapturePreview[] };
}
type Registry = { plugins?: { getPlugin?: (id: string) => unknown } };

function captureBridge(app: App): CaptureBridge | undefined {
  const plugin = (app as (App & Registry) | undefined)?.plugins?.getPlugin?.("fjg-capture-relate") as Partial<CaptureBridge> | undefined;
  if (typeof plugin?.objectiveCapturesV1 === "function") return plugin as CaptureBridge;
}

type Disclosure = {
  initiallyOpen?: boolean;
  onToggle?: (open: boolean) => void;
  onOpenSource?: () => void;
  onCreateAction?: (source: CaptureActionSource) => void | Promise<void>;
  verifyObjective?: () => boolean;
};

/** Optional snapshot of Capture & Relate's existing opt-in index; never scans or mutates the vault. */
export function renderRelatedCaptures(parent: HTMLElement, app: App, path: string, opts: Disclosure = {}): HTMLDetailsElement | undefined {
  if (!captureBridge(app)) return;
  const details = parent.createEl("details", { cls: "fjg-related-captures" });
  details.createEl("summary", { text: "Related captures" });
  details.open = opts.initiallyOpen ?? false;
  let body: HTMLElement | undefined;
  const render = () => {
    if (!details.open) {
      // Drop previews when the section closes; re-read the current index next time.
      body?.empty();
      return;
    }
    body ??= details.createDiv({ cls: "fjg-related-captures-content" });
    body.empty();
    const bridge = captureBridge(app);
    if (!bridge || opts.verifyObjective?.() === false) {
      body.createEl("p", { text: "This section is no longer available. Reopen the objective." });
      return;
    }
    try {
      const { entries, total } = bridge.objectiveCapturesV1(path);
      if (!entries.length) {
        body.createEl("p", { text: "No captured bullets link to this objective. Link a captured bullet in a note included in Capture & Relate." });
        return;
      }
      const list = body.createEl("ul");
      for (const entry of entries) {
        const item = list.createEl("li");
        item.createEl("p", { text: entry.preview });
        const open = item.createEl("button", { text: entry.anchored ? "Open original bullet" : "Open source note", attr: { type: "button" } });
        open.addEventListener("click", async () => {
          if (open.disabled || !details.open) return;
          open.disabled = true;
          try {
            if (captureBridge(app) !== bridge || opts.verifyObjective?.() === false) {
              throw new Error("The objective or capture index changed. Reopen Related captures.");
            }
            await entry.open();
            opts.onOpenSource?.();
          } catch (error) {
            new Notice(error instanceof Error ? error.message : String(error));
          } finally { open.disabled = false; }
        });
        const source = entry.actionSource;
        if (source && opts.onCreateAction) {
          const create = item.createEl("button", { text: "Create action from capture", attr: { type: "button" } });
          create.addEventListener("click", async () => {
            if (create.disabled || !details.open) return;
            create.disabled = true;
            try {
              if (captureBridge(app) !== bridge || opts.verifyObjective?.() === false) throw new Error("The objective or capture changed. Reopen Related captures.");
              await opts.onCreateAction?.(source);
            } catch (error) {
              new Notice(error instanceof Error ? error.message : String(error));
            } finally { create.disabled = false; }
          });
        }
        item.createSpan({ cls: "fjg-related-capture-source", text: entry.sourcePath + (entry.anchored ? ":" + entry.line : "") });
      }
      if (total > entries.length) body.createEl("p", { text: `Showing ${entries.length} of ${total}. See Capture & Relate for the rest.` });
    } catch {
      body.createEl("p", { text: "Could not load related captures. Close and reopen this section to try again." });
    }
  };
  details.addEventListener("toggle", () => {
    if (!details.isConnected) return;
    opts.onToggle?.(details.open);
    render();
  });
  if (details.open) render();
  return details;
}
