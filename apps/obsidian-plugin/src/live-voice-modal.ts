import { mountChatControls, mountCopyAnswer } from "./chat-controls";
import { AnswerEvidence, answerReadAllowed, mountAnswerModes, type CitedAnswer, type LiveAnswerMode } from "./live-answer";
import { mountSpokenReplies } from "./spoken-replies";
import { OBJECTIVE_CARD_VIEW } from "./objective-card-view-type";
import { Modal, Platform, type App, type TFile, type WorkspaceLeaf } from "obsidian";
import type FjgTaskManagerPlugin from "../main";
import { DashboardLiveSession, type LiveState } from "./live-session";
import { LiveObjectiveFiles, type LiveObjectiveScope } from "./live-objective-files";
import type { ReviewWorkspace } from "./objective-file-review";
import { LiveTaskTools } from "./live-tools";
import { canSplitLive, followLiveViewport } from "./live-presentation";
import { LIVE_CONVERSATION_VIEW, LiveConversationView } from "./live-conversation-view";
import { TASK_DASHBOARD_VIEW } from "./dashboard-view-type";
import { OBJECTIVES_APP_VIEW } from "./objectives-app-model";

type WorkspacePeer = { leaf: WorkspaceLeaf; view: WorkspaceLeaf["view"]; path?: string; objectiveId?: string };

const microphoneDisclosure = "Your microphone and requested objective context go to OpenAI while connected. Uses your saved API key.";
const VAULT_CONTROL_CENTER_VIEW = "fjg-vault-control-center";
const typingDisclosure = "Sending starts a paid OpenAI session using your saved key. OpenAI receives your message and requested objective context. Microphone stays off until you turn it on. Clear change requests save immediately.";

export class LiveVoiceModal extends Modal {
  private session?: DashboardLiveSession;
  private answerMode: LiveAnswerMode = "find";
  private lockAnswerMode?: (locked: boolean) => void;
  private answerEvidence?: AnswerEvidence;
  private closed = false;
  private muted = false;
  private surface: "chat" | "docking" | "workspace" = "chat";
  private opening = false;
  private launchingLane = false;
  private navigationEpoch = 0;
  private chatLeaf?: WorkspaceLeaf;
  private noteLeaf?: WorkspaceLeaf;
  private openedObjectiveId?: string;
  private launchPeer?: WorkspacePeer;
  private browsePeer?: WorkspacePeer;
  private laneRoot?: HTMLElement;
  private workspaceRoot?: HTMLElement;
  private lane?: HTMLElement;
  private laneWidth = 0;
  private stopLane?: () => void;
  private noteOnly = false;
  private conversationView?: LiveConversationView;
  private rendered = false;
  private state: LiveState = "idle";
  private showNote?: HTMLButtonElement;
  private audioHome?: HTMLElement;
  private noteBar?: HTMLElement;
  private barStatus?: HTMLElement;
  private barChat?: HTMLButtonElement;
  private barMute?: HTMLButtonElement;
  private barNote?: HTMLButtonElement;
  private barEnd?: HTMLButtonElement;
  private stopViewport?: () => void;
  private status!: HTMLElement;
  private coverage!: HTMLElement;
  private transcript!: HTMLElement;
  private conversationBody!: HTMLElement;
  private sources!: HTMLElement;
  private updates!: HTMLElement;
  private audio!: HTMLAudioElement;
  private stopSpokenReplies?: () => void;
  private playbackButton!: HTMLButtonElement;
  private startButton!: HTMLButtonElement;
  private muteButton!: HTMLButtonElement;
  private endButton!: HTMLButtonElement;
  private textInput!: HTMLInputElement;
  private textButton!: HTMLButtonElement;
  private pendingText = "";
  private lastSpeaker = "";
  private lastText?: HTMLElement;

  constructor(app: App, private plugin: FjgTaskManagerPlugin, private context: () => string, private released: () => void,
    private objectiveChat?: { objective: LiveObjectiveScope; workspace: Pick<ReviewWorkspace, "snapshot" | "readSource"> & { openSource?: (target: LiveObjectiveScope, path: string) => Promise<void>; resolveSource?: (target: LiveObjectiveScope, path: string) => Promise<TFile> }; host?: HTMLElement; onOpenSource?: () => void }) { super(app); }

  matchesObjective(scope?: LiveObjectiveScope): boolean {
    const current = this.objectiveChat?.objective;
    return scope?.id === current?.id && scope?.observedPath === current?.observedPath && scope?.actionId === current?.actionId;
  }

