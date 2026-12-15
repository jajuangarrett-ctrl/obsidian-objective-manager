import { describe,it,expect } from "vitest";
import { createTaskRecord,parseTaskMarkdown,renderTaskMarkdown,validatePlanningDay } from "@fjg/task-core";
import { focusDeadlines,focusGroups,addFocusDays,searchFocusObjectives,FOLLOW_UP_GROUP } from "./focus-home-model";
import type { IndexedTask } from "./workspace-service";

const anchor="2026-11-26";
const make=(title:string,status="inbox",due="",scheduledFor="",extra={})=>({
  archived:false,taskFile:{path:`02 Programs/One Tasks/${title}/task.md`},
  record:{...createTaskRecord({title,status,due,scheduledFor}),...extra}
}) as unknown as IndexedTask;
const labels=(ts:IndexedTask[], key:Parameters<typeof focusGroups>[1])=>focusGroups(ts,key,anchor,[]).flatMap(g=>g.tasks.map(t=>t.record.title));
describe("Focus Lists smart filters",()=>{
  it("separates scheduled dates from deadlines and uses one group per objective per list",()=>{
    const today=make("Today planned","ongoing","2026-11-30",anchor);
    const both=make("Two dates","do-soon","2026-11-29","2026-11-28");
    const overdue=make("Overdue","waiting","2026-11-25","2026-11-27");
    const priority=make("Priority","do-first");
    const tasks=[today,both,overdue,priority,both];
    expect(labels(tasks,"today")).toEqual(["Today planned","Priority","Overdue"]);
    expect(labels(tasks,"upcoming")).toEqual(["Overdue","Two dates","Today planned"]);
    expect(focusGroups(tasks,"upcoming",anchor,[]).find(g=>g.tasks.includes(both))?.scheduleDay).toBe("2026-11-28");
  });
  it("keeps completion, legacy archive and conversion separate and includes area descendants",()=>{
    const tasks=[make("Capture"),make("Waiting","waiting"),make("Later","on-hold"),make("Any","do-soon"),
      make("Done","completed"),make("Old","completed","","",{__fjgSourceArchived:true}),
      make("Converted","completed","","",{converted_to:{parent_task_id:"a",action_id:"b",converted_at:"now"}})];
    expect(labels(tasks,"inbox")).toEqual(["Capture"]);
    expect(labels(tasks,"someday")).toEqual(["Later"]);
    expect(labels(tasks,"anytime")).toEqual(["Any"]);
    expect(labels(tasks,"logbook")).toEqual(["Done"]);
    expect(focusGroups(tasks,"area:02 Programs/One Tasks",anchor,[{name:"One",label:"One",path:"02 Programs/One Tasks",count:4}])[0].tasks).toHaveLength(4);
  });
  it("lists active Waiting objectives regardless of scheduling, without mixing in On Hold or archived records",()=>{
    const overdue=make("Overdue waiting","waiting","2026-11-25");
    const undated=make("Undated blocker","waiting");
    const upcoming=make("Scheduled waiting","waiting","2026-12-15","2026-12-02");
    const tasks=[undated,upcoming,overdue,overdue,
      make("On hold","on-hold"),make("Finished","completed"),
      {...make("Archived workspace","waiting"),archived:true},
      make("Archived source","waiting","","",{__fjgSourceArchived:true}),
      make("Converted original","waiting","","",{converted_to:{parent_task_id:"a",action_id:"b",converted_at:"now"}})];
    expect(labels(tasks,"waiting")).toEqual(["Overdue waiting","Scheduled waiting","Undated blocker"]);
    expect(focusGroups(tasks,"waiting",anchor,[],"blocker")[0].tasks).toEqual([undated]);
    expect(labels(tasks,"someday")).toEqual(["On hold"]);
    expect(labels(tasks,"past-due")).toEqual(["Overdue waiting"]);
    expect(labels([{...undated,record:{...undated.record,status:"do-soon"}}],"waiting")).toEqual([]);
  });
  it("round-trips an optional planning day without touching due or accepting impossible dates",()=>{
    const record=createTaskRecord({title:"Plan it",due:"2026-12-01",scheduledFor:"2026-11-27"});
    expect(parseTaskMarkdown(renderTaskMarkdown(record)).record).toMatchObject({due:"2026-12-01",scheduled_for:"2026-11-27"});
    expect(renderTaskMarkdown(createTaskRecord({title:"Old format"}))).not.toContain("scheduled_for");
    expect(()=>validatePlanningDay("2026-02-31")).toThrow();
    expect(addFocusDays("2026-12-31",1)).toBe("2027-01-01");
  });
});

