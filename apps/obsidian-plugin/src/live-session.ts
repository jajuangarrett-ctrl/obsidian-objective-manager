import { ANSWER_TOOL, ANSWER_VOICE_INSTRUCTIONS, DEFAULT_ANSWER_MODEL, type AnswerBackend, type AnswerReasoningEffort, answerInstructions, answerReadAllowed } from "./live-answer";
import { Platform, requestUrl } from "obsidian";
import { backendInstructions, LIVE_INSTRUCTIONS, LIVE_TOOLS, LiveToolLoop } from "./live-tools";

import { LIVE_OBJECTIVE_INSTRUCTIONS, LIVE_OBJECTIVE_TOOLS, objectiveBackendInstructions } from "./live-objective-files";

export type LiveState = "idle" | "connecting" | "connected" | "ending" | "ended" | "error";
export interface LiveCallbacks {
  state: (state: LiveState, message: string) => void;
  transcript: (speaker: "You" | "Assistant", delta: string) => void;
  busy?: (busy: boolean) => void;
  execute: (name: string, args: string, id: string) => Promise<unknown>;
}

export function liveRequest(sdp: string, backendModel: string, context: string, objectiveOnly = false, answerOnly = false, answerBackend: AnswerBackend = {}, findReasoning?: AnswerReasoningEffort) {
  return { session: { model: "gpt-live-1", instructions: answerOnly ? ANSWER_VOICE_INSTRUCTIONS : objectiveOnly ? LIVE_OBJECTIVE_INSTRUCTIONS : LIVE_INSTRUCTIONS,
    delegation: { type: "responses", responses: { model: answerOnly ? (answerBackend.model?.trim() || DEFAULT_ANSWER_MODEL) : backendModel, instructions: answerOnly ? answerInstructions(context, objectiveOnly) : objectiveOnly ? objectiveBackendInstructions(context) : backendInstructions(context),
      tools: answerOnly ? [...(objectiveOnly ? LIVE_OBJECTIVE_TOOLS : LIVE_TOOLS).filter(tool => answerReadAllowed(tool.name, objectiveOnly)), ANSWER_TOOL] : objectiveOnly ? LIVE_OBJECTIVE_TOOLS : LIVE_TOOLS, tool_choice: "auto", parallel_tool_calls: false, max_output_tokens: answerOnly ? 6000 : 1800,
      ...(answerOnly ? { reasoning: { effort: answerBackend.effort ?? "high" } } : findReasoning ? { reasoning: { effort: findReasoning } } : {}) } } },
    transport: { type: "webrtc", sdp } };
}

/** Runs in Obsidian's trusted plugin runtime, using its native HTTP API for the saved key. */
export class DashboardLiveSession {
  private backendBusy = false;
  private pendingResponses = 0;
  private responses = new Map<string, { started: boolean; finished: boolean; settled: boolean }>();
  private currentResponses = new Map<string, string>();
  private inputMode: "voice" | "text" = "voice";
  private silentContext?: AudioContext;
  private silentSource?: OscillatorNode;
  private silentStream?: MediaStream;
  private silentResume?: Promise<void>;
  private silentResumeError?: unknown;
  private peer?: RTCPeerConnection;
  private channel?: RTCDataChannel;
  private microphone?: MediaStream;
  private ready = false;
  private sessionStarted = false;
  private readinessTimer?: ReturnType<typeof setTimeout>;
  private audioStableSince = 0;
  private lastAudioBytes = 0;
  private lastAudioProgress = 0;
  private playbackBlocked = false;
  private disposed = false;
  private ending = false;
  private timer?: ReturnType<typeof setTimeout>;
  private loop: LiveToolLoop;
  constructor(private audio: HTMLAudioElement, private callbacks: LiveCallbacks, private objectiveOnly = false, private answerOnly = false) {
    this.loop = new LiveToolLoop(callbacks.execute, (event) => this.send(event));
  }
  get active(): boolean { return this.ready && !this.disposed && !this.ending; }