  onOpen(): void {
    this.titleEl.setText(this.objectiveChat ? (this.objectiveChat.objective.actionId ? "Chat with this action" : "Chat with this objective") : "Talk to Vault");
    this.modalEl.addClass("fjg-live-modal");
    this.attachMobileLayout();
    if (this.rendered) return;
    this.rendered = true;
    const root = this.contentEl;
    root.classList.toggle("fjg-live-mobile-chat", Platform.isMobile);
    const body = this.conversationBody = root.createDiv({ cls: "fjg-live-conversation-body" });
    if (this.objectiveChat) root.addClass("fjg-live-objective-chat");
    this.lockAnswerMode = mountAnswerModes(body, mode => {
      this.answerMode = mode;
      this.coverage?.empty();
      this.sources?.empty();
    });
    const info = body.createDiv({ cls: "fjg-live-info" });
    info.createEl("p", { text: this.objectiveChat
      ? `${this.objectiveChat.objective.title} · Read-only · This ${this.objectiveChat.objective.actionId ? "action" : "objective"} and its Files folder only`
      : "Ask about your objectives or say what to change. Clear requests save immediately.", cls: "fjg-live-intro" });
    info.createEl("p", { text: microphoneDisclosure, cls: "fjg-live-caption" });
    const { status, controls } = mountChatControls(body, "fjg-live-status", "fjg-live-controls", "Microphone off — press Start conversation");
    this.status = status;
    this.startButton = controls.createEl("button", { text: "Start conversation", cls: "mod-cta" });
    this.startButton.addEventListener("click", () => void this.start());
    this.muteButton = controls.createEl("button", { text: "Mute microphone", attr: { "aria-pressed": "false" } });
    this.muteButton.disabled = true;
    this.muteButton.addEventListener("click", () => {
      if (this.session?.textOnly) {
        this.muteButton.disabled = true;
        void this.session.enableMicrophone().finally(() => { if (!this.closed) this.muteButton.disabled = !this.session?.active; });
        return;
      }
      this.toggleMute();
    });
    this.endButton = controls.createEl("button", { text: "End conversation" });
    this.endButton.disabled = true;
    this.endButton.addEventListener("click", () => { this.navigationEpoch++; this.session?.end(); });
    if (this.objectiveChat) {
      controls.createEl("button", { text: "Minimize chat", attr: { type: "button", title: "Keep the conversation running while you browse files" } })
        .addEventListener("click", () => this.minimizeObjectiveChat());
    }
    this.showNote = controls.createEl("button", { text: "Show note", cls: "fjg-live-show-note" });
    this.showNote.hidden = true;
    this.showNote.addEventListener("click", () => this.revealNote());
    this.audioHome = body.createDiv();
    this.audio = this.audioHome.createEl("audio", { attr: { autoplay: "", playsinline: "", "aria-label": "Assistant voice playback" } });
    this.audio.controls = !Platform.isMobile;
    this.playbackButton = controls.createEl("button", { text: "Play replies", cls: "fjg-live-playback" });
    this.playbackButton.hidden = true;
    this.playbackButton.addEventListener("click", () => {
      if (this.audio.muted) return;
      void this.audio.play().then(() => { this.playbackButton.hidden = true; }).catch(() => {
        if (!this.closed) this.status.setText("Could not play replies yet. Try Play replies again.");
      });
    });
    this.stopSpokenReplies = mountSpokenReplies(controls.createEl("button", { text: "Speak replies", type: "button" }), this.audio, !Platform.isMobile, () => { this.playbackButton.hidden = true; });
    const scroll = body.createDiv({ cls: "fjg-live-scroll" });
    scroll.createEl("p", { text: microphoneDisclosure, cls: "fjg-live-caption fjg-live-mobile-policy" });
    scroll.createEl("p", { text: this.textDisclosure(), cls: "fjg-live-caption fjg-live-mobile-policy fjg-live-mobile-typing-policy" });
    this.coverage = scroll.createEl("p", { cls: "fjg-live-coverage", attr: { role: "status" } });
    this.transcript = scroll.createDiv({ cls: "fjg-live-transcript", attr: { role: "log", "aria-label": "Conversation transcript", "aria-live": "polite" } });
    this.transcript.createEl("p", { text: this.objectiveChat
      ? "Try: “What did the latest notes say about next steps?” Supported text is read on request. PDFs and images are not read in this chat."
      : "Try: “What is due this week?” or “Mark my budget review task completed.”", cls: "fjg-live-caption" });
    this.sources = scroll.createDiv({ cls: "fjg-live-search-results", attr: { "aria-label": "Referenced results" } });
    this.updates = scroll.createDiv({ cls: "fjg-live-updates", attr: { role: "log", "aria-label": "Saved task changes", "aria-live": "polite" } });
    this.renderTextComposer(root);
    this.watchWorkspaceLane();
  }

  private textDisclosure(): string {
    return this.objectiveChat
      ? "Sending starts a paid OpenAI session using your saved key. OpenAI receives your message and requested objective or file excerpts. Microphone stays off until you turn it on. This chat cannot make changes."
      : typingDisclosure;
  }

  private renderTextComposer(root: HTMLElement): void {
    const composer = root.createDiv({ cls: "fjg-live-composer" });
    const toggle = composer.createEl("button", { text: "Type a message", cls: "fjg-live-type-toggle", attr: { "aria-expanded": "false" } });
    const panel = composer.createDiv({ cls: "fjg-live-text-search" }); panel.hidden = true;
    const setTyping = (open: boolean) => {
      panel.hidden = !open;
      toggle.setAttribute("aria-expanded", String(open));
      root.dataset.typing = String(open);
      if (open) this.textInput.focus({ preventScroll: Platform.isMobile });
      else { this.textInput.blur(); toggle.focus({ preventScroll: true }); }
    };
    toggle.addEventListener("click", () => {
      const open = panel.hidden;
      setTyping(open);
      if (!open) void this.dockBesideCurrentView();
    });
    panel.createEl("p", { text: this.textDisclosure(), cls: "fjg-live-caption fjg-live-desktop-policy" });
    const form = panel.createEl("form", { cls: "fjg-live-search-form" });
    form.createEl("button", { text: "×", cls: "fjg-live-hide-keyboard", type: "button", attr: { "aria-label": "Hide typing" } })
      .addEventListener("click", () => { setTyping(false); void this.dockBesideCurrentView(); });
    const label = form.createEl("label");
    const inputLabel = this.objectiveChat ? (this.objectiveChat.objective.actionId ? "Message this action" : "Message this objective") : "Message your dashboard";
    label.createSpan({ text: inputLabel, cls: "fjg-live-input-label" });
    this.textInput = label.createEl("input", { type: "text", placeholder: this.objectiveChat ? (this.objectiveChat.objective.actionId ? "Ask about this action’s files…" : "Ask about this objective’s files…") : "Ask a question or request a change…", attr: { maxlength: "4000", "aria-label": inputLabel, enterkeyhint: "send", autocapitalize: "none" } });
    this.textButton = form.createEl("button", { text: "Send", type: "submit", attr: { "aria-label": "Send message" } });
    form.addEventListener("submit", event => { event.preventDefault(); void this.submitText(); });
  }

  private async submitText(): Promise<void> {
    if (this.closed || this.textButton.disabled) return;
    const text = this.textInput.value.trim();
    if (!text) { this.status.setText("Type a message before sending."); this.textInput.focus({ preventScroll: Platform.isMobile }); return; }
    if (this.session?.active) {
      this.lastText = undefined;
      if (this.session.sendText(text)) { this.answerEvidence?.clear(); this.textInput.value = ""; }
      else if (this.session.active) this.status.setText("Wait for the current request to finish before sending another message.");
      return;
    }
    this.pendingText = text;
    await this.start("text");
  }

