export const TASK_SCHEMA_VERSION = 1 as const;

export const TASK_STATUSES = [
  "inbox",
  "do-first",
  "do-soon",
  "ongoing",
  "delegate",
  "waiting",
  "on-hold",
  "completed",
  "archived"
] as const;

export type TaskStatus = (typeof TASK_STATUSES)[number];
export type TaskPriority = "low" | "normal" | "high";
export type SourceType = "web" | "email" | "manual" | "migration";

/** A lightweight action that remains inside its parent task workspace. */
export interface TaskSubtask {
  id: string;
  title: string;
  completed: boolean;
  status: TaskStatus;
  due: string;
  notes: string;
  history: string;
  scheduled_for?: string;
  delegated_to?: string;
  /** Optional planning estimate; minutes are independent of due and When. */
  estimated_minutes?: number;
  /** Per-action People assignments, independent of the parent objective. */
  people?: string[];
  source_task_id: string;
  /** Relative to the parent's Files directory; survives relocation and rename. */
  attachment_folder: string;
}

export interface TaskRecord {
  schema_version: typeof TASK_SCHEMA_VERSION;
  task_id: string;
  title: string;
  status: TaskStatus;
  priority: TaskPriority;
  due: string;
  /** Optional local calendar day for planning, distinct from due. */
  scheduled_for?: string;
  created_at: string;
  updated_at: string;
  completed_at: string;
  archived_at: string;
  archived_from_status?: TaskStatus;
  completed_from_status?: TaskStatus;
  /** Derived index marker only; never serialized into task frontmatter. */
  __fjgSourceArchived?: boolean;
  /** Durable conversion provenance; IDs survive folder moves and renames. */
  converted_to?: { parent_task_id: string; action_id: string; converted_at: string };
  /** Derived from action source_task_id backlinks, never written to Markdown. */
  __fjgConversionLinks?: Array<{ parent_task_id: string; action_id: string }>;
  legacy_archive_status?: string;
  legacy_archived_at?: string;
  project: string;
  people?: string[];
  agenda_selected?: boolean;
  agenda_preference_set?: boolean;
  delegated_to: string;
  source_type: SourceType;
  source_title: string;
  source_url: string;
  legacy_ids: string[];
  legacy_status: string;
  /** Explicit vault paths for files attached to this task. */
  related_files: string[];
  /** Child actions and their dedicated attachment destinations. */
  subtasks: TaskSubtask[];
  tags: string[];
  /** Vault folder containing the canonical task note, when supplied by Obsidian. */
  location?: string;
}

export interface TaskDocument {
  record: TaskRecord;
  body: string;
  statusRecognized: boolean;
}

export interface TaskSource {
  type?: SourceType;
  title?: string;
  url?: string;
}

export interface NewTaskInput {
  taskId?: string;
  title: string;
  details?: string;
  outcome?: string;
  status?: string;
  priority?: TaskPriority;
  due?: string;
  scheduledFor?: string;
  project?: string;
  people?: string[];
  agendaSelected?: boolean;
  delegatedTo?: string;
  source?: TaskSource;
  tags?: string[];
  legacyIds?: string[];
  legacyStatus?: string;
  createdAt?: string;
  updatedAt?: string;
}

export type UpdateType =
  | "update"
  | "created"
  | "status-change"
  | "completed"
  | "archived"
  | "reopened"
  | "fields-changed"
  | "attachment"
  | "migration";

export interface TaskUpdateInput {
  updateId?: string;
  actor: string;
  type?: UpdateType;
  text: string;
  createdAt?: string;
  previousStatus?: TaskStatus | "";
  newStatus?: TaskStatus | "";
  relatedFiles?: string[];
  source?: TaskSource;
  requestId?: string;
}

export interface ValidationIssue {
  field: string;
  message: string;
}
