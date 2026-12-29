import YAML from "yaml";
import { TASK_STATUSES, parseTaskMarkdown, validatePlanningDay, validateEstimatedMinutes, isConvertedOriginal, type TaskStatus, type TaskSubtask, type TaskRecord } from "@fjg/task-core";
import { normalizePeople } from "./people-model";
import { captureActionLink, hasCaptureActionLink, type CaptureActionSource } from "./related-captures";

export interface CaptureActionSnapshot {
  objectivePath: string;
  taskId: string;
  actionId: string;
  title: string;
  status: TaskStatus;
  when: string;
  due: string;
  people: string[];
  notes: string;
  minutes?: number;
}
export interface CaptureActionPatch {
  title?: string;
  status?: TaskStatus;
  when?: string;
  due?: string;
  people?: string[];
  notes?: string;
  minutes?: number|null;
}
export function actionSnapshot(path: string, taskId: string, action: TaskSubtask): CaptureActionSnapshot {
  return { objectivePath:path, taskId, actionId:action.id, title:action.title, status:action.status,
    when:action.scheduled_for || "", due:action.due || "", people:normalizePeople(action.people || []), notes:action.notes || "", ...(action.estimated_minutes!==undefined?{minutes:action.estimated_minutes}:{}) };
}
export const isOpenObjective = (r: TaskRecord) => !r.__fjgSourceArchived && !isConvertedOriginal(r) && !["completed","archived"].includes(r.status);
export const isOpenAction = (a: TaskSubtask) => !a.completed && !["completed","archived"].includes(a.status);