  async start(inputMode: "voice" | "text" = "voice"): Promise<void> {
    if (this.closed || this.startButton.disabled) return;
    this.startButton.disabled = true;
    this.session?.dispose();
    this.muted = false;
    this.muteButton.setText("Mute microphone");
    this.muteButton.setAttribute("aria-pressed", "false");
    this.lastSpeaker = "";
    this.lastText = undefined;
    let session: DashboardLiveSession;
    const evidence = this.answerEvidence = this.answerMode === "answer" ? new AnswerEvidence() : undefined;
    this.lockAnswerMode?.(true);
    let publishedAnswer = false;
    const chat = this.objectiveChat;
    const scoped = chat ? new LiveObjectiveFiles(chat.objective, chat.workspace, id => this.plugin.workspaceService.getById(id),
      () => !this.closed && session.active && this.session === session) : undefined;
    const tools = scoped ? undefined : new LiveTaskTools(this.plugin.workspaceService, () => this.plugin.settings, (message) => {
      this.plugin.refreshDashboard();
      if (!this.closed) this.updates.createEl("p", { text: message });
    }, () => !this.closed && session.active, message => { if (!this.closed) this.coverage.setText(message); },
    (taskId) => this.openObjective(taskId, "voice", () => session.active && this.session === session));
    session = new DashboardLiveSession(this.audio, {
      state: (state, message) => { if (this.session === session) this.setState(state, message); },
      busy: busy => {
        if (this.closed || this.session !== session) return;
        this.textButton.disabled = busy;
        if (evidence && this.state === "connected") {
          if (busy) { publishedAnswer = false; this.coverage.setText("Looking for supporting sources…"); }
          else this.coverage.setText(publishedAnswer ? "" : "No verified answer was returned. Try a more specific question.");
        }
      },
      transcript: (speaker, delta) => { if (this.session === session && (!evidence || speaker === "You")) this.addTranscript(speaker, delta); },
      execute: async (name, args, id) => {
        if (this.closed || this.session !== session) throw new Error("Conversation ended.");
        if (evidence) {
          if (name === "publish_answer") {
            if (!session.active) throw Error("Conversation ended.");
            const answer = evidence.publish(args);
            publishedAnswer = true;
            this.renderCitedAnswer(answer);
            return { published: true, verified: answer.sources.length > 0, answer: answer.answer };
          }
          if (!answerReadAllowed(name, !!scoped)) throw Error("Answer mode cannot change or open files. Tap a source to open it.");
          const result = (scoped ? await scoped.execute(name, args) : await tools!.execute(name, args, id)) as Record<string, unknown>;
          if (this.closed || this.session !== session || !session.active) throw Error("Conversation ended.");
          if (name === "read_task" && typeof result.task_id === "string" && typeof result.title === "string") {
            const taskId = result.task_id;
            return evidence.read(result, result.title, () => this.openObjective(taskId, "reference"), this.browseObjective(taskId));
          }
          if (name === "read_current_objective" && chat) {
            return evidence.read(result, chat.objective.title, async () => {
              const task = this.plugin.workspaceService.getById(chat.objective.id);
              if (task.taskFile.path !== chat.objective.observedPath) throw Error("This objective moved.");
              if (chat.objective.actionId && task.record.subtasks.filter(action => action.id === chat.objective.actionId).length !== 1)
                throw Error("This action is no longer available.");
              if (chat.host?.isConnected) { this.minimizeObjectiveChat(); return; }
              if (chat.objective.actionId) throw Error("The action workspace has closed.");
              return this.openObjective(chat.objective.id, "reference");
            }, chat.objective.actionId ? undefined : this.browseObjective(chat.objective.id, chat.objective.observedPath));
          }
          if (name === "read_objective_file" && chat && typeof result.relative_path === "string"
              && typeof result.text === "string" && result.text.trim() && chat.workspace.openSource) {
            const path = result.relative_path;
            return evidence.read(result, path, () => this.openScopedSource(path), this.browseScopedSource(path));
          }
          return result;
        }
        if (scoped) {
          const result = await scoped.execute(name, args);
          if (!this.closed && this.session === session && session.active && name === "list_objective_files") {
            const { files } = result as { files: Array<{ relative_path: string }> };
            this.sources.empty();
            if (files.length) this.sources.createEl("p", { text: "Referenced files" });
            const list = this.sources.createEl("ul");
            for (const { relative_path } of files) {
              this.mountSourceButtons(list.createEl("li"), relative_path, () => this.openScopedSource(relative_path),
                this.browseScopedSource(relative_path));
            }
          }
          return result;
        }
        const result = await tools!.execute(name, args, id);
        if (!this.closed && this.session === session && (name === "find_tasks" || name === "read_task")) {
          const data = result as { tasks?: { task_id: string; title: string }[]; task_id?: string; title?: string };
          const tasks = data.tasks ?? (data.task_id && data.title ? [{ task_id: data.task_id, title: data.title }] : []);
          this.sources.empty();
          if (tasks.length) this.sources.createEl("p", { text: "Referenced objectives" });
          const list = this.sources.createEl("ul");
          for (const task of tasks) {
            this.mountSourceButtons(list.createEl("li"), task.title,
              () => this.openObjective(task.task_id, "reference"), this.browseObjective(task.task_id), "Open objective");
          }
        }
        return result;
      }
    }, !!scoped, !!evidence);
    this.session = session;
    // Preserve the explicit Send user gesture before the asynchronous saved-key lookup.
    try { if (inputMode === "text") session.prepareTextInput(); }
    catch {
      session.dispose();
      this.setState("error", "Could not prepare audio playback. Your draft is kept; try Send again. Microphone remains off.");
      return;
    }
    this.setState("connecting", "Connecting… Please wait before speaking.");
    try {
      const key = await this.plugin.resolveOpenAiApiKey();
      if (this.closed || this.session !== session) return;
      const { liveBackendModel, liveAnswerModel, liveAnswerReasoning, liveFindReasoning } = this.plugin.settings;
      if (evidence) await session.start(key, liveBackendModel, this.context(), inputMode, { model: liveAnswerModel, effort: liveAnswerReasoning });
      else await session.start(key, liveBackendModel, this.context(), inputMode, undefined, liveFindReasoning ?? "high");
    } catch {
      session.dispose();
      if (this.closed || this.session !== session) return;
      this.setState("error", "Could not read the saved OpenAI key. Check FJG Objective Manager settings.");
    }
  }

