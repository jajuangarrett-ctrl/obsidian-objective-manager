import { isConvertedOriginal, planningDay } from "@fjg/task-core";
import { objectiveAreaPath, type ObjectiveArea } from "./area-model";
import type { IndexedTask } from "./workspace-service";

export const FOCUS_LISTS = [
  { key: "inbox", label: "Inbox", icon: "inbox", tone: "blue" },
  { key: "today", label: "Today", icon: "star", tone: "gold" },
  { key: "past-due", label: "Past Due", icon: "calendar-clock", tone: "red" },
  { key: "upcoming", label: "Upcoming", icon: "calendar-days", tone: "pink" },
  { key: "anytime", label: "Anytime", icon: "layers", tone: "teal" },
  { key: "waiting", label: "Waiting", icon: "hourglass", tone: "amber" },
  { key: "someday", label: "Someday", icon: "archive", tone: "amber" },
  { key: "logbook", label: "Logbook", icon: "book-check", tone: "green" },
] as const;

export type FocusList = (typeof FOCUS_LISTS)[number]["key"] | `area:${string}`;
export type FocusAction = { task: IndexedTask; action: IndexedTask["record"]["subtasks"][number]; due: string };
export type FocusGroup = { key: string; label: string; tasks: IndexedTask[]; actions: FocusAction[]; scheduleDay?: string };
export const FOLLOW_UP_GROUP = "3-follow-up";
// Keep the deadline itself untouched. Only an explicit When changes where
// an overdue item appears; a deadline due today always stays in Today.
function homeDateBucket(list: "today" | "past-due", today: string, plan: string, due: string) {
  if (due && due < today) {
    if (plan > today) return FOLLOW_UP_GROUP;
    if (list === "past-due" || plan !== today) return "0-overdue";
  }
  if (list === "today" && ((due && due <= today) || (plan && plan <= today))) return "1-today";
  return "";
}

export const canUseFocusObjective = (t: IndexedTask) => !t.archived && !t.record.__fjgSourceArchived
  && t.record.status !== "archived" && !isConvertedOriginal(t.record);
export const canScheduleFocusObjective = (t: IndexedTask) => canUseFocusObjective(t) && t.record.status !== "completed";

export type FocusDeadline = { task: IndexedTask; action?: FocusAction["action"]; due: string };

/** Home urgency uses real deadlines only, regardless of planning day or open status. */
export function focusDeadlines(tasks: readonly IndexedTask[], today: string) {
  const dueToday: FocusDeadline[] = [], pastDue: FocusDeadline[] = [];
  const seen = new Set<string>();
  const add = (task: IndexedTask, due: string, action?: FocusDeadline["action"]) => {
    if (!due || due > today) return;
    (due === today ? dueToday : pastDue).push({ task, action, due });
  };
  for (const task of tasks) {
    const r = task.record;
    if (!canScheduleFocusObjective(task) || seen.has(r.task_id)) continue;
    seen.add(r.task_id);
    add(task, planningDay(r.due));
    const actionIds = new Set<string>();
    for (const action of r.subtasks) {
      if (action.completed || action.status === "completed" || action.status === "archived" || actionIds.has(action.id)) continue;
      actionIds.add(action.id);
      add(task, planningDay(action.due), action);
    }
  }
  const compare = (a: FocusDeadline, b: FocusDeadline) =>
    a.due.localeCompare(b.due)
    || (a.action?.title ?? a.task.record.title).localeCompare(b.action?.title ?? b.task.record.title)
    || a.task.record.task_id.localeCompare(b.task.record.task_id)
    || (a.action?.id ?? "").localeCompare(b.action?.id ?? "");
  return { dueToday: dueToday.sort(compare), pastDue: pastDue.sort(compare) };
}

const searchText = (text: string) => text.normalize("NFKD").replace(/\p{M}/gu, "").toLocaleLowerCase();

/** Search across Home lists, not just the currently visible date or status. */
export function searchFocusObjectives(tasks: readonly IndexedTask[], query: string): IndexedTask[] {
  const phrase = searchText(query.trim()).replace(/\s+/g, " ");
  if (!phrase) return [];
  const words = phrase.split(" ");
  const seen = new Set<string>();
  const matches: Array<{task: IndexedTask; rank: number}> = [];
  for (const task of tasks) {
    if (!canUseFocusObjective(task) || seen.has(task.record.task_id)) continue;
    seen.add(task.record.task_id);
    const { title, project, people, tags, subtasks } = task.record;
    const name = searchText(title);
    const haystack = searchText([title, project, ...(people ?? []), ...tags,
      ...subtasks.filter(action => action.status !== "archived").map(action => action.title)].join(" "));
    if (words.every(word => haystack.includes(word))) matches.push({
      task, rank: name === phrase ? 0 : name.startsWith(phrase) ? 1 : name.includes(phrase) ? 2 : words.every(word => name.includes(word)) ? 3 : 4,
    });
  }
  return matches.sort((a,b) => a.rank - b.rank
    || Number(a.task.record.status === "completed") - Number(b.task.record.status === "completed")
    || a.task.record.title.localeCompare(b.task.record.title)
    || a.task.record.task_id.localeCompare(b.task.record.task_id)).map(match => match.task);
}

