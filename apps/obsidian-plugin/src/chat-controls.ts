let sequence = 0;
const prefix = Math.random().toString(36).slice(2, 8);

/** Collapse only voice/session controls, never the conversation, composer or status. */
export function mountChatControls(root: HTMLElement, statusClass: string, controlsClass: string, initialStatus: string) {
  const bar = root.createDiv({ cls: "fjg-chat-control-bar" });
  const status = bar.createEl("p", { cls: statusClass, text: initialStatus, attr: { role: "status", "aria-live": "polite" } });
  const actions = bar.createDiv({ cls: "fjg-chat-control-actions" });
  const id = `fjg-chat-controls-${prefix}-${++sequence}`;
  const toggle = actions.createEl("button", { cls: "fjg-chat-control-toggle", text: "Hide controls",
    attr: { type: "button", "aria-expanded": "true", "aria-controls": id, "data-ignore-swipe": "" } });
  const controls = root.createDiv({ cls: controlsClass + " fjg-chat-control-panel",
    attr: { id, role: "group", "aria-label": "Conversation controls" } });
  toggle.addEventListener("click", () => {
    controls.hidden = !controls.hidden;
    toggle.setAttribute("aria-expanded", String(!controls.hidden));
    toggle.setText(controls.hidden ? "Show controls" : "Hide controls");
  });
  return { status, controls, actions };
}

export function formatCitedAnswer(answer: string, sources: readonly { label: string; quote: string }[]): string {
  return sources.length
    ? answer + "\n\nSources\n" + sources.map(({ label, quote }, i) => `[${i + 1}] ${label}\n${quote}`).join("\n\n")
    : answer;
}

/** Writes only after a user click, scoped to the document that owns the chat. */
export function mountCopyAnswer(parent: HTMLElement, answer: string, sources: readonly { label: string; quote: string }[]) {
  const button = parent.createEl("button", { cls: "fjg-chat-copy-answer", text: "Copy answer",
    attr: { type: "button", "data-ignore-swipe": "" } });
  const feedback = parent.createSpan({ cls: "fjg-chat-copy-feedback", attr: { role: "status", "aria-live": "polite" } });
  button.addEventListener("click", async () => {
    const text = formatCitedAnswer(answer, sources);
    const document = button.ownerDocument;
    const clipboard = document.defaultView?.navigator?.clipboard;
    let copied = false;
    if (clipboard?.writeText) {
      try { await clipboard.writeText(text); copied = true; } catch { /* Try the embedded WebView fallback. */ }
    }
    if (!copied) {
      const previous = document.activeElement as HTMLElement | null;
      const input = document.createElement("textarea");
      input.value = text;
      input.readOnly = true;
      input.setAttribute("aria-label", "Answer with sources to copy");
      input.className = "fjg-chat-copy-buffer";
      document.body.appendChild(input);
      try {
        input.focus({ preventScroll: true });
        input.select();
        input.setSelectionRange(0, text.length);
        copied = document.execCommand("copy");
      } catch { /* Offer a selectable copy if clipboard access is blocked. */ }
      finally { input.remove(); previous?.focus({ preventScroll: true }); }
    }
    feedback.setText(copied ? "Copied" : "Clipboard unavailable. Touch and hold the text below to copy.");
    if (!copied && !parent.querySelector(".fjg-chat-manual-copy")) {
      const manual = parent.createEl("textarea", { cls: "fjg-chat-manual-copy",
        attr: { readonly: "", "aria-label": "Answer with sources to copy", rows: "4", "data-ignore-swipe": "" } });
      manual.value = text;
    }
  });
}
