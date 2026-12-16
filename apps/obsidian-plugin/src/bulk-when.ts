import YAML from "yaml";
import { isConvertedOriginal, parseTaskMarkdown, validatePlanningDay, type TaskSubtask } from "@fjg/task-core";
import type { IndexedTask } from "./workspace-service";

export type BulkDateField = "scheduled_for" | "due";

export type WhenTarget = { taskId: string; path: string; actionId?: string; title: string; prior: string };
export type WhenChange = WhenTarget & { day: string };
export type WhenResult = { changed: WhenChange[]; unchanged: WhenTarget[]; skipped: Array<{ target: WhenTarget; reason: string }> };
export const whenKey = (target: Pick<WhenTarget, "taskId" | "actionId">): string => JSON.stringify([target.taskId, target.actionId ?? null]);
export const actionCanChangeWhen = (action: TaskSubtask) =>
  !action.completed && action.status !== "completed" && action.status !== "archived";

export function whenTarget(task: IndexedTask, action?: TaskSubtask, field: BulkDateField | "status" = "scheduled_for"): WhenTarget {
  return {
    taskId: task.record.task_id, path: task.taskFile.path, title: action ? action.title : task.record.title,
    ...(action ? {actionId: action.id} : {}), prior: (action ? action[field] : task.record[field]) || "",
  };
}

/** Local Home state; no selection is inferred from title, group, parent, or sibling. */
export class WhenSelection {
  private readonly items = new Map<string, WhenTarget>();
  has(target: WhenTarget): boolean { return this.items.has(whenKey(target)); }
  set(target: WhenTarget, selected: boolean): void {
    if (selected) this.items.set(whenKey(target), target);
    else this.items.delete(whenKey(target));
  }
  snapshot(): WhenTarget[] { return [...this.items.values()]; }
  clear(): void { this.items.clear(); }
}

export function invertWhenChanges(changes: readonly WhenChange[]): WhenChange[] {
  return changes.map(change => ({...change, prior: change.day, day: change.prior}));
}

/** Validate the latest note and patch only its selected dates, retaining custom YAML values and the body. */
export function patchBulkDate(source: string, taskId: string, changes: readonly WhenChange[], now: string, field: BulkDateField): string {
  const stale = () => new Error(`The selection changed, is closed, or its ${field === "due" ? "Due" : "When"} date was edited. Reselect before trying again.`);
  const {record} = parseTaskMarkdown(source);
  if (record.task_id !== taskId || record.__fjgSourceArchived ||
      record.status === "archived" || record.status === "completed" || isConvertedOriginal(record)) throw stale();
  const keys = new Set<string>();
  for (const change of changes) {
    if (change.taskId !== taskId || keys.has(whenKey(change))) throw stale();
    keys.add(whenKey(change));
    validatePlanningDay(change.day);
    if (!change.actionId) {
      if ((record[field] || "") !== change.prior) throw stale();
      continue;
    }
    const actions = record.subtasks.filter(action => action.id === change.actionId);
    if (actions.length !== 1 || !actionCanChangeWhen(actions[0]) ||
        (actions[0][field] || "") !== change.prior) throw stale();
  }
  if (changes.every(change => change.day === change.prior)) return source;
  const frontmatter = source.match(/^---(\r?\n)([\s\S]*?)\r?\n---(?=\r?\n|$)/);
  if (!frontmatter) throw stale();
  const doc = YAML.parseDocument(frontmatter[2]);
  if (doc.errors.length || !YAML.isMap(doc.contents)) throw stale();
  for (const change of changes) {
    if (change.day === change.prior) continue;
    if (!change.actionId) {
      if (change.day || field === "due") doc.set(field, change.day);
      else doc.delete(field);
      continue;
    }
    const actions = doc.get("subtasks", true);
    if (!YAML.isSeq(actions)) throw stale();
    const entries = actions.items.filter(node => YAML.isMap(node) && node.get("id") === change.actionId);
    if (entries.length !== 1 || !YAML.isMap(entries[0])) throw stale();
    if (change.day || field === "due") entries[0].set(field, change.day);
    else entries[0].delete(field);
  }
  doc.set("updated_at", now);
  const nl = frontmatter[1];
  return "---" + nl + doc.toString().replace(/\n/g, nl) + "---" + source.slice(frontmatter[0].length);
}
