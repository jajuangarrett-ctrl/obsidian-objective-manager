import { App, Modal, Notice } from "obsidian";
import type { ObjectiveAiUpdateService, UpdateDraft, UpdatePreview } from "./objective-ai-update";
import type { ReviewTarget } from "./objective-file-review";

export class ObjectiveAiUpdateModal extends Modal {
  private epoch = 0;
  constructor(app: App, private readonly service: ObjectiveAiUpdateService, private readonly target: ReviewTarget,
    private readonly save: (draft: UpdateDraft, text: string) => Promise<void>) { super(app); }

  onOpen(): void {
    this.setTitle("Draft update from new files");
    this.contentEl.addClass("fjg-objective-review-content");
    void this.prepare();
  }
  onClose(): void { this.epoch++; this.contentEl.empty(); }

  private button(parent: HTMLElement, text: string, run: (button: HTMLButtonElement) => void, primary = false): HTMLButtonElement {
    const b = parent.createEl("button", { text, attr: { type: "button" } });
    if (primary) b.addClass("mod-cta");
    b.addEventListener("click", e => { if (e.isTrusted && !b.disabled) run(b); });
    return b;
  }
  private status(text: string): void { this.contentEl.createEl("p", { text, attr: { role: "status" } }); }
  private controls(): HTMLElement { return this.contentEl.createDiv({ cls: "fjg-objective-review-actions fjg-objective-review-modal-actions" }); }
  private error(error: unknown): void {
    this.contentEl.empty();
    this.status(error instanceof Error ? error.message : "The AI update could not be completed.");
    const buttons = this.controls();
    this.button(buttons, "Check files again", () => void this.prepare());
    this.button(buttons, "Close", () => this.close());
  }
  private async prepare(message?: string): Promise<void> {
    const epoch = ++this.epoch;
    this.contentEl.empty();
    this.status("Checking this objective’s Files locally. Nothing is being sent.");
    try {
      const preview = await this.service.prepare(this.target);
      if (epoch !== this.epoch) return;
      if (preview.draft) this.showDraft(preview.draft);
      else this.showSelection(preview, message);
    } catch (error) { if (epoch === this.epoch) this.error(error); }
  }
  private showSelection(preview: UpdatePreview, message?: string): void {
    this.contentEl.empty();
    if (message) this.status(message);
    this.status(preview.files.length
      ? "Choose the new or changed files to send to OpenAI using your existing key. Nothing is sent until you confirm."
      : "No new or changed supported files to review. Nothing was sent.");
    if (preview.files.length) this.status("Only select files you’re authorized to share. Don’t send confidential student or personnel records without institutional approval. API charges may apply.");
    if (preview.alreadyReviewed) this.status(preview.alreadyReviewed + " unchanged files already reviewed.");
    const chosen = new Set<string>();
    const list = this.contentEl.createDiv({ cls: "fjg-ai-update-file-list" });
    for (const file of preview.files) {
      const row = list.createEl("label", { cls: "fjg-ai-update-choice" });
      const box = row.createEl("input", { type: "checkbox" });
      row.createEl("span", { text: file.path });
      box.addEventListener("change", event => {
        if (!event.isTrusted) { box.checked = chosen.has(file.digest); return; }
        if (box.checked) chosen.add(file.digest); else chosen.delete(file.digest);
        submit.textContent = chosen.size ? "Send " + chosen.size + " to OpenAI" : "Send to OpenAI";
        submit.disabled = !chosen.size || chosen.size > 12;
        count.textContent = chosen.size + " selected · up to 12 per review";
      });
    }
    if (preview.skipped.length) {
      const coverage = this.contentEl.createEl("details");
      coverage.createEl("summary", { text: preview.skipped.length + " files not eligible" });
      const items = coverage.createEl("ul");
      for (const item of preview.skipped) items.createEl("li", { text: item });
    }
    if (!preview.files.length) { this.button(this.controls(), "Close", () => this.close()); return; }
    const count = this.contentEl.createEl("p", { text: "0 selected · up to 12 per review", attr: { role: "status" } });
    const controls = this.controls();
    const submit = this.button(controls, "Send to OpenAI", () => void this.run(preview, [...chosen]), true);
    submit.disabled = true;
    this.button(controls, "Cancel", () => this.close());
  }

  private async run(preview: UpdatePreview, selection: string[]): Promise<void> {
    const epoch = ++this.epoch;
    this.contentEl.empty();
    this.status("Reviewing the selected files. A finished draft will be here when you return.");
    try {
      const draft = await this.service.run(preview, selection);
      if (epoch !== this.epoch) return;
      if (draft) this.showDraft(draft);
      else await this.prepare("The selected files were reviewed, but didn’t support a new progress update. Nothing was added to Updates.");
    } catch (error) { if (epoch === this.epoch) this.error(error); }
  }

  private showDraft(draft: UpdateDraft): void {
    this.contentEl.empty();
    this.status("Review or edit this draft before saving. Only Save update adds it to Recent Updates.");
    const area = this.contentEl.createEl("textarea", { cls: "fjg-ai-update-draft", attr: { rows: "9", "aria-label": "AI update draft" } });
    area.value = draft.notes;
    const sources = this.contentEl.createEl("details");
    sources.createEl("summary", { text: "Cited files · " + draft.sources.length });
    const items = sources.createEl("ul");
    for (const source of draft.sources) items.createEl("li", { text: source });
    const controls = this.controls();
    const finish = async (save: boolean) => {
      const text = area.value.trim();
      if (save && !text) return;
      saveButton.disabled = true;
      discard.disabled = true;
      try {
        await this.service.finish(this.target, draft.id, save ? pending => this.save(pending, text) : undefined);
        if (save) { new Notice("Update saved."); this.close(); }
        else await this.prepare("Draft discarded. These files won’t be sent again unless their contents change.");
      } catch (error) {
        new Notice(error instanceof Error ? error.message : "Could not finish the draft.", 7000);
        saveButton.disabled = !area.value.trim();
        discard.disabled = false;
      }
    };
    const saveButton = this.button(controls, "Save update", () => void finish(true), true);
    const discard = this.button(controls, "Discard draft", () => void finish(false));
    this.button(controls, "Close for now", () => this.close());
    area.addEventListener("input", () => { if (!discard.disabled) saveButton.disabled = !area.value.trim(); });
  }
}