/** Match the exact note AND anchor, allowing only optional display aliases. */
export function exactCaptureLink(notes:string, source:CaptureActionSource): boolean {
  captureActionLink(source);
  return Array.from((notes || "").matchAll(/\[\[([^\[\]#|]+)#\^([a-z0-9-]+)(?:\|[^\[\]]+)?\]\]/gi))
    .some(match => match[1] === source.sourcePath && match[2] === source.blockId);
}
export function sourceLinkedAction(record:TaskRecord, source:CaptureActionSource): TaskSubtask|null {
  captureActionLink(source);
  const matches = record.subtasks.filter(a => hasCaptureActionLink(a.notes, source.blockId));
  if (matches.length > 1 || (matches.length === 1 && !exactCaptureLink(matches[0].notes, source)))
    throw Error("The source block has an ambiguous or moved action link. Open Objective Manager before proceeding.");
  if (matches[0] && record.subtasks.filter(a => a.id === matches[0].id).length !== 1) throw Error("Duplicate action IDs. Resolve them before editing.");
  return matches[0] || null;
}
function sameSnapshot(actual:CaptureActionSnapshot,expected:CaptureActionSnapshot):boolean {
  return ([...new Set([...Object.keys(actual),...Object.keys(expected)])] as (keyof CaptureActionSnapshot)[]).every(key=>JSON.stringify(actual[key])===JSON.stringify(expected[key]));
}
const stale = () => Error("This action or objective changed. Reopen the capture before saving.");
function checkedPatch(patch:CaptureActionPatch, source:CaptureActionSource, existing:TaskSubtask|null): Partial<TaskSubtask> {
  if (!patch || typeof patch !== "object" || Object.keys(patch).some(k=>!["title","status","when","due","people","notes","minutes"].includes(k))) throw Error("Invalid action fields.");
  const title = patch.title ?? existing?.title ?? source.title;
  if (typeof title !== "string" || !title.trim() || title.length > 150 || /[\r\n]/.test(title)) throw Error("Enter an action title up to 150 characters.");
  const status = patch.status ?? existing?.status ?? "do-soon";
  if (!TASK_STATUSES.includes(status) || status === "archived") throw Error("Choose a valid action status.");
  const when = validatePlanningDay(patch.when ?? existing?.scheduled_for ?? "");
  const due = validatePlanningDay(patch.due ?? existing?.due ?? "");
  const people = patch.people ?? existing?.people ?? [];
  if (!Array.isArray(people) || people.some(n=>typeof n!=="string" || n.length>150 || /[\r\n]/.test(n))) throw Error("Choose valid people.");
  let notes = patch.notes ?? existing?.notes ?? "";
  if (typeof notes !== "string" || notes.length > 32000) throw Error("Enter action notes up to 32,000 characters.");
  if (!exactCaptureLink(notes, source)) notes = [notes.trim(), captureActionLink(source)].filter(Boolean).join("\n\n");
  const estimated_minutes=validateEstimatedMinutes(patch.minutes===undefined ? existing?.estimated_minutes : patch.minutes);
  return {title:title.trim(),status,completed:status==="completed",scheduled_for:when,due,people:normalizePeople(people),notes,estimated_minutes};
}
export function prepareCaptureAction(record:TaskRecord,path:string,source:CaptureActionSource,patch:CaptureActionPatch,expected:CaptureActionSnapshot|null,create?:{id:string;attachmentFolder:string}):TaskSubtask {
  if (!isOpenObjective(record) || expected === undefined) throw stale();
  const existing=sourceLinkedAction(record,source);
  if (expected === null) {
    if (existing || !create) throw stale();
    const next=checkedPatch(patch,source,null);
    return {id:create.id,title:source.title,completed:false,status:"do-soon",due:"",notes:"",history:"",source_task_id:"",attachment_folder:create.attachmentFolder,...next};
  }
  if (!existing || existing.status==="archived" || expected.objectivePath!==path || expected.taskId!==record.task_id ||
      !sameSnapshot(actionSnapshot(path,record.task_id,existing),expected)) throw stale();
  return {...existing,...checkedPatch(patch,source,existing)};
}
/** Patch one exact YAML node, preserving unrelated record fields and note prose. */
export function patchCaptureAction(markdown:string, taskId:string,path:string,source:CaptureActionSource,patch:CaptureActionPatch,expected:CaptureActionSnapshot|null,
  create:{id:string;attachmentFolder:string}|undefined,now:string):{text:string;action:TaskSubtask} {
  const {record}=parseTaskMarkdown(markdown);
  if(record.task_id!==taskId) throw stale();
  const action=prepareCaptureAction(record,path,source,patch,expected,create);
  const frontmatter=markdown.match(/^---(\r?\n)([\s\S]*?)\r?\n---(?=\r?\n|$)/);
  if(!frontmatter)throw stale();
  const doc=YAML.parseDocument(frontmatter[2]);
  if(doc.errors.length || !YAML.isMap(doc.contents))throw stale();
  if(!doc.has("subtasks") && expected===null)doc.set("subtasks",[]);
  const seq=doc.get("subtasks",true);
  if(!YAML.isSeq(seq)||seq.items.length!==record.subtasks.length)throw stale();
  if(expected===null){
    if(record.subtasks.some(a=>a.id===action.id || a.attachment_folder.toLowerCase()===action.attachment_folder.toLowerCase()))throw stale();
    const clean={...action};
    if(!clean.scheduled_for)delete clean.scheduled_for;
    if(!clean.people?.length)delete clean.people;
    if(clean.estimated_minutes===undefined)delete clean.estimated_minutes;
    seq.flow=false;
    const added=doc.createNode(clean);
    if(YAML.isMap(added))added.flow=false;
    seq.add(added);
  }else{
    const idx=record.subtasks.findIndex(a=>a.id===action.id), node=seq.items[idx];
    if(!YAML.isMap(node)||node.get("id")!==action.id)throw stale();
    // Only canonical editable fields, never unknown custom fields/history.
    for(const name of ["title","status","completed","due","notes","scheduled_for","people","estimated_minutes"] as const){
      const value=action[name];
      if((name==="estimated_minutes"&&value===undefined)||(name==="scheduled_for"&&!value)||(name==="people"&&!(value as string[]).length))node.delete(name);
      else node.set(name,value);
    }
  }
  doc.set("updated_at",now);
  const nl=frontmatter[1];
  return {text:"---"+nl+doc.toString().replace(/\n/g,nl)+"---"+markdown.slice(frontmatter[0].length),action};
}
