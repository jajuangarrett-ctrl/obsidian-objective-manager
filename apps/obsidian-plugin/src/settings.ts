import { App, Notice, PluginSettingTab, Setting } from "obsidian";
import {
  createRequestId,
  DEFAULT_ACTIVE_ROOT,
  DEFAULT_ARCHIVE_ROOT,
  DEFAULT_INBOX_ROOT,
  normalizeVaultPath
} from "@fjg/task-core";
import type FjgTaskManagerPlugin from "../main";
import { ANSWER_EFFORTS, DEFAULT_ANSWER_MODEL, type AnswerReasoningEffort } from "./live-answer";
import { testOpenAiKey } from "./openai-capture";
import { DEFAULT_GMAIL_TASK_INTAKE_ROOT } from "./gmail-task-intake";

export const DEFAULT_PROJECT_ROOT = "08 Tasks/Projects";
export const DEFAULT_PROJECT_ARCHIVE_ROOT = "08 Tasks/Project Archive";

export interface TaskManagerSettings {
  activeRoot: string;
  inboxRoot: string;
  archiveRoot: string;
  projectRoot: string;
  projectArchiveRoot: string;
  dashboardDefault: "do-first";
  hideCompletedActions: boolean;
  hideDelegatedActions: boolean;
  catalogEnabled: boolean;
  catalogPort: number;
  catalogToken: string;
  processedRequestIds: string[];
  openAiApiKey: string;
  openAiModel: string;
  liveBackendModel: string;
  liveFindReasoning: "" | AnswerReasoningEffort;
  liveAnswerModel: string;
  liveAnswerReasoning: AnswerReasoningEffort;
  transcriptionModel: string;
  autoDraftAfterTranscription: boolean;
  gmailTaskIntakeEnabled: boolean;
  gmailTaskIntakeRoot: string;
}

export const DEFAULT_SETTINGS: TaskManagerSettings = {
  activeRoot: DEFAULT_ACTIVE_ROOT,
  inboxRoot: DEFAULT_INBOX_ROOT,
  archiveRoot: DEFAULT_ARCHIVE_ROOT,
  projectRoot: DEFAULT_PROJECT_ROOT,
  projectArchiveRoot: DEFAULT_PROJECT_ARCHIVE_ROOT,
  dashboardDefault: "do-first",
  hideCompletedActions: false,
  hideDelegatedActions: false,
  catalogEnabled: true,
  catalogPort: 27124,
  catalogToken: "",
  processedRequestIds: [],
  openAiApiKey: "",
  openAiModel: "gpt-4.1-mini",
  liveBackendModel: "gpt-5.6-terra",
  liveFindReasoning: "",
  liveAnswerModel: DEFAULT_ANSWER_MODEL,
  liveAnswerReasoning: "high",
  transcriptionModel: "gpt-4o-mini-transcribe",
  autoDraftAfterTranscription: true,
  gmailTaskIntakeEnabled: true,
  gmailTaskIntakeRoot: DEFAULT_GMAIL_TASK_INTAKE_ROOT
};