  private attachMobileLayout(): void {
    this.stopViewport?.();
    const win = this.containerEl.ownerDocument.defaultView;
    if (!Platform.isMobile || !win) return;
    this.containerEl.classList.toggle("fjg-live-mobile", true);
    const media = win.matchMedia("(max-width: 600px)");
    const vv = win.visualViewport;
    const update = () => {
      const keyboardVisible = !!this.textInput && this.containerEl.ownerDocument.activeElement === this.textInput
        && !!vv && Math.abs(vv.scale - 1) < 0.02 && win.innerHeight - vv.height > 100;
      // Mobile keyboards can resize only the visual viewport; never infer a fold from keyboard width.
      this.containerEl.classList.toggle("fjg-live-compact", media.matches || keyboardVisible);
      this.containerEl.classList.toggle("fjg-live-short", keyboardVisible && !!vv && vv.height < 280);
      if (!vv) return;
      this.containerEl.style.setProperty("--fjg-live-screen-height", `${vv.height}px`);
      this.containerEl.style.setProperty("--fjg-live-screen-top", `${vv.offsetTop}px`);
    };
    media.addEventListener("change", update);
    vv?.addEventListener("resize", update);
    vv?.addEventListener("scroll", update);
    update();
    this.stopViewport = () => {
      media.removeEventListener("change", update);
      vv?.removeEventListener("resize", update);
      vv?.removeEventListener("scroll", update);
      this.stopViewport = undefined;
    };
  }

  private renderCitedAnswer(answer: CitedAnswer): void {
    const card = this.sources.createEl("section", { cls: "fjg-live-cited-answer" });
    const head = card.createDiv({ cls: "fjg-chat-answer-heading" });
    head.createEl("p", { text: "Answer with sources", cls: "fjg-live-answer-heading" });
    if (answer.answer.trim()) mountCopyAnswer(head, answer.answer, answer.sources.map(({ title, quote }) => ({ label: title, quote })));
    for (const old of Array.from(this.sources.children).slice(0, -20)) old.remove();
    if (!answer.sources.length) {
      card.createEl("p", { text: "I couldn’t verify an answer in the sources available to this chat." });
      return;
    }
    card.createEl("p", { text: answer.answer, cls: "fjg-live-answer-copy" });
    const list = card.createEl("ol");
    for (const source of answer.sources) {
      const item = list.createEl("li");
      this.mountSourceButtons(item, source.title, source.open, source.browse);
      item.createEl("blockquote", { text: source.quote, cls: "fjg-live-answer-quote" });
    }
    const scroll = this.chatScroll();
    if (scroll) scroll.scrollTop += card.getBoundingClientRect().top - scroll.getBoundingClientRect().top;
  }

  private mountSourceButtons(item: HTMLElement, title: string, open: () => Promise<void>,
    browse?: () => Promise<void>, label = "Open source"): void {
    const controls = item.createDiv({ cls: "fjg-live-source-actions" });
    const button = controls.createEl("button", { text: title, attr: {
      type: "button", "aria-label": `${label}: ${title}`, ...(browse ? { title: "Shift-click to browse the containing folder" } : {})
    } });
    const run = (target: HTMLButtonElement, action: () => Promise<void>) => {
      if (this.closed || target.disabled) return;
      target.disabled = true;
      void action().catch((error) => {
        if (!this.closed) this.status.setText(error instanceof Error ? error.message : "That source could not open.");
      }).finally(() => { target.disabled = false; });
    };
    button.addEventListener("click", (event) => {
      if (event?.shiftKey && browse) {
        event.preventDefault();
        run(button, browse);
      } else run(button, open);
    });
    if (browse) {
      const folder = controls.createEl("button", { text: "Folder", attr: { type: "button", "aria-label": `Browse folder for: ${title}` } });
      folder.addEventListener("click", () => run(folder, browse));
    }
  }

  private browseObjective(id: string, expectedPath?: string): () => Promise<void> {
    // The ID is from the locally verified result, not an arbitrary tool-supplied path.
    return async () => {
      const task = this.plugin.workspaceService.getById(id);
      if (expectedPath !== undefined && task.taskFile.path !== expectedPath) throw Error("This objective moved. Reopen it and try again.");
      await this.browseFilePath(task.taskFile.path);
    };
  }

  private browseScopedSource(path: string): (() => Promise<void>) | undefined {
    const chat = this.objectiveChat;
    const resolve = chat?.workspace.resolveSource;
    if (!chat || !resolve) return undefined;
    return async () => {
      const file = await resolve.call(chat.workspace, chat.objective, path);
      await this.browseFilePath(file.path);
    };
  }

  private async browseFilePath(path: string): Promise<void> {
    if (this.closed) return;
    type Toolbar = { openFolderNavigatorForFile?: (path: string, openFile?: (path: string) => Promise<void>) => boolean };
    const registry = (this.app as App & { plugins?: { getPlugin?: (id: string) => Toolbar | null } }).plugins;
    const toolbar = registry?.getPlugin?.("fjg-note-navigator-toolbar");
    if (!toolbar?.openFolderNavigatorForFile) throw Error("Enable or update FJG Note Navigator Toolbar to browse folders.");
    if (!toolbar.openFolderNavigatorForFile(path, async (selectedPath) => {
      if (this.closed) return;
      const file = this.app.vault.getAbstractFileByPath(selectedPath);
      if (!file || file.path !== selectedPath || !("extension" in file)) throw Error("That file moved. Open its folder again.");
      await this.openBrowsedFile(file as TFile);
    })) throw Error("That containing folder is no longer available.");
  }

