import type { TaskRecord } from "@fjg/task-core";
export const AGENDA_FOLDER = "05 People/Agenda Items";
export const OBJECTIVE_AGENDA_PATH = `${AGENDA_FOLDER}/_objectives.json`;
export const personKey = (name: string): string => name.trim().replace(/\s+/g, " ").toLocaleLowerCase();
export function normalizePeople(names: readonly string[]): string[] {
  const result = new Map<string,string>();
  for (const value of names) { const name = String(value).trim().replace(/\s+/g," "); if(name && !result.has(personKey(name))) result.set(personKey(name),name); }
  return [...result.values()];
}
export function matchesPerson(record: Pick<TaskRecord,"people">, person: string): boolean {
  return !person || (person === "__none__" ? !record.people?.length : (record.people || []).some(name=>personKey(name)===personKey(person)));
}
export function agendaObjectives(tasks: readonly {record:TaskRecord; archived:boolean; taskFile:{path:string}}[]) {
  return tasks.filter(task=>!task.archived && !["completed","archived"].includes(task.record.status) && task.record.agenda_selected && task.record.people?.length)
    .map(({record,taskFile})=>({id:record.task_id,title:record.title,people:normalizePeople(record.people || []),status:record.status,due:record.due,priority:record.priority,path:taskFile.path}))
    .sort((a,b)=>a.id.localeCompare(b.id));
}

/** Preserve saved choices; only an unconfigured first assignment receives the default. */
export function agendaChoice(record: Pick<TaskRecord, "people" | "agenda_selected" | "agenda_preference_set">, people: readonly string[], explicit?: boolean): boolean {
  if (explicit !== undefined) return explicit;
  if (record.agenda_preference_set || record.people?.length || !people.length) return record.agenda_selected === true;
  return true;
}


/** An action is a distinct agenda row even when its parent is not on an agenda. */
export function agendaActions(tasks: readonly {record:TaskRecord; archived:boolean; taskFile:{path:string}}[]) {
  return tasks.filter(task => !task.archived && !task.record.converted_to && !["completed","archived"].includes(task.record.status))
    .flatMap(({record,taskFile}) => record.subtasks
      .filter(action => !action.completed && !["completed","archived"].includes(action.status) && normalizePeople(action.people || []).length)
      .map(action => ({id:action.id,parentId:record.task_id,parentTitle:record.title,title:action.title,
        people:normalizePeople(action.people || []),status:action.status,due:action.due,path:taskFile.path})))
    .sort((a,b)=>a.parentId.localeCompare(b.parentId)||a.id.localeCompare(b.id));
}