export function focusDayLabel(day: string): string {
  return new Date(day + "T12:00:00").toLocaleDateString(undefined, {weekday:"short",month:"short",day:"numeric",...(day.slice(0,4)!==String(new Date().getFullYear())?{year:"numeric"}:{})});
}
export function addFocusDays(day: string, days: number): string {
  const date = new Date(day + "T12:00:00Z");
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0,10);
}
export function focusGroups(tasks: readonly IndexedTask[], list: FocusList, today: string, areas: readonly ObjectiveArea[], query = ""): FocusGroup[] {
  const needle = query.trim().toLocaleLowerCase();
  const groups = new Map<string, FocusGroup>();
  const seen = new Set<string>();
  const add = (key: string, label: string, task?: IndexedTask, scheduleDay?: string, action?: FocusAction) => {
    const group = groups.get(key) ?? {key,label,tasks:[],actions:[],scheduleDay};
    if (task) group.tasks.push(task);
    if (action) group.actions.push(action);
    groups.set(key, group);
  };
  const addDated = (task: IndexedTask, plan: string, due: string, action?: FocusAction) => {
    if (list !== "today" && list !== "past-due") return false;
    const key = homeDateBucket(list, today, plan, due);
    if (!key) return false;
    add(key, key === FOLLOW_UP_GROUP ? "Follow-up scheduled" : key === "1-today" ? "Today"
      : list === "today" ? "Past Due" : "", action ? undefined : task, key === "1-today" ? today : undefined, action);
    return true;
  };
  if (list==="upcoming") add(addFocusDays(today,1),"Tomorrow",undefined,addFocusDays(today,1));
  if (list==="today") add("1-today","Today",undefined,today);
  for (const task of tasks) {
    const r = task.record;
    if(!canUseFocusObjective(task) || seen.has(r.task_id)) continue;
    seen.add(r.task_id);
    const done = r.status === "completed";
    const dateList = list === "today" || list === "upcoming" || list === "past-due";
    if (!done && (dateList || list === "waiting" || list === "someday")) {
      const parentText = [r.title,r.project,...r.tags].join(" ").toLocaleLowerCase();
      const actionIds = new Set<string>();
      for (const action of r.subtasks) {
        const due = planningDay(action.due), plan = planningDay(action.scheduled_for);
        if (action.completed || action.status === "completed" || action.status === "archived" ||
            actionIds.has(action.id) || (needle && !parentText.includes(needle) &&
              ![action.title,action.delegated_to].join(" ").toLocaleLowerCase().includes(needle))) continue;
        actionIds.add(action.id);
        const dates = [plan,due].filter(Boolean).sort();
        const entry = {task, action, due};
        if (list === "waiting" ? action.status === "waiting" : list === "someday" && action.status === "on-hold")
          add("list","",undefined,undefined,entry);
        else if (!addDated(task, plan, due, entry) && list === "upcoming") {
          const day = dates.find(date=>date>today);
          if (day) add(day,day === addFocusDays(today,1) ? "Tomorrow" : focusDayLabel(day),undefined,day,entry);
        }
      }
    }
    if (needle && ![r.title,r.project,...r.tags,...r.subtasks.map(x=>x.title)].join(" ").toLocaleLowerCase().includes(needle)) continue;
    const plan = planningDay(r.scheduled_for), due = planningDay(r.due);
    const dates = [plan,due].filter(Boolean).sort();
    if (list==="logbook") {
      if (done) { const day = planningDay(r.completed_at.slice(0,10)); add(day||"0000",day ? focusDayLabel(day) : "Earlier",task); }
    } else if (!done) {
      if (list==="past-due" || list==="today") {
        if (!addDated(task, plan, due) && list==="today" && !dates.length && r.status==="do-first")
          add("2-priority","Do First · not scheduled",task);
      } else if (list==="upcoming") {
        const day = dates.find(date=>date>today);
        if (day) add(day,day===addFocusDays(today,1)?"Tomorrow":focusDayLabel(day),task,day);
      } else if (list==="inbox" ? r.status==="inbox" && !plan
        : list==="waiting" ? r.status==="waiting"
        : list==="someday" ? r.status==="on-hold"
        : list==="anytime" ? !dates.length && ["do-first","do-soon","ongoing"].includes(r.status)
        : list.startsWith("area:") && objectiveAreaPath(task,areas)===list.slice(5)) {
        add("list","",task);
      }
    }
  }
  return [...groups.values()].filter(g=>g.tasks.length || g.actions.length || (!needle && !!g.scheduleDay))
    .sort((a,b)=>(list==="logbook"?-1:1)*a.key.localeCompare(b.key)).map(g=>({...g,actions:g.actions.sort((a,b)=>
      (g.key === FOLLOW_UP_GROUP ? (a.action.scheduled_for || "").localeCompare(b.action.scheduled_for || "") : 0)
      || a.due.localeCompare(b.due) || a.action.title.localeCompare(b.action.title)
      || a.task.record.task_id.localeCompare(b.task.record.task_id) || a.action.id.localeCompare(b.action.id)),tasks:g.tasks.sort((a,b)=>
      (g.key === FOLLOW_UP_GROUP ? (a.record.scheduled_for || "").localeCompare(b.record.scheduled_for || "") : 0) ||
      (list==="logbook" ? b.record.completed_at.localeCompare(a.record.completed_at) : 0) ||
      (a.record.due||"9999").localeCompare(b.record.due||"9999") ||
      b.record.updated_at.localeCompare(a.record.updated_at) || a.record.title.localeCompare(b.record.title) || a.record.task_id.localeCompare(b.record.task_id))}));
}