  private async openBrowsedFile(file: TFile): Promise<void> {
    if (this.closed || this.opening) return;
    this.opening = true;
    const epoch = this.navigationEpoch;
    const workspace = this.app.workspace;
    let chat: WorkspaceLeaf | undefined;
    let note: WorkspaceLeaf | undefined;
    const current = () => !this.closed && epoch === this.navigationEpoch;
    const allocate = (): WorkspaceLeaf => {
      const existing = new Set<WorkspaceLeaf>();
      workspace.iterateAllLeaves(leaf => existing.add(leaf));
      const leaf = workspace.getLeaf("tab");
      if (existing.has(leaf)) throw Error("Could not open a new result tab without replacing another view.");
      return leaf;
    };
    try {
      if (!this.chatLeaf && !this.objectiveChat?.host?.isConnected) {
        chat = allocate();
        await chat.setViewState({ type: LIVE_CONVERSATION_VIEW, active: false });
        if (!current()) return;
        if (!(chat.view instanceof LiveConversationView) ||
            chat.view.contentEl.ownerDocument !== this.contentEl.ownerDocument) throw Error("Keep Talk to Vault in its original window.");
      }
      if (this.app.vault.getAbstractFileByPath(file.path) !== file) throw Error("That file moved. Open its folder again.");
      const wide = this.containerEl.ownerDocument.defaultView?.matchMedia("(min-width: 760px)").matches;
      const anchor = chat ?? this.chatLeaf;
      note = wide && !Platform.isMobile && anchor && !this.lane
        ? workspace.createLeafBySplit(anchor, "vertical", false) : allocate();
      await note.openFile(file, { active: true });
      if (!current()) return;
      if (chat) { this.transferToWorkspace(chat); chat = undefined; }
      this.browsePeer = { leaf: note, view: note.view,
        path: note.view.getState().file === file.path ? file.path : undefined };
      const selected = note;
      note = undefined;
      await workspace.revealLeaf(selected);
      if (!current()) return;
      this.afterScopedSourceOpen();
      this.noteOnly = false;
      this.watchWorkspaceLane();
    } finally {
      note?.detach();
      if (chat && chat !== this.chatLeaf) chat.detach();
      this.opening = false;
    }
  }

  private async openScopedSource(path: string): Promise<void> {
    const chat = this.objectiveChat;
    if (!chat?.workspace.openSource) throw Error("That source is no longer available.");
    await chat.workspace.openSource(chat.objective, path);
    this.afterScopedSourceOpen();
  }

  private afterScopedSourceOpen(): void {
    if (this.closed) return;
    const chat = this.objectiveChat;
    if (chat?.host?.isConnected) chat.onOpenSource?.();
    const current = this.activePeer(true);
    if (current) this.browsePeer = current;
    this.updatePeerControls();
  }

  private async openObjective(taskId: string, _origin: "voice" | "reference", active: () => boolean = () => true): Promise<void> {
    if (this.closed || this.opening || !active()) throw new Error("Conversation ended or an objective is already opening.");
    this.opening = true;
    const epoch = ++this.navigationEpoch;
    let createdChat: WorkspaceLeaf | undefined;
    let createdNote: WorkspaceLeaf | undefined;
    const current = () => !this.closed && this.navigationEpoch === epoch && active();
    try {
      const workspace = this.app.workspace;
      // Resolve identity locally again, never a model-supplied file path or arbitrary native tab.
      const task = this.plugin.workspaceService.getById(taskId);
      if (!this.chatLeaf) {
        createdChat = workspace.getLeaf("tab");
        await createdChat.setViewState({ type: LIVE_CONVERSATION_VIEW, active: false });
        if (!current()) throw new Error("Objective opening was cancelled. Your chat was not restarted.");
        if (!(createdChat.view instanceof LiveConversationView)) throw new Error("Chat pane is unavailable.");
        if (createdChat.view.contentEl.ownerDocument !== this.contentEl.ownerDocument) throw new Error("Keep Talk to Vault in its original window.");
      }
      const chat = this.chatLeaf ?? createdChat!;
      let note = this.noteLeaf;
      // Reuse only a leaf that still contains the selected objective card. If the
      // owner navigated it elsewhere, open another leaf rather than replacing their work.
      if (note && (!workspace.getLeavesOfType(OBJECTIVE_CARD_VIEW).includes(note) || note.view.getState().objectiveId !== this.openedObjectiveId || note.getViewState().pinned)) note = undefined;
      if (!note) {
        const wide = this.containerEl.ownerDocument.defaultView?.matchMedia("(min-width: 760px)").matches;
        createdNote = wide && !Platform.isMobile && !this.lane ? workspace.createLeafBySplit(chat, "vertical", false) : workspace.getLeaf("tab");
        note = createdNote;
      }
      if (!current()) throw new Error("Objective opening was cancelled. Your chat was not restarted.");
      const fresh = this.plugin.workspaceService.getById(taskId);
      if (fresh.taskFile !== task.taskFile) throw new Error("Objective changed; search again.");
      await this.plugin.showVoiceObjective(note, taskId, fresh.taskFile);
      if (!current()) throw new Error("Objective opening was cancelled. Your chat was not restarted.");
      this.noteLeaf = note;
      this.openedObjectiveId = taskId;
      createdNote = undefined;
      if (createdChat) {
        this.transferToWorkspace(createdChat);
        createdChat = undefined;
      }
      this.updatePeerControls();
      await workspace.revealLeaf(note);
      if (!current()) throw new Error("Objective opening was cancelled. Your chat was not restarted.");
      this.noteOnly = false;
      this.watchWorkspaceLane();
      createdChat = createdNote = undefined;
    } finally {
      // Only new leaves from this operation are removed after a failed/cancelled transfer.
      // Never detach a user's pre-existing native note or unrelated workspace leaf.
      if (createdNote && createdNote !== this.noteLeaf) createdNote.detach();
      if (createdChat && createdChat !== this.chatLeaf) createdChat.detach();
      this.opening = false;
    }
  }