export function normalizeSettings(value: Partial<TaskManagerSettings>): TaskManagerSettings {
  return {
    ...DEFAULT_SETTINGS,
    ...value,
    activeRoot: normalizeVaultPath(value.activeRoot || DEFAULT_ACTIVE_ROOT),
    inboxRoot: normalizeVaultPath(value.inboxRoot || DEFAULT_INBOX_ROOT),
    archiveRoot: normalizeVaultPath(value.archiveRoot || DEFAULT_ARCHIVE_ROOT),
    projectRoot: normalizeVaultPath(value.projectRoot || DEFAULT_PROJECT_ROOT),
    projectArchiveRoot: normalizeVaultPath(value.projectArchiveRoot || DEFAULT_PROJECT_ARCHIVE_ROOT),
    dashboardDefault: "do-first",
    hideCompletedActions: value.hideCompletedActions === true,
    hideDelegatedActions: value.hideDelegatedActions === true,
    catalogEnabled: value.catalogEnabled !== false,
    catalogPort: normalizePort(value.catalogPort),
    catalogToken: value.catalogToken || createCatalogToken(),
    processedRequestIds: Array.isArray(value.processedRequestIds) ? value.processedRequestIds.slice(-500) : [],
    openAiApiKey: String(value.openAiApiKey || "").trim(),
    openAiModel: String(value.openAiModel || DEFAULT_SETTINGS.openAiModel).trim() || DEFAULT_SETTINGS.openAiModel,
    liveBackendModel: String(value.liveBackendModel || DEFAULT_SETTINGS.liveBackendModel).trim() || DEFAULT_SETTINGS.liveBackendModel,
    liveFindReasoning: value.liveFindReasoning && ANSWER_EFFORTS.includes(value.liveFindReasoning) ? value.liveFindReasoning : "",
    liveAnswerModel: typeof value.liveAnswerModel === "string" && value.liveAnswerModel.trim() ? value.liveAnswerModel.trim() : DEFAULT_ANSWER_MODEL,
    liveAnswerReasoning: value.liveAnswerReasoning && ANSWER_EFFORTS.includes(value.liveAnswerReasoning) ? value.liveAnswerReasoning : DEFAULT_SETTINGS.liveAnswerReasoning,
    transcriptionModel: String(value.transcriptionModel || DEFAULT_SETTINGS.transcriptionModel).trim() || DEFAULT_SETTINGS.transcriptionModel,
    autoDraftAfterTranscription: value.autoDraftAfterTranscription !== false,
    gmailTaskIntakeEnabled: value.gmailTaskIntakeEnabled !== false,
    gmailTaskIntakeRoot: normalizeVaultPath(value.gmailTaskIntakeRoot || DEFAULT_GMAIL_TASK_INTAKE_ROOT)
  };
}

export function createCatalogToken(): string {
  return createRequestId().replace(/^req_/, "cat_");
}

