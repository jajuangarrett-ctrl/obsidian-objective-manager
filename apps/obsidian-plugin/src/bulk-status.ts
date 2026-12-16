import YAML from "yaml";
import { canTransition, isConvertedOriginal, isTaskStatus, parseTaskMarkdown, transitionTaskRecord, type TaskRecord, type TaskStatus } from "@fjg/task-core";
import { whenKey, type WhenTarget } from "./bulk-when";

const completionKeys = ["completed_at", "completed_from_status", "archived_at"] as const;
type Completion = Pick<TaskRecord, typeof completionKeys[number]>;
export type StatusChange = WhenTarget & { status: TaskStatus; undoCompletion?: { before: Completion; after: Completion } };
export type SavedStatusChange = StatusChange & { prior: TaskStatus };
const completion = (record: TaskRecord): Completion => ({
  completed_at:record.completed_at, completed_from_status:record.completed_from_status, archived_at:record.archived_at,
});
export function invertStatusChanges(changes: readonly SavedStatusChange[]): StatusChange[] {
  return changes.map(change => ({...change, prior:change.status, status:change.prior}));
}
export const isBulkStatus = (value: unknown): value is TaskStatus => isTaskStatus(value) && value !== "archived";

/** Check all selected rows in a note before applying any of them, retaining unrelated YAML/body. */
export function patchBulkStatus(source: string, taskId: string, changes: readonly StatusChange[], at: Date) {
  const stale=()=>new Error("The selection moved, closed, or its status changed. Reselect before trying again.");
  const {record}=parseTaskMarkdown(source);
  if(record.task_id!==taskId || record.__fjgSourceArchived || record.status==="archived" || isConvertedOriginal(record))throw stale();
  const parent=changes.find(change=>!change.actionId);
  const frontmatter=source.match(/^---(\r?\n)([\s\S]*?)\r?\n---(?=\r?\n|$)/);
  if(!frontmatter)throw stale();
  const doc=YAML.parseDocument(frontmatter[2]);
  if(doc.errors.length||!YAML.isMap(doc.contents))throw stale();
  const seen=new Set<string>();
  const saved:SavedStatusChange[]=[];
  for(const change of changes){
    const {prior,status,actionId}=change, key=whenKey(change);
    if(change.taskId!==taskId || seen.has(key) || !isBulkStatus(prior) || !isBulkStatus(status) || !canTransition(prior,status))throw stale();
    seen.add(key);
    if(!actionId){
      if(record.status!==prior || (change.undoCompletion && completionKeys.some(k=>record[k]!==change.undoCompletion!.after[k])))throw stale();
      if(prior===status)continue;
      const next=transitionTaskRecord(record,status,at);
      const nextCompletion=change.undoCompletion?.before ?? completion(next);
      for(const k of completionKeys){
        const value=nextCompletion[k];
        if(value===undefined)doc.delete(k);else doc.set(k,value);
      }
      doc.set("status",status);
      saved.push({...change,prior,undoCompletion:{before:completion(record),after:nextCompletion}});
      continue;
    }
    if(record.status==="completed" && (!parent || parent.status==="completed"))throw stale();
    const matches=record.subtasks.filter(action=>action.id===actionId);
    if(matches.length!==1 || matches[0].status!==prior)throw stale();
    if(prior===status)continue;
    const actions=doc.get("subtasks",true);
    if(!YAML.isSeq(actions))throw stale();
    const entries=actions.items.filter(node=>YAML.isMap(node)&&node.get("id")===actionId);
    if(entries.length!==1 || !YAML.isMap(entries[0]))throw stale();
    entries[0].set("status",status);
    entries[0].set("completed",status==="completed");
    saved.push({...change,prior});
  }
  if(!saved.length)return {content:source,saved};
  doc.set("updated_at",at.toISOString());
  const nl=frontmatter[1];
  return {content:"---"+nl+doc.toString().replace(/\n/g,nl)+"---"+source.slice(frontmatter[0].length),saved};
}