  private ensureNoteBar(): void {
    if (this.closed || this.noteBar) return;
    const doc = this.contentEl.ownerDocument;
    this.noteBar = (this.objectiveChat?.host ?? doc.body).createDiv({ cls: "fjg-live-note-bar fjg-live-workspace-switch", attr: { "aria-label": this.objectiveChat ? "Objective chat controls" : "Talk to Vault controls", role: "group" } });
    this.barStatus = this.noteBar.createSpan({ cls: "fjg-live-note-status", attr: { role: "status", "aria-live": "polite" } });
    this.barChat = this.noteBar.createEl("button", { text: this.objectiveChat ? "Show chat" : "Chat", attr: { "aria-label": this.objectiveChat ? "Restore objective chat" : "Return to Talk to Vault conversation" } });
    this.barChat.addEventListener("click", () => this.restore());
    this.barNote = this.noteBar.createEl("button", { text: "Note", attr: { "aria-label": "Show note" } });
    this.barNote.addEventListener("click", () => this.revealNote());
    if (this.objectiveChat) this.barNote.hidden = true;
    this.barMute = this.noteBar.createEl("button", { text: "Mute", attr: { "aria-label": "Mute microphone", "aria-pressed": "false" } });
    this.barMute.addEventListener("click", () => this.toggleMute());
    this.barEnd = this.noteBar.createEl("button", { text: "End", attr: { "aria-label": "End conversation" } });
    this.barEnd.addEventListener("click", () => {
      if (this.state === "connecting" || this.state === "connected") { this.navigationEpoch++; this.session?.end(); }
      else if (this.state !== "ending") this.close();
    });
    this.updateNoteBar();
  }

  /** Use the existing real workspace view; never open or read a file merely to lay out chat. */
  private activePeer(visibleOnly = false): WorkspacePeer | undefined {
    const { workspace } = this.app;
    const leaf = workspace.getMostRecentLeaf?.(workspace.rootSplit);
    const view = leaf?.view, container = view?.containerEl;
    if (!leaf || !view || !container || !this.workspaceRoot?.contains(container)) return;
    if (visibleOnly && !container.getClientRects().length) return;
    const kind = view.getViewType();
    if (leaf === this.chatLeaf || kind === LIVE_CONVERSATION_VIEW || kind === "empty") return;
    const path = (kind === "markdown" || this.objectiveChat) ? view.getState?.().file : undefined;
    if (typeof path === "string" && path) return { leaf, view, path };
    if (kind === TASK_DASHBOARD_VIEW || kind === OBJECTIVES_APP_VIEW || kind === OBJECTIVE_CARD_VIEW || kind === VAULT_CONTROL_CENTER_VIEW) return { leaf, view };
  }

  private peerStillValid(peer: WorkspacePeer): boolean {
    return this.app.workspace.getLeavesOfType(peer.view.getViewType()).includes(peer.leaf)
      && peer.leaf.view === peer.view && (peer.path === undefined || peer.view.getState().file === peer.path)
      && (peer.objectiveId === undefined || peer.view.getState().objectiveId === peer.objectiveId);
  }

  private get returnPeer(): WorkspacePeer | undefined {
    if (this.browsePeer && this.peerStillValid(this.browsePeer)) return this.browsePeer;
    if (this.noteLeaf && this.app.workspace.getLeavesOfType(OBJECTIVE_CARD_VIEW).includes(this.noteLeaf)
        && this.noteLeaf.view.getState().objectiveId === this.openedObjectiveId) {
      return { leaf: this.noteLeaf, view: this.noteLeaf.view, objectiveId: this.openedObjectiveId };
    }
    if (this.launchPeer && this.peerStillValid(this.launchPeer)) return this.launchPeer;
  }

  private updatePeerControls(): void {
    const peer = this.returnPeer;
    const noun = peer?.view.getViewType() === OBJECTIVE_CARD_VIEW ? "objective" : peer?.path ? "note" : "dashboard";
    if (this.showNote) {
      this.showNote.hidden = !!this.objectiveChat || !peer;
      this.showNote.setText("Show " + noun);
    }
    if (this.barNote) {
      this.barNote.hidden = !!this.objectiveChat || !peer;
      this.barNote.setText(noun.charAt(0).toUpperCase() + noun.slice(1));
      this.barNote.setAttribute("aria-label", "Show " + noun);
    }
  }

  private revealNote(): void {
    this.noteOnly = true; this.unmountWorkspaceLane();
    if (this.closed) return;
    const peer = this.returnPeer;
    if (!peer) {
      this.status.setText("The opened result was closed or changed. Choose the objective again; your chat is still here.");
      this.restore();
      return;
    }
    void this.app.workspace.revealLeaf(peer.leaf);
  }

  private minimizeObjectiveChat(): void {
    if (this.closed) return;
    const current = this.activePeer(true);
    if (current) this.browsePeer = current;
    this.noteOnly = true;
    this.textInput.blur();
    this.unmountWorkspaceLane();
    // Keep the currently visible file selected. Only switch tabs if chat itself is foreground.
    if (this.chatLeaf) {
      if (current || this.objectiveChat?.host) {
        this.barChat?.focus({ preventScroll: true });
      } else if (this.returnPeer) void this.app.workspace.revealLeaf(this.returnPeer.leaf);
      else { this.restore(); this.status.setText("Open a file or the dashboard before minimizing chat."); }
    } else {
      void this.dockBesideCurrentView();
    }
  }

  restore(): void {
    if (this.closed) return;
    if (this.objectiveChat) {
      const current = this.activePeer(true);
      if (current) this.browsePeer = current;
    }
    this.noteOnly = false;
    if (this.mountWorkspaceLane()) return;
    if (this.chatLeaf) void this.app.workspace.revealLeaf(this.chatLeaf);
    else void this.dockBesideCurrentView();
  }