it("offers past-due deadlines separately from today's deadlines, stale plans and finished work",()=>{
  const tasks=[make("Overdue waiting","waiting","2026-11-25"),make("Overdue hold","on-hold","2026-10-17","2026-12-02"),
    make("Due today","do-soon",anchor),make("Stale plan","ongoing","","2026-11-24"),make("Finished","completed","2026-11-23")];
  expect(labels(tasks,"past-due")).toEqual(["Overdue waiting","Overdue hold"]);
  expect(focusGroups(tasks,"today",anchor,[])[0]).toMatchObject({label:"Past Due",tasks:[tasks[0]]});
});


it("searches the Home catalog by title, actions, people, and tags across statuses",()=>{
  const exact=make("Café Launch","waiting");
  const completed=make("Café Launch Checklist","completed");
  const action=make("Program work","ongoing","","",{people:["Jamie"],tags:["outreach"],subtasks:[{title:"Café launch invite",status:"do-first"},{title:"Old hidden idea",status:"archived"}]});
  const archive={...make("Café Launch Old","archived"),archived:true};
  const converted=make("Café Launch Copy","waiting","","",{converted_to:{parent_task_id:"a",action_id:"b",converted_at:"now"}});
  const records=[archive,action,completed,exact,exact,converted];
  expect(searchFocusObjectives(records,"  CAFE  launch ")).toEqual([exact,completed,action]);
  expect(searchFocusObjectives(records,"invite JAMIE outreach")).toEqual([action]);
  expect(searchFocusObjectives(records,"hidden idea")).toEqual([]);
  expect(searchFocusObjectives(records,"")).toEqual([]);
});

it("lists each open action on its own deadline without moving or duplicating its objective",()=>{
  const action=(id:string,due:string,status="do-soon",completed=false)=>({id,title:id,due,status,completed});
  const parent=make("Coverage","waiting","2026-12-04","",{subtasks:[
    action("Pod follow-up","2026-12-03"),action("Tomorrow","2026-11-27"),
    action("Today",anchor),action("Overdue","2026-11-25"),action("No deadline",""),
    action("Archived","2026-12-03","archived"),action("Completed by status","2026-12-03","completed"),
    action("Completed by checklist","2026-12-03","do-soon",true),
  ]});
  const done=make("Done","completed","","",{subtasks:[action("Closed parent","2026-12-03")]});
  const archive={...make("Archive","waiting","","",{subtasks:[action("Archived parent","2026-12-03")]}),archived:true};
  const taskList=[parent,done,archive,parent];
  const groups=(list:Parameters<typeof focusGroups>[1])=>focusGroups(taskList,list,anchor,[]);
  const upcoming=groups("upcoming");
  expect(upcoming.map(g=>[g.key,g.tasks.map(x=>x.record.title),g.actions.map(x=>x.action.title)])).toEqual([
    ["2026-11-27",[],["Tomorrow"]],["2026-12-03",[],["Pod follow-up"]],["2026-12-04",["Coverage"],[]],
  ]);
  expect(groups("today").map(g=>g.actions.map(a=>a.action.title))).toEqual([["Overdue"],["Today"]]);
  expect(groups("past-due")[0].actions.map(a=>a.action.title)).toEqual(["Overdue"]);
  expect(groups("waiting")[0].actions).toEqual([]);
  parent.record.subtasks[0].due="2026-12-04";
  expect(groups("upcoming").find(g=>g.key==="2026-12-03")).toBeUndefined();
  expect(groups("upcoming").find(g=>g.key==="2026-12-04")?.actions[0].action.title).toBe("Pod follow-up");
});

it("keeps an action's When, deadline and delegate independent and surfaces Waiting actions", () => {
  const action = { id: "action-one", title: "Send agenda", completed: false, status:"waiting" as const,
    due:"2026-12-03", scheduled_for:anchor, delegated_to:"Robin",
    notes:"Action notes", history:"A dated update", source_task_id:"", attachment_folder:"Subtasks/Send agenda" };
  const task = make("Meeting", "do-soon", "2026-12-08", "", { subtasks:[action] });
  expect(focusGroups([task], "today", anchor, []).flatMap(group => group.actions.map(x => x.action))).toEqual([action]);
  expect(focusGroups([task], "upcoming", anchor, []).find(group => group.key === action.due)?.actions[0].action).toEqual(action);
  expect(focusGroups([task], "waiting", anchor, [], "robin").flatMap(group => group.actions).map(x => x.action.id)).toEqual([action.id]);
  const record = parseTaskMarkdown(renderTaskMarkdown(task.record)).record;
  expect(record.due).toBe("2026-12-08");
  expect(record.scheduled_for).toBeUndefined();
  expect(record.subtasks).toEqual([action]);
});