export class TaskManagerSettingTab extends PluginSettingTab {
  constructor(app: App, private readonly taskPlugin: FjgTaskManagerPlugin) {
    super(app, taskPlugin);
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.createEl("h2", { text: "FJG Objective Manager" });
    new Setting(containerEl)
      .setName("Talk to Vault: Find files model")
      .setDesc("Find files uses this model for objective tools; GPT-Live-1 still handles speech. Uses your saved OpenAI key.")
      .addText((text) => text.setValue(this.taskPlugin.settings.liveBackendModel).onChange(async (value) => {
        this.taskPlugin.settings.liveBackendModel = value.trim() || DEFAULT_SETTINGS.liveBackendModel;
        await this.taskPlugin.saveSettings();
      }));

    new Setting(containerEl)
      .setName("Talk to Vault: Find files reasoning effort")
      .setDesc("Model default leaves the existing behavior unchanged. Select an effort only if your Find files backend model supports it.")
      .addDropdown(dropdown => {
        dropdown.addOption("", "Model default");
        for (const effort of ANSWER_EFFORTS) dropdown.addOption(effort, effort.charAt(0).toUpperCase() + effort.slice(1));
        return dropdown.setValue(this.taskPlugin.settings.liveFindReasoning).onChange(async value => {
          if (value && !(ANSWER_EFFORTS as readonly string[]).includes(value)) return;
          this.taskPlugin.settings.liveFindReasoning = value as "" | AnswerReasoningEffort;
          await this.taskPlugin.saveSettings();
        });
      });
    new Setting(containerEl)
      .setName("Talk to Vault: Answer model")
      .setDesc("Default: GPT-6.3 Astra. Requires access to the selected model on your saved OpenAI project. An unavailable model will not fall back automatically.")
      .addText(text => text.setValue(this.taskPlugin.settings.liveAnswerModel).setPlaceholder(DEFAULT_ANSWER_MODEL).onChange(async value => {
        this.taskPlugin.settings.liveAnswerModel = value.trim() || DEFAULT_ANSWER_MODEL;
        await this.taskPlugin.saveSettings();
      }));
    new Setting(containerEl)
      .setName("Talk to Vault: Answer reasoning effort")
      .setDesc("Applies to Answer with sources, including scoped objective and action chat. High is the default and may take longer or use more tokens.")
      .addDropdown(dropdown => {
        for (const effort of ANSWER_EFFORTS) dropdown.addOption(effort, effort.charAt(0).toUpperCase() + effort.slice(1));
        return dropdown.setValue(this.taskPlugin.settings.liveAnswerReasoning).onChange(async value => {
          if (!(ANSWER_EFFORTS as readonly string[]).includes(value)) return;
          this.taskPlugin.settings.liveAnswerReasoning = value as AnswerReasoningEffort;
          await this.taskPlugin.saveSettings();
        });
      });

    new Setting(containerEl)
      .setName("Inbox workspace root")
      .setDesc("Objectives are stored here using the existing Tasks, Updates, and Files folder layout.")
      .addText((text) => text
        .setValue(this.taskPlugin.settings.inboxRoot)
        .onChange(async (value) => {
          this.taskPlugin.settings.inboxRoot = normalizeVaultPath(value || DEFAULT_INBOX_ROOT);
          await this.taskPlugin.saveSettings();
          await this.taskPlugin.workspaceService.refresh();
        }));

    new Setting(containerEl)
      .setName("Legacy objective workspace root")
      .setDesc("Read-only compatibility location for older per-objective folders during migration.")
      .addText((text) => text
        .setValue(this.taskPlugin.settings.activeRoot)
        .onChange(async (value) => {
          this.taskPlugin.settings.activeRoot = normalizeVaultPath(value || DEFAULT_ACTIVE_ROOT);
          await this.taskPlugin.saveSettings();
          await this.taskPlugin.workspaceService.refresh();
        }));

    new Setting(containerEl)
      .setName("Archive workspace root")
      .setDesc("Archived objective folders move here and return to the active root when reopened.")
      .addText((text) => text
        .setValue(this.taskPlugin.settings.archiveRoot)
        .onChange(async (value) => {
          this.taskPlugin.settings.archiveRoot = normalizeVaultPath(value || DEFAULT_ARCHIVE_ROOT);
          await this.taskPlugin.saveSettings();
          await this.taskPlugin.workspaceService.refresh();
        }));

    new Setting(containerEl)
      .setName("Project workspace root")
      .setDesc("Vault-relative folder containing project definitions created from the dashboard.")
      .addText((text) => text
        .setValue(this.taskPlugin.settings.projectRoot)
        .onChange(async (value) => {
          this.taskPlugin.settings.projectRoot = normalizeVaultPath(value || DEFAULT_PROJECT_ROOT);
          await this.taskPlugin.saveSettings();
          await this.taskPlugin.workspaceService.refresh();
        }));

    new Setting(containerEl)
      .setName("Project archive root")
      .setDesc("Completed project folders move here and can be reopened from the dashboard.")
      .addText((text) => text
        .setValue(this.taskPlugin.settings.projectArchiveRoot)
        .onChange(async (value) => {
          this.taskPlugin.settings.projectArchiveRoot = normalizeVaultPath(value || DEFAULT_PROJECT_ARCHIVE_ROOT);
          await this.taskPlugin.saveSettings();
          await this.taskPlugin.workspaceService.refresh();
        }));

    new Setting(containerEl)
      .setName("Desktop objective search")
      .setDesc("Expose an authenticated, read-only catalog on this Mac for the Chrome clipper.")
      .addToggle((toggle) => toggle
        .setValue(this.taskPlugin.settings.catalogEnabled)
        .onChange(async (value) => {
          this.taskPlugin.settings.catalogEnabled = value;
          await this.taskPlugin.saveSettings();
          await this.taskPlugin.restartCatalog();
        }));

    new Setting(containerEl)
      .setName("Catalog port")
      .setDesc("Loopback port used only for Chrome objective search.")
      .addText((text) => text
        .setValue(String(this.taskPlugin.settings.catalogPort))
        .onChange(async (value) => {
          this.taskPlugin.settings.catalogPort = normalizePort(Number(value));
          await this.taskPlugin.saveSettings();
          await this.taskPlugin.restartCatalog();
        }));

    new Setting(containerEl)
      .setName("Chrome pairing token")
      .setDesc("Copy this token into the FJG Obsidian Task Clipper settings. Keep it private.")
      .addText((text) => {
        text.setValue(this.taskPlugin.settings.catalogToken);
        text.inputEl.type = "password";
        text.inputEl.readOnly = true;
      })
      .addButton((button) => button
        .setButtonText("Copy")
        .onClick(async () => {
          await navigator.clipboard.writeText(this.taskPlugin.settings.catalogToken);
          new Notice("Objective catalog token copied.");
        }))
      .addButton((button) => button
        .setButtonText("Regenerate")
        .setWarning()
        .onClick(async () => {
          this.taskPlugin.settings.catalogToken = createCatalogToken();
          await this.taskPlugin.saveSettings();
          await this.taskPlugin.restartCatalog();
          this.display();
          new Notice("Objective catalog token regenerated. Update Chrome settings.");
        }));

    containerEl.createEl("p", {
      cls: "setting-item-description",
      text: "The objective catalog is read-only. All objective creation and updates still pass through Obsidian."
    });

    containerEl.createEl("h3", { text: "Gmail objective intake" });

    new Setting(containerEl)
      .setName("Import status-prefixed Gmail captures")
      .setDesc("Create FJG Objective Manager workspaces from marked Gmail captures after they synchronize into the vault.")
      .addToggle((toggle) => toggle
        .setValue(this.taskPlugin.settings.gmailTaskIntakeEnabled)
        .onChange(async (value) => {
          this.taskPlugin.settings.gmailTaskIntakeEnabled = value;
          await this.taskPlugin.saveSettings();
          if (value) await this.taskPlugin.processGmailTaskIntake();
        }));

    new Setting(containerEl)
      .setName("Gmail intake folder")
      .setDesc("Vault-relative folder where the FJG Objective Manager Apps Script saves captured email notes.")
      .addText((text) => text
        .setValue(this.taskPlugin.settings.gmailTaskIntakeRoot)
        .onChange(async (value) => {
          this.taskPlugin.settings.gmailTaskIntakeRoot = normalizeVaultPath(value || DEFAULT_GMAIL_TASK_INTAKE_ROOT);
          await this.taskPlugin.saveSettings();
        }));

    containerEl.createEl("h3", { text: "Quick Capture AI" });

    let openAiKeyInput: HTMLInputElement | null = null;
    new Setting(containerEl)
      .setName("OpenAI API key")
      .setDesc(
        "Used for voice transcription and AI objective drafting. FJG Objective Manager "
        + "will reuse a key already saved by the older Task Capture plugin."
      )
      .addText((text) => {
        openAiKeyInput = text.inputEl;
        text.inputEl.type = "password";
        text
          .setPlaceholder("sk-...")
          .setValue(this.taskPlugin.settings.openAiApiKey)
          .onChange(async (value) => {
            this.taskPlugin.settings.openAiApiKey = value.trim();
            await this.taskPlugin.saveSettings();
          });
      })
      .addButton((button) => button
        .setButtonText("Save & Test")
        .onClick(async () => {
          button.setDisabled(true);
          try {
            const key = (openAiKeyInput?.value
              || this.taskPlugin.settings.openAiApiKey).trim();
            this.taskPlugin.settings.openAiApiKey = key;
            await this.taskPlugin.saveSettings();
            await testOpenAiKey(key);
            new Notice("OpenAI API key is saved and active on this device.");
          } catch (error) {
            new Notice(`OpenAI connection failed: ${error instanceof Error ? error.message : String(error)}`, 10000);
          } finally {
            button.setDisabled(false);
          }
        }));

    new Setting(containerEl)
      .setName("Objective drafting model")
      .setDesc("OpenAI model used to turn rough text or a transcript into reviewable objective fields.")
      .addText((text) => text
        .setValue(this.taskPlugin.settings.openAiModel)
        .onChange(async (value) => {
          this.taskPlugin.settings.openAiModel = value.trim() || DEFAULT_SETTINGS.openAiModel;
          await this.taskPlugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName("Transcription model")
      .setDesc("OpenAI speech-to-text model used by Dictate.")
      .addText((text) => text
        .setValue(this.taskPlugin.settings.transcriptionModel)
        .onChange(async (value) => {
          this.taskPlugin.settings.transcriptionModel = value.trim() || DEFAULT_SETTINGS.transcriptionModel;
          await this.taskPlugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName("Draft after dictation")
      .setDesc("After transcription, automatically populate the title, status, project, due date, and optional delegation.")
      .addToggle((toggle) => toggle
        .setValue(this.taskPlugin.settings.autoDraftAfterTranscription)
        .onChange(async (value) => {
          this.taskPlugin.settings.autoDraftAfterTranscription = value;
          await this.taskPlugin.saveSettings();
        }));
  }
}

function normalizePort(value: unknown): number {
  const port = Number(value);
  return Number.isInteger(port) && port >= 1024 && port <= 65535 ? port : DEFAULT_SETTINGS.catalogPort;
}