  private transferToWorkspace(chat: WorkspaceLeaf): void {
    if (!(chat.view instanceof LiveConversationView)) throw new Error("Chat pane is unavailable.");
    const view = chat.view;
    view.attachConversation(this.contentEl, () => {
      // An Obsidian view replacement may close this ItemView. Never detach the replacement.
      this.chatLeaf = undefined; this.conversationView = undefined; this.close();
    });
    this.chatLeaf = chat;
    this.conversationView = view;
    this.contentEl.addClass("fjg-live-pane-content");
    this.surface = "docking";
    this.shouldRestoreSelection = false;
    if (this.containerEl.ownerDocument.activeElement === this.textInput) this.textInput.blur();
    super.close();
    // The modal's delayed onClose only completes this ownership transfer.
    this.ensureNoteBar();
  }

  private laneAvailable(): boolean {
    const root = this.laneRoot;
    return !this.closed && !this.noteOnly && !!root?.isConnected
      && (this.objectiveChat?.host ? this.laneWidth > 0 : canSplitLive(this.laneWidth, !!this.lane))
      && !root.querySelector(":scope > .fjgduo-vault-live-split-pane");
  }

  private async dockBesideCurrentView(): Promise<void> {
    if (this.surface !== "chat" || this.opening || this.launchingLane || (!this.objectiveChat && !this.laneAvailable())
        || this.contentEl.ownerDocument.activeElement === this.textInput) return;
    const peer = this.activePeer(true);
    if (!peer) {
      if (this.objectiveChat && this.noteOnly) {
        this.noteOnly = false;
        this.status.setText("Open a file or the dashboard before minimizing chat.");
      }
      return;
    }
    this.launchingLane = true;
    const epoch = this.navigationEpoch;
    let chat: WorkspaceLeaf | undefined;
    try {
      const { workspace } = this.app;
      const existing = new Set<WorkspaceLeaf>();
      workspace.iterateAllLeaves?.(leaf => existing.add(leaf));
      const candidate = workspace.getLeaf("tab");
      if (existing.has(candidate)) return; // getLeaf("tab") may reuse a pre-existing empty tab.
      chat = candidate;
      await chat.setViewState({ type: LIVE_CONVERSATION_VIEW, active: false });
      const active = workspace.getMostRecentLeaf?.(workspace.rootSplit);
      if (this.navigationEpoch !== epoch || this.opening || this.surface !== "chat" || (!this.objectiveChat && !this.laneAvailable())
          || this.contentEl.ownerDocument.activeElement === this.textInput || !this.peerStillValid(peer)
          || (active !== peer.leaf && active !== chat)) return;
      this.launchPeer = peer;
      this.transferToWorkspace(chat);
      chat = undefined;
      this.updatePeerControls();
      const split = this.mountWorkspaceLane();
      if (this.objectiveChat && !split && !this.objectiveChat.host) {
        await workspace.revealLeaf(this.noteOnly ? peer.leaf : this.chatLeaf!);
      }
    } catch {
      // Keep the original working modal if the host can't supply a native pane.
    } finally {
      if (chat?.view instanceof LiveConversationView || chat?.view.getViewType() === "empty") chat.detach();
      this.launchingLane = false;
    }
  }

  private watchWorkspaceLane(): void {
    if (this.closed) return;
    if (this.stopLane) { this.mountWorkspaceLane(); return; }
    const workspace = this.app.workspace.containerEl?.querySelector<HTMLElement>(".workspace-split.mod-root");
    if (!workspace?.isConnected || workspace.ownerDocument !== this.contentEl.ownerDocument) return;
    this.workspaceRoot = workspace;
    const root = this.objectiveChat?.host ?? workspace;
    if (!root.isConnected || root.ownerDocument !== workspace.ownerDocument) return;
    this.laneRoot = root;
    this.stopLane = followLiveViewport(root, width => {
      this.laneWidth = width;
      if (this.closed) return;
      if (!this.laneAvailable()) {
        const focused = !!this.lane?.contains(root.ownerDocument.activeElement);
        this.unmountWorkspaceLane();
        if (focused && this.chatLeaf && !this.objectiveChat?.host) void this.app.workspace.revealLeaf(this.chatLeaf);
        if (this.objectiveChat && !this.chatLeaf) void this.dockBesideCurrentView();
      } else if (this.chatLeaf) this.mountWorkspaceLane();
      else void this.dockBesideCurrentView();
    }, !this.objectiveChat?.host);
  }

  /** Closing an older objective dialog should not close the tab that owns its chat. */
  releaseObjectiveHost(host: HTMLElement): void {
    if (this.closed || this.objectiveChat?.host !== host) return;
    this.unmountWorkspaceLane();
    this.stopLane?.(); this.stopLane = undefined;
    this.objectiveChat.host = undefined;
    if (this.noteBar) this.contentEl.ownerDocument.body.appendChild(this.noteBar);
    this.watchWorkspaceLane();
  }

  private mountWorkspaceLane(): boolean {
    const root = this.laneRoot;
    if (!root || !this.chatLeaf || !this.conversationView || !this.laneAvailable()) return false;
    const { workspace } = this.app;
    const active = workspace.getMostRecentLeaf?.(workspace.rootSplit);
    const returnPeer = this.returnPeer;
    if (active === this.chatLeaf && !returnPeer) return false;
    const compactHost = !!this.objectiveChat?.host && !canSplitLive(this.laneWidth, root.classList.contains("fjg-live-inline-wide"));
    if (this.objectiveChat?.host) root.classList.toggle("fjg-live-inline-wide", !compactHost);
    const prop = "--fjg-live-lane-pane-width";
    const width = compactHost ? `${Math.round(this.laneWidth)}px` : `${Math.round(Math.max(288, Math.min(390, this.laneWidth * 0.42)))}px`;
    if (root.style.getPropertyValue(prop) !== width) root.style.setProperty(prop, width);
    if (!this.lane) {
      root.classList.add("fjg-live-lane-root");
      this.lane = root.createEl("aside", { cls: "fjg-live-lane", attr: { "aria-label": this.objectiveChat ? "Objective conversation" : "Talk to Vault conversation" } });
      const header = this.lane.createDiv({ cls: "fjg-live-lane-header" });
      header.createEl("h2", { text: this.objectiveChat ? (this.objectiveChat.objective.actionId ? "Chat with this action" : "Chat with this objective") : "Talk to Vault" });
      header.createEl("button", { text: "Close", attr: { "aria-label": "Close conversation" } }).addEventListener("click", () => this.close());
      this.lane.appendChild(this.contentEl);
    }
    // The owner may have selected Chat in the compact tab group. Show the already
    // requested note in-place; never create a duplicate editor or move its DOM.
    if (this.noteBar) this.noteBar.hidden = true;
    if (active === this.chatLeaf && returnPeer) void workspace.revealLeaf(returnPeer.leaf);
    return true;
  }