it("defers only overdue items with a future When and resurfaces each once on its follow-up day", () => {
  const old = "2026-11-25", next = "2026-11-28";
  const item = make("Past due, planned", "waiting", old, next);
  const parent = make("Parent unrelated to action", "ongoing", "2026-12-15", "", { subtasks: [
    { id: "deferred", title: "Action follow-up", due: old, scheduled_for: next, status: "waiting" },
    { id: "today", title: "Action due today", due: anchor, scheduled_for: next, status: "do-soon" },
    { id: "closed", title: "Closed", due: old, scheduled_for: next, status: "completed" }
  ] });
  const dueToday = make("Real deadline today", "do-soon", anchor, next);
  const archived = {...make("Archived", "waiting", old, next),archived:true};
  const tasks = [item, parent, dueToday, archived];
  const grouped = (day: string, list: "today" | "past-due" = "today") => focusGroups(tasks,list,day,[]);
  const counts = (day: string,list: "today" | "past-due") => grouped(day,list)
    .map(g=>[g.key,g.tasks.map(t=>t.record.title),g.actions.map(a=>a.action.id)]);
  expect(counts(anchor,"today")).toEqual([["1-today",["Real deadline today"],["today"]],
    [FOLLOW_UP_GROUP,["Past due, planned"],["deferred"]]]);
  expect(counts(anchor,"past-due")).toEqual([[FOLLOW_UP_GROUP,["Past due, planned"],["deferred"]]]);
  expect(counts(next,"today")).toEqual([["1-today",["Past due, planned","Real deadline today"],["deferred","today"]]]);
  expect(grouped(next)[0].actions[0].due).toBe(old);
  expect(counts("2026-11-29","today")[0]).toEqual(["0-overdue",["Past due, planned","Real deadline today"],["deferred","today"]]);
  expect(item.record.due).toBe(old);
  expect(parent.record.due).toBe("2026-12-15");
  expect(parent.record.subtasks[0].due).toBe(old);
  expect(labels(tasks,"waiting")).toEqual(["Past due, planned"]);
});

it("reports due-only urgency across open statuses without hiding planned follow-ups", () => {
  const old = "2026-11-25", future = "2026-11-28";
  const waiting = make("Waiting overdue","waiting",old,future,{subtasks:[
    {id:"same",title:"A delegated action",due:anchor,status:"delegate",scheduled_for:future},
    {id:"same",title:"Duplicate action",due:anchor,status:"waiting"},
    {id:"done",title:"Checked",due:old,status:"waiting",completed:true},
    {id:"done2",title:"Completed",due:old,status:"completed"},
    {id:"arch",title:"Archived action",due:old,status:"archived"},
    {id:"plan",title:"When only",scheduled_for:anchor,status:"waiting"}
  ]});
  const another = make("A second parent","on-hold",future,"",{subtasks:[
    {id:"same",title:"Another action",due:anchor,status:"waiting"}
  ]});
  const records = [waiting, another, waiting, make("Today objective","inbox",anchor,future),
    make("When only","do-first","",anchor), make("No date","do-first"), make("Future","ongoing",future,anchor),
    make("Done","completed",old,"",{subtasks:[{id:"orphan",title:"Closed parent",due:old,status:"waiting"}]}),
    make("Archived","archived",old), {...make("Archived scope","waiting",old),archived:true},
    make("Archived source","waiting",old,"",{__fjgSourceArchived:true}),
    make("Converted","waiting",old,"",{converted_to:{parent_task_id:"p",action_id:"a",converted_at:"now"}})];
  const names = (items: ReturnType<typeof focusDeadlines>["dueToday"]) => items.map(e=>e.action?.title ?? e.task.record.title);
  const deadlines = focusDeadlines(records,anchor);
  expect(names(deadlines.dueToday)).toEqual(["A delegated action","Another action","Today objective"]);
  expect(names(deadlines.pastDue)).toEqual(["Waiting overdue"]);
  expect(focusDeadlines(records,"2026-11-27").dueToday).toHaveLength(0);
  expect(focusDeadlines(records,"2026-11-27").pastDue).toHaveLength(4);
});