  /** Call in the original Send/Type click, before awaiting key lookup (iOS activation). */
  prepareTextInput(): void {
    if (this.disposed || this.silentContext) return;
    const context = this.silentContext = new AudioContext();
    const destination = context.createMediaStreamDestination();
    this.silentStream = destination.stream;
    const source = this.silentSource = context.createOscillator();
    const gain = context.createGain(); gain.gain.value = 0;
    source.connect(gain); gain.connect(destination); source.start();
    // Attach a rejection handler immediately, even if key lookup has not finished.
    this.silentResume = context.resume().catch(error => { this.silentResumeError = error; });
  }

  async start(apiKey: string, backendModel: string, context: string, inputMode: "voice" | "text" = "voice", answerBackend?: AnswerBackend, findReasoning?: AnswerReasoningEffort): Promise<void> {
    if (this.disposed) return;
    this.inputMode = inputMode;
    this.callbacks.state("connecting", inputMode === "text" ? "Connecting for typed messages and spoken replies… Microphone off." : "Connecting… Please wait before speaking.");
    try {
      if (!apiKey.trim()) throw new Error("Add your OpenAI API key in FJG Task Manager settings.");
      if ((inputMode === "voice" && !navigator.mediaDevices?.getUserMedia) || typeof RTCPeerConnection === "undefined") throw new Error("Live voice is not supported on this device.");
      const peer = this.peer = new RTCPeerConnection();
      peer.addEventListener("track", (event) => {
        if (this.disposed || this.ending) return;
        this.audio.srcObject = new MediaStream([event.track]);
        void this.audio.play().catch(() => {
          if (this.audio.muted) return;
          this.playbackBlocked = true;
          if (this.active) this.callbacks.state("connected", this.textOnly ? "Ready to type. Microphone off. Press play below to hear replies." : "Ready — start speaking. Press play below to hear replies.");
        });
      });
      // Start from the user's click; never automatically reopen a microphone after disconnecting.
      let microphone: MediaStream;
      if (inputMode === "text") {
        // Reuse the silent track primed by the original user gesture, if provided.
        this.prepareTextInput();
        let resumeTimer: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([
          this.silentResume!,
          new Promise<never>((_, reject) => { resumeTimer = setTimeout(() => reject(new Error("Audio playback could not start. Close this panel and try Type a message again.")), 10000); })
        ]).finally(() => clearTimeout(resumeTimer));
        if (this.silentResumeError || this.silentContext?.state !== "running") throw new Error("Audio playback could not start. Close this panel and try Type a message again.");
        microphone = this.silentStream!;
      } else {
        microphone = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      }
      if (this.disposed) { microphone.getTracks().forEach((track) => track.stop()); return; }
      this.microphone = microphone;
      for (const track of microphone.getAudioTracks()) peer.addTrack(track, microphone);
      const channel = this.channel = peer.createDataChannel("oai-events");
      channel.addEventListener("message", ({ data }) => {
        try { this.onEvent(JSON.parse(data)); }
        catch { this.fail("The voice connection returned an unreadable event."); }
      });
      channel.addEventListener("close", () => {
        if (!this.disposed) this.fail("Voice connection closed. Any saved changes remain saved. Start again to reconnect.");
      });
      peer.addEventListener("connectionstatechange", () => {
        if (!this.disposed && ["failed", "disconnected"].includes(peer.connectionState)) this.fail("Voice disconnected. Any saved changes remain saved. Start again to reconnect.");
      });
      await peer.setLocalDescription(await peer.createOffer());
      await this.waitForIce(peer);
      if (this.disposed) return;
      const sdp = peer.localDescription?.sdp;
      if (!sdp) throw new Error("Could not prepare the microphone connection.");
      this.timer = setTimeout(() => this.fail("Voice connection timed out. Check your network and API model access, then try again."), 30000);
      const response = await requestUrl({ url: "https://api.openai.com/v1/live/sessions", method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify(liveRequest(sdp, backendModel, context, this.objectiveOnly, this.answerOnly, answerBackend, findReasoning)), throw: false });
      if (this.disposed) return;
      if (response.status >= 400) {
        const modeModelHint = (this.answerOnly || findReasoning) && (response.status === 400 || response.status === 403 || response.status === 404)
          ? `Check ${this.answerOnly ? "Answer" : "Find files"} model access and supported reasoning effort in Objective Manager settings. No alternate model was tried.` : "";
        const hint = modeModelHint || (response.status === 401 ? "Check your saved OpenAI API key." : response.status === 403 || response.status === 404 ? "Check that your OpenAI project has GPT-Live-1 and backend model access." : response.status === 429 ? "Check your OpenAI quota or try again later." : "Try again after checking your OpenAI account and network.");
        throw new Error(`Voice connection failed (HTTP ${response.status}). ${hint}`);
      }
      if (typeof response.json?.transport?.sdp !== "string") throw new Error("OpenAI did not return a voice connection answer.");
      await peer.setRemoteDescription({ type: "answer", sdp: response.json.transport.sdp });
      // POST starts the session. Wait for session.started; never send session.start.
    } catch (error) {
      if (!this.disposed) this.fail(error instanceof Error && error.name === "NotAllowedError"
        ? "Microphone access was denied. Allow Obsidian microphone access in system settings and try again."
        : error instanceof Error ? error.message : "Could not connect voice.");
    }
  }