  private unmountWorkspaceLane(): void {
    if (!this.lane) return;
    this.conversationView?.contentEl.appendChild(this.contentEl);
    this.lane.remove(); this.lane = undefined;
    if (this.noteBar) this.noteBar.hidden = false;
    this.laneRoot?.classList.remove("fjg-live-lane-root", "fjg-live-inline-wide");
    this.laneRoot?.style.removeProperty("--fjg-live-lane-pane-width");
  }

  private toggleMute(): void {
    if (!this.session?.active || this.session.textOnly) return;
    this.muted = !this.muted;
    this.session.mute(this.muted);
    this.muteButton.setText(this.muted ? "Unmute microphone" : "Mute microphone");
    this.muteButton.setAttribute("aria-pressed", String(this.muted));
    this.status.setText(this.muted ? "Microphone muted" : "Ready — start speaking");
    this.updateNoteBar();
  }

  private updateNoteBar(): void {
    if (!this.barStatus || !this.barMute || !this.barEnd) return;
    const live = this.state === "connected";
    const voice = live && !this.session?.textOnly;
    this.barStatus.setText(voice ? (this.muted ? "Mic muted" : "Mic live") : live ? "Mic off" :
      this.state === "connecting" ? "Connecting" : this.state === "ending" ? "Ending" : "Chat paused");
    this.barMute.hidden = !voice;
    this.barMute.setText(this.muted ? "Unmute" : "Mute");
    this.barMute.setAttribute("aria-label", this.muted ? "Unmute microphone" : "Mute microphone");
    this.barMute.setAttribute("aria-pressed", String(this.muted));
    const canEnd = live || this.state === "connecting" || this.state === "ending";
    this.barEnd.setText(canEnd ? "End" : "Close");
    this.barEnd.setAttribute("aria-label", canEnd ? "End conversation" : "Close conversation");
    this.barEnd.disabled = this.state === "ending";
  }

  private removeNoteBar(): void {
    this.noteBar?.remove();
    this.noteBar = this.barStatus = this.barChat = this.barMute = this.barEnd = this.barNote = undefined;
  }

  override close(): void {
    if (this.closed) return;
    const nativeOpen = this.surface === "chat";
    this.finish();
    if (nativeOpen) super.close();
  }

  onClose(): void {
    this.stopViewport?.();
    if (!this.closed && this.surface === "docking") {
      this.surface = "workspace";
      return;
    }
    this.finish();
  }

  private finish(): void {
    if (this.closed) return;
    this.closed = true;
    this.stopSpokenReplies?.();
    this.navigationEpoch++;
    this.unmountWorkspaceLane(); this.stopLane?.(); this.stopLane = undefined;
    this.conversationView?.releaseConversation();
    if (this.chatLeaf?.view === this.conversationView) this.chatLeaf?.detach();
    this.chatLeaf = undefined;
    this.pendingText = "";
    this.stopViewport?.();
    this.session?.end();
    this.removeNoteBar();
    this.released();
  }

  shutdown(): void { this.close(); this.session?.dispose(); }

  private setState(state: LiveState, message: string): void {
    if (this.closed) return;
    this.state = state;
    this.lockAnswerMode?.(["connecting", "connected", "ending"].includes(state));
    this.contentEl.dataset.state = state;
    this.status.setText(message);
    this.status.dataset.state = state;
    this.playbackButton.hidden = this.audio.muted || state !== "connected" || !message.includes("Press play below");
    this.startButton.setText(state === "connecting" ? "Connecting…" : state === "connected" ? "Conversation active" : "Start conversation");
    this.status.setAttribute("aria-busy", String(state === "connecting"));
    this.startButton.disabled = ["connecting", "connected", "ending"].includes(state);
    this.endButton.disabled = !["connecting", "connected"].includes(state);
    this.muteButton.disabled = state !== "connected";
    this.muteButton.setText(this.session?.textOnly ? "Turn on microphone" : this.muted ? "Unmute microphone" : "Mute microphone");
    this.textButton.disabled = ["connecting", "ending"].includes(state) || (state === "connected" && !this.session?.acceptingText);
    if (["error", "ended"].includes(state)) this.pendingText = "";
    this.updateNoteBar();
    if (state === "connected" && this.pendingText && this.session?.acceptingText) {
      const text = this.pendingText; this.pendingText = "";
      this.lastText = undefined;
      if (this.session.sendText(text) && this.textInput.value.trim() === text) this.textInput.value = "";
    }
  }

  private chatScroll(): HTMLElement | null {
    return Platform.isMobile && this.contentEl.dataset.typing === "true"
      ? this.conversationBody : this.transcript.parentElement;
  }

  private addTranscript(speaker: "You" | "Assistant", delta: string): void {
    if (this.closed) return;
    if (!this.lastText || speaker !== this.lastSpeaker) {
      const line = this.transcript.createEl("p");
      line.createEl("strong", { text: `${speaker}: ` });
      this.lastText = line.createSpan();
      this.lastSpeaker = speaker;
    }
    this.lastText.appendText(delta);
    while (this.transcript.children.length > 80) this.transcript.firstElementChild?.remove();
    if (!this.containerEl.classList.contains("fjg-live-mobile") && !(this.objectiveChat && this.chatLeaf)) this.transcript.scrollTop = this.transcript.scrollHeight;
    else if (!this.sources.childElementCount || speaker === "You") {
      const scroll = this.chatScroll();
      if (scroll && this.transcript.getBoundingClientRect().bottom > scroll.getBoundingClientRect().bottom)
        scroll.scrollTop += this.transcript.getBoundingClientRect().bottom - scroll.getBoundingClientRect().bottom;
    }
  }
}