  async enableMicrophone(): Promise<void> {
    if (!this.active || !this.textOnly) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      if (!this.active) { stream.getTracks().forEach(track => track.stop()); return; }
      const sender = this.peer?.getSenders().find(sender => sender.track?.kind === "audio");
      if (!sender) { stream.getTracks().forEach(track => track.stop()); throw new Error("No audio sender"); }
      try { await sender.replaceTrack(stream.getAudioTracks()[0]); }
      catch (error) { stream.getTracks().forEach(track => track.stop()); throw error; }
      if (!this.active) { stream.getTracks().forEach(track => track.stop()); return; }
      this.microphone?.getTracks().forEach(track => track.stop());
      this.microphone = stream;
      this.silentSource?.stop(); this.silentSource = undefined;
      void this.silentContext?.close().catch(() => {}); this.silentContext = undefined;
      this.inputMode = "voice";
      this.ready = false; this.audioStableSince = 0; this.lastAudioBytes = 0;
      this.callbacks.state("connecting", "Warming up microphone… Please wait before speaking.");
      this.timer = setTimeout(() => this.fail("Microphone did not become ready. Ended the connection."), 30000);
      void this.checkAudioReady();
    } catch {
      if (this.active) this.callbacks.state("connected", "Could not turn on microphone. You can continue typing.");
    }
  }

  get textOnly(): boolean { return this.inputMode === "text"; }
  get acceptingText(): boolean { return this.active && !this.backendBusy && this.channel?.readyState === "open"; }

  sendText(text: string): boolean {
    const value = text.trim();
    if (!value || value.length > 4000 || !this.acceptingText) return false;
    try {
      this.send({ type: "response.item.create", item: { type: "message", role: "user", content: [{ type: "input_text", text: value }] } });
      this.send({ type: "response.create" });
      this.callbacks.transcript("You", value);
      return true;
    } catch {
      // The item may already have been queued. Never retry into this conversation:
      // close it and leave the caller's draft intact instead of duplicating a change.
      this.fail("Could not send the message. Your draft was kept. Reconnect before trying again; check any changes first.");
      return false;
    }
  }

  mute(muted: boolean): void { this.microphone?.getAudioTracks().forEach((track) => { track.enabled = !muted; }); }

  end(): void {
    if (this.disposed || this.ending) return;
    this.ending = true;
    this.loop.stop();
    // End immediately disables input and further writes; keep the channel for final usage.
    this.mute(true);
    this.microphone?.getTracks().forEach((track) => track.stop());
    this.audio.pause();
    if (this.sessionStarted && this.channel?.readyState === "open") {
      this.callbacks.state("ending", "Ending conversation…");
      try { this.send({ type: "session.close" }); }
      catch { this.dispose(); this.callbacks.state("ended", "Conversation ended; final usage was not received."); return; }
      clearTimeout(this.timer);
      this.timer = setTimeout(() => { this.dispose(); this.callbacks.state("ended", "Conversation ended; final usage was not received."); }, 5000);
    } else {
      this.dispose();
      this.callbacks.state("ended", "Conversation ended.");
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.loop.stop();
    clearTimeout(this.timer);
    clearTimeout(this.readinessTimer);
    this.microphone?.getTracks().forEach((track) => track.stop());
    this.silentSource?.stop(); this.silentSource = undefined;
    this.silentStream?.getTracks().forEach(track => track.stop()); this.silentStream = undefined;
    void this.silentContext?.close().catch(() => {}); this.silentContext = undefined;
    this.channel?.close();
    this.peer?.close();
    this.audio.pause();
    this.audio.srcObject = null;
    this.ready = false;
    this.responses.clear(); this.currentResponses.clear(); this.pendingResponses = 0;
    this.updateBusy();
  }

  private onEvent(event: Record<string, any>): void {
    if (this.disposed) return;
    if (event.type === "session.started") {
      if (this.sessionStarted || this.ending) return;
      this.sessionStarted = true;
      if (this.inputMode === "text") {
        this.ready = true;
        clearTimeout(this.timer);
        this.callbacks.state("connected", this.playbackBlocked ? "Ready to type. Microphone off. Press play below to hear replies." : "Ready to type. Microphone off; replies play aloud.");
      } else {
        this.callbacks.state("connecting", "Warming up microphone… Please wait before speaking.");
        void this.checkAudioReady();
      }
    } else if (event.type === "session.closed") {
      this.dispose();
      this.callbacks.state("ended", "Conversation ended.");
    } else if (event.type === "error") {
      this.fail("OpenAI reported a voice session error. Ended the connection; saved changes remain saved.");
    } else if (["session.input_transcript.delta", "session.output_transcript.delta"].includes(event.type) && typeof event.delta === "string") {
      this.callbacks.transcript(event.type === "session.input_transcript.delta" ? "You" : "Assistant", event.delta);
    } else if (event.type === "session.delegation.created" && this.active && event.delegation?.target === "responses") {
      const { id, response_id: responseId } = event.delegation;
      if (typeof id === "string" && typeof responseId === "string" && !this.responses.has(responseId)) {
        this.currentResponses.set(id, responseId);
        this.responses.set(responseId, { started: false, finished: false, settled: false });
        this.updateBusy();
      }
    } else if (event.type === "response.event" && this.active) {
      this.handleBackendEvent(event);
    }
  }

  private handleBackendEvent(envelope: Record<string, any>): void {
    const event = envelope.event;
    if (!event || typeof event.type !== "string") return;
    // Live permits null/omitted delegation_id for application-initiated Responses.
    // This local key is only for the existing tool loop, never sent to OpenAI.
    const delegation = typeof envelope.delegation_id === "string" ? envelope.delegation_id : "local:typed-responses";
    const id = event.response?.id || event.response_id || this.currentResponses.get(delegation);
    if (typeof id !== "string") return;
    if (event.type === "response.created") {
      if (this.responses.get(id)?.started) return; // Repeated created events cannot reset a response.
      this.currentResponses.set(delegation, id);
      this.responses.set(id, { started: true, finished: false, settled: false });
      this.pendingResponses = Math.max(0, this.pendingResponses - 1);
      this.updateBusy();
    }
    const response = this.responses.get(id);
    if (!response || response.finished) return;
    const terminal = ["response.completed", "response.cancelled", "response.incomplete", "response.failed"].includes(event.type);
    // Mark terminal events immediately, but keep this response busy until tools finish.
    if (terminal) response.finished = true;
    const normalized = { ...envelope, delegation_id: delegation,
      event: { ...event, response: { ...event.response, id } } };
    void this.loop.handle(normalized).then(() => {
      if (!terminal || this.disposed || this.ending) return;
      response.settled = true;
      this.updateBusy();
      if (event.type === "response.failed") {
        this.fail("The backend request failed. Check your objectives before retrying any change.");
      } else if (this.active && ["response.cancelled", "response.incomplete"].includes(event.type)) {
        this.callbacks.state("connected", "The request did not finish. You can continue the conversation; check any changes before retrying.");
      }
    }).catch(() => this.fail("Could not finish a voice task request. Check the dashboard before trying the change again."));
  }

  private updateBusy(): void {
    const busy = this.pendingResponses > 0 || [...this.responses.values()].some(response => !response.settled);
    if (busy !== this.backendBusy) { this.backendBusy = busy; this.callbacks.busy?.(busy); }
  }

  /** A session event alone does not establish that the phone audio path is sending. */
  private async checkAudioReady(): Promise<void> {
    if (this.disposed || this.ending || this.ready) return;
    try {
      const peer = this.peer;
      const track = this.microphone?.getAudioTracks()[0];
      let bytes = 0;
      if (peer?.connectionState === "connected" && track?.readyState === "live" && !track.muted && track.enabled) {
        const stats = await peer.getStats();
        stats.forEach((report) => {
          if (report.type === "outbound-rtp" && (report.kind === "audio" || report.mediaType === "audio")) bytes += report.bytesSent || 0;
        });
      }
      if (this.disposed || this.ending) return;
      if (bytes > this.lastAudioBytes) {
        if (!this.audioStableSince) this.audioStableSince = Date.now();
        this.lastAudioProgress = Date.now();
      }
      if (bytes > 0 && this.audioStableSince && Date.now() - this.lastAudioProgress < 1500) {
        // Conservative mobile warm-up for reported loss of the opening phrase.
        // Packet flow is transport evidence, not proof of server speech recognition.
        if (Date.now() - this.audioStableSince >= (Platform.isMobile ? 3500 : 200)) {
          this.ready = true;
          clearTimeout(this.timer);
          this.callbacks.state("connected", this.playbackBlocked ? "Ready — start speaking. Press play below to hear replies." : "Ready — start speaking");
          return;
        }
      } else {
        this.audioStableSince = 0;
      }
      this.lastAudioBytes = bytes;
    } catch {
      this.audioStableSince = 0;
    }
    this.readinessTimer = setTimeout(() => void this.checkAudioReady(), 200);
  }

  private send(event: Record<string, unknown>): void {
    if (this.disposed || this.channel?.readyState !== "open") throw new Error("Live channel is not open.");
    this.channel.send(JSON.stringify({ event_id: crypto.randomUUID(), ...event }));
    if (event.type === "response.create") { this.pendingResponses++; this.updateBusy(); }
  }

  private fail(message: string): void {
    if (this.disposed) return;
    this.dispose();
    this.callbacks.state("error", message);
  }

  private waitForIce(peer: RTCPeerConnection): Promise<void> {
    if (peer.iceGatheringState === "complete") return Promise.resolve();
    return new Promise((resolve, reject) => {
      const done = () => {
        if (peer.iceGatheringState !== "complete") return;
        clearTimeout(timeout); peer.removeEventListener("icegatheringstatechange", done); resolve();
      };
      const timeout = setTimeout(() => { peer.removeEventListener("icegatheringstatechange", done); reject(new Error("Timed out preparing voice. Check your network.")); }, 10000);
      peer.addEventListener("icegatheringstatechange", done); done();
    });
  }
}
