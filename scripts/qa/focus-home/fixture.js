import { ObjectiveFilesBrowser } from "../../../apps/obsidian-plugin/src/objective-files-browser.ts";
import { ActionWorkspaceModal } from "../../../apps/obsidian-plugin/src/action-workspace-modal.ts";
import { LiveVoiceModal } from "../../../apps/obsidian-plugin/src/live-voice-modal.ts";
import { LiveConversationView } from "../../../apps/obsidian-plugin/src/live-conversation-view.ts";
import { Platform } from "obsidian";
import { ObjectiveFileReviewModal } from "../../../apps/obsidian-plugin/src/objective-file-review-ui.ts";
import { ObjectiveWorkspaceModal } from "../../../apps/obsidian-plugin/src/objective-workspace-modal.ts";
import { ObjectiveSelection } from "../../../apps/obsidian-plugin/src/objective-selection.ts";

import { DeleteObjectiveModal } from "../../../apps/obsidian-plugin/src/delete-objective-modal.ts";
import { TaskRelocationModal, TaskDueDateModal, RenameTaskModal } from "../../../apps/obsidian-plugin/src/modals.ts";
import { TFile, TFolder } from "obsidian";
import { TaskDashboardView } from "../../../apps/obsidian-plugin/src/dashboard-view.ts";
import { localDateKey } from "../../../apps/obsidian-plugin/src/dashboard-date.ts";
import { addFocusDays } from "../../../apps/obsidian-plugin/src/focus-home-model.ts";
window.fixtureEvents=[];
const openActionWorkspace=ActionWorkspaceModal.prototype.onOpen;
ActionWorkspaceModal.prototype.onOpen=function() {
  openActionWorkspace.call(this);
  // Obsidian supplies the close control; add its equivalent in the mock host.
  this.modalEl.createEl("button",{text:"Close action details"}).addEventListener("click",()=>this.close());
};
const day=localDateKey(), tomorrow=addFocusDays(day,1), later=addFocusDays(day,3);
const area="02 Programs/Synthetic Program/Synthetic Tasks";
let id=0;
function make(title,status,other={},dest="08 Tasks/Inbox/Files") {
  const folderPath=dest+"/"+title;
  return {folderPath,taskFile:new TFile(folderPath+"/task.md"),notes:"## Notes\nSynthetic objective summary.",updates:[],relatedFiles:[],statusAssigned:true,archived:false,
    record:{task_id:"obj_"+(++id),title,status,due:"",completed_at:day+"T12:00:00Z",updated_at:day+"T12:00:00Z",priority:"normal",project:"",tags:[],people:[],delegated_to:"",...other,subtasks:(other.subtasks||[]).map(a=>({notes:"",due:"",...a}))}};
}
const tasks=[
 make("Coordinate Three Temporary Counselor Offices During the Campus Renovation Across All Service Locations","waiting",{due:addFocusDays(day,-2)}),
 make("Prepare the Annual Enrollment and Outreach Report Across All Programs and Campus Locations","on-hold",{due:addFocusDays(day,-1)}),
 make("Completed overdue fixture","completed",{due:addFocusDays(day,-1)}),
 make("Confirm advisor coverage","do-first",{due:day,subtasks:[{id:"a",title:"Check draft schedule",status:"do-soon",due:tomorrow,completed:false}]}),
 make("Prepare workshop agenda","do-soon",{scheduled_for:tomorrow,due:later},area),
 make("A historical completed objective","completed"),
 make("Inbox draft","inbox"),
 make("Hold until later","on-hold"),
 make("Historical archived copy","completed",{__fjgSourceArchived:true}),
 ...Array.from({length:34},(_,i)=>make("Fixture row "+String(i).padStart(2,"0"),"do-first",{scheduled_for:day})),
 ...Array.from({length:29},(_,i)=>make("Coming row "+String(i).padStart(2,"0"),"do-soon",{scheduled_for:later})),
];
tasks.push(make("Synthetic coverage objective","waiting",{due:addFocusDays(day,5),
  subtasks:[{id:"pod",title:"Follow up on the pod",status:"do-soon",due:addFocusDays(day,4),completed:false}]}));
const parityTask=tasks[3];
parityTask.record.subtasks.push({id:"done",title:"Send final schedule",status:"completed",completed:true});
parityTask.record.people=["Example colleague"];
parityTask.record.agenda_selected=true;
parityTask.relatedFiles=[{file:new TFile(parityTask.folderPath+"/Files/Synthetic briefing.md"),kind:"note"}];
parityTask.updatesFile=new TFile(parityTask.folderPath+"/Updates.md");
parityTask.updates=[{type:"update",actor:"Example author",timestamp:day+"T12:00:00Z",text:"Synthetic update for Home parity."}];
const convertedParent=make("Synthetic parent objective with a long title spanning several lines when viewed in a narrow workspace pane","waiting");
const convertedOriginal=make("Follow up regarding overdue payments and confirm the remaining balances with the accounting team before the next program review meeting","waiting",{converted_to:{parent_task_id:convertedParent.record.task_id,action_id:"converted-action"}});
convertedParent.record.subtasks.push({id:"converted-action",source_task_id:convertedOriginal.record.task_id,title:"Check each outstanding balance and document the final reconciliation with the accounting team",status:"do-soon"});
tasks.push(convertedOriginal,convertedParent);
if (new URL(location.href).searchParams.has("order")) {
  parityTask.record.subtasks.splice(1, 0, {id:"delegated",title:"Hidden delegated fixture",status:"delegate",completed:false});
  parityTask.record.subtasks.push({id:"later-action",title:"Call the workshop team",status:"do-soon",completed:false});
}
if (new URL(location.href).searchParams.has("follow-up")) {
  const due=addFocusDays(day,-1);
  const progress=make("HR approval follow-up","waiting",{due});
  progress.updates=[{type:"update",text:"Emailed HR for approval.",timestamp:day}];
  tasks.push(progress, make("Deadline cannot be hidden","do-soon",{due:day,scheduled_for:tomorrow}));
  parityTask.record.subtasks.push({id:"later-follow",title:"Check with HR",status:"waiting",completed:false,
    due,scheduled_for:tomorrow,history:`### ${day}T12:00:00Z\n\nSent the draft to HR.`});
}
if (new URL(location.href).searchParams.has("urgent")) {
  tasks.push(make("Urgent waiting with a future follow-up", "waiting", {due:addFocusDays(day,-3),scheduled_for:tomorrow}));
  tasks.push(make("Urgent delegated parent", "delegate", {due:later,subtasks:[
    {id:"same",title:"Urgent delegated action",status:"delegate",due:day,scheduled_for:tomorrow},
    {id:"done",title:"Urgent completed action",status:"completed",due:day}
  ]}));
}
const duplicate=new Set();
const get=id=>{if(duplicate.has(id))throw Error("Conflicting copies.");const t=tasks.find(t=>t.record.task_id===id);if(!t)throw Error("Not indexed");return t;};
const app={workspace:{on:()=>()=>{},getLeaf:()=>({openFile:async file=>record("open-related")(file.path)})},vault:{getAllLoadedFiles:()=>[new TFolder(area)]}};
const attachments = new Map();
const filesRoot = new TFolder(parityTask.folderPath + "/Files");
const attachmentsSubfolder = new TFolder(filesRoot.path + "/Reports");
const evidence = new TFile(attachmentsSubfolder.path + "/Evidence.pdf");
const photo = new TFile(filesRoot.path + "/Campus photo.png");
filesRoot.children = [photo, ...parityTask.relatedFiles.map(row => row.file), attachmentsSubfolder];
attachmentsSubfolder.children = [evidence];
for (const entry of [filesRoot, ...filesRoot.children, evidence]) attachments.set(entry.path, entry);
app.vault.getAbstractFileByPath = path => attachments.get(path) ?? null;
let saveGate;
const holdSave=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});saveGate={promise,resolve,reject};};
const gate=async()=>{if(saveGate){const pending=saveGate; await pending.promise;}};
const finishSave=fail=>{const pending=saveGate; saveGate=undefined;if(fail)pending.reject(new Error("Fixture save failed"));else pending.resolve();};
function changeFixtureDates(field,changes) {
 const result={changed:[],unchanged:[],skipped:[]};
 for (const change of changes) {
   const task=get(change.taskId), target=change.actionId?task.record.subtasks.find(a=>a.id===change.actionId):task.record;
   if(!target || (target[field]||"")!==change.prior) {result.skipped.push({target:change,reason:"Stale"});continue;}
   if(change.prior===change.day){result.unchanged.push(change);continue;}
   target[field]=change.day;
   result.changed.push(change);
   window.fixtureEvents.push({action:"bulk-date",field,actionId:change.actionId,day:change.day,scheduled:target.scheduled_for,due:target.due,status:target.status});
 }
 return result;
}
const service={
 async bulkChangeStatuses(changes){
   const changed=[],unchanged=[],skipped=[];
   for(const change of changes){
     const t=get(change.taskId),target=change.actionId?t.record.subtasks.find(a=>a.id===change.actionId):t.record;
     if(!target||target.status!==change.prior){skipped.push({target:change,reason:"Stale"});continue;}
     if(target.status===change.status){unchanged.push(change);continue;}
     target.status=change.status;
     if(change.actionId)target.completed=target.status==="completed";
     changed.push(change);
     window.fixtureEvents.push({action:"bulk-status",actionId:change.actionId,status:target.status,due:target.due,when:target.scheduled_for});
   }
   return {changed,unchanged,skipped};
 },
 bulkChangeDueDates:async changes=>changeFixtureDates("due",changes),
 bulkChangePlanningDays:async changes=>changeFixtureDates("scheduled_for",changes),
 list:()=>tasks,getById:get,startHereFile:()=>null,catalog:()=>[],objectiveFiles:id=>get(id).relatedFiles,subtaskFiles:()=>[],projectNames:()=>[],peopleNames:()=>[],refresh:async()=>{},
 async createTask(p) {const t=make(p.title,p.status,{scheduled_for:p.scheduledFor,subtasks:p.initialActions.map((title,i)=>({id:"a"+i,title,status:"do-soon"})),tags:p.tags},p.destination);tasks.unshift(t);window.fixtureEvents.push({action:"capture",p});return t;},
 async changePlanningDay(id,day,path,prior){
   const t=get(id); if(path!==t.taskFile.path||prior!==(t.record.scheduled_for||""))throw Error("Stale instance");
   t.record={...t.record,scheduled_for:day};
   window.fixtureEvents.push({action:"plan",id,day,due:t.record.due}); return {...t};
 },
 async changeStatus(id,status){await gate();const t=get(id);const before=t.record.status; t.record={...t.record,status:status==="restore"?t.record.completed_from_status||"inbox":status,completed_from_status:before,updated_at:new Date().toISOString()};return {...t};},
 async reorderChecklistActions(id,path,expected,order) {
   const t=get(id), old=t.record.subtasks;
   if (t.taskFile.path!==path || expected.join()!==old.map(x=>x.id).join()) throw Error("Checklist changed.");
   const map=new Map(old.map(x=>[x.id,x])), moving=new Set(order);
   let i=0;
   t.record={...t.record,subtasks:old.map(x=>moving.has(x.id)?map.get(order[i++]):x)};
   window.fixtureEvents.push({action:"reorder-actions",ids:t.record.subtasks.map(x=>x.id)});
 },
 async patchActionDetails(target,before,fields) {
   const t=get(target.id);
   const action=t.record.subtasks.find(a=>a.id===target.actionId);
   if (!action || t.taskFile.path!==target.observedPath || action!==before) throw Error("Stale fixture action");
   const patch=Object.fromEntries(Object.entries(fields).filter(([k,v])=>(v||"")!==(action[k]||"")));
   Object.assign(action,patch);
   window.fixtureEvents.push({action:"save-action",patch,parentDue:t.record.due});
 },
 async updateSubtask(id,a,patch){await gate();const r=get(id).record;const action=r.subtasks.find(x=>x.id===a);Object.assign(action,patch);action.completed=action.status==="completed";window.fixtureEvents.push({action:"save-action",patch,parentDue:r.due});},
};
const record=(name)=>(...args)=>window.fixtureEvents.push({action:name,args});
const plugin={app,releaseObjectiveChatHost:()=>{},objectiveSelection:new ObjectiveSelection(),workspaceService:service,settings:{dashboardDefault:"do-first",inboxRoot:"08 Tasks/Inbox",hideCompletedActions:localStorage.getItem("hideCompletedActions")==="true", hideDelegatedActions:localStorage.getItem("hideDelegatedActions")==="true"},saveSettings:async()=>{ for(const key of ["hideCompletedActions","hideDelegatedActions"]) localStorage.setItem(key,String(plugin.settings[key])); },refreshDashboard:()=>view.render(),openLiveVoice:record("voice"),openObjectiveChat:record("objective-chat"),openObjectiveFileReview:(id, observedPath, mode)=>{
  record("review")(id,observedPath,mode);
  if(mode!=="view" || id!==parityTask.record.task_id)return;
  const fact=(text)=>({text,kind:"fact",evidence:["s1"]});
  const saved={reviewedAt:"2026-12-03T16:00:00Z",model:"gpt-6.2-sol",
    changes:{added:[],changed:["Reports/Synthetic briefing.md"],removed:[]},
    sources:[{id:"s1",path:"Reports/Synthetic briefing.md",state:"included"},{id:"s2",path:"skipped.bin",state:"unsupported"}],
    report:{goal:[],status:[fact("Advisor coverage confirmed for two locations.")],
      updates:[fact("A third location requested coverage.")],analysis:[fact("Synthetic cross-file analysis.")],
      blockers:[fact("Room assignment is pending.")],decisions:[],gaps:[],
      nextSteps:Array.from({length:4},(_,i)=>({...fact("Suggested action "+(i+1)),kind:"recommendation",owner:i===0?"Example advisor":"",due:"",rationale:"Check the staffing memo."}))}};
  new ObjectiveFileReviewModal(app,{view:async()=>saved},{id,observedPath},mode,
    async source=>record("review-source")(source.path)).open();
},openPeoplePicker:record("people"),
 browseTaskFiles:id=>{const t=get(id);new ObjectiveFilesBrowser(app,t.record.title,t.folderPath+"/Files").open();},openTaskFileLocation:record("finder"),showTaskFileLocationInFileFocus:record("reveal"),copyTaskFolderPath:record("copy"),openUpdateModal:record("add-update"),
 openTaskFileModal:record("add-file"),openDeleteObjectiveModal:record("delete-preview"),openArchiveTaskModal:record("complete-confirmation"),openTaskDueDateModal:(id)=>{const {record:r}=get(id);new TaskDueDateModal(app,r.title,r.due,async (due)=>{window.fixtureEvents.push({action:"save-deadline",old:r.due,due});r.due=due;view.render();}).open();},openObjectiveWorkspace:(id,folder,actions)=>{record("files")(id,folder,actions);if(actions)new ObjectiveWorkspaceModal(app,plugin,id,folder,actions).open();},openTaskUpdates:record("updates"),openRenameTaskModal:(id)=>{
   record("rename")(id);
   if(!window.focusFixture.testRenameDialog) return;
   new RenameTaskModal(app,get(id).record.title,async title=>{
     if(title==="Conflicting name") throw Error("A file already exists at the destination.");
     record("rename-submit")(id,title);
   }).open();
 },openTaskRelocationModal:()=>new TaskRelocationModal(app,"Synthetic objective","08 Tasks/Inbox/Files",[
  "02 Programs/Synthetic Program","02 Programs/Synthetic Program/Long Folder Name for Wrapping on Narrow Mobile Screens",
  "03 Areas/Synthetic reference"
],async (path)=>record("move")(path)).open(),openTask:record("open"),openObjectiveActionModal:record("add-action")};
const view=new TaskDashboardView({app,containerEl:document.querySelector(".workspace-leaf")},plugin);
const openDelete=(blocked=false)=>new DeleteObjectiveModal(app,{
  id:"synthetic",title:"Synthetic objective",taskPath:"Vault/Synthetic/Objective.md",roots:["Vault/Synthetic"],
  files:[{path:"Vault/Synthetic/Attachment.md",hash:"synthetic"}],folders:["Vault/Synthetic"],
  actions:[],externalFiles:[],incoming:["Other note.md"],linkWarnings:[{source:"Other note.md",target:"Vault/Synthetic/Attachment.md",attachment:true}],
  blockers:blocked?["Contains another objective"]:[],fingerprint:"synthetic"
},async confirmation=>record("trash-preview")(confirmation)).open();
window.focusFixture={addDelegatedAction:()=>{parityTask.record.subtasks.push({id:"delegated",title:"Send agenda to team",status:"delegate",completed:false});view.render();},openDeadline:()=>plugin.openTaskDueDateModal(get("obj_4").record.task_id),convertedTitle:convertedOriginal.record.title,openDelete,day,tomorrow,later,holdSave,finishSave,rerender:()=>view.render(),duplicate:()=>duplicate.add(tasks.find(t=>t.record.title==="Confirm advisor coverage").record.task_id)};
if (new URL(location.href).searchParams.has("chat")) {
  const workspaceRoot = document.querySelector(".workspace-split.mod-root");
  const leaves = [{ view }];
  let active = leaves[0], chat;
  Platform.isMobile = new URL(location.href).searchParams.get("chat") !== "desktop";
  const show = leaf => {
    active = leaf;
    leaves.forEach(({view}) => { if (view?.containerEl) view.containerEl.style.display = view !== leaf.view ? "none" : ""; });
  };
  Object.assign(app.workspace, {
    containerEl: workspaceRoot.parentElement,
    getMostRecentLeaf: () => active,
    iterateAllLeaves: fn => leaves.forEach(fn),
    getLeavesOfType: type => leaves.filter(l => l.view?.getViewType() === type),
    revealLeaf: async leaf => show(leaf),
    getLeaf: () => {
      const leaf = { app, containerEl: workspaceRoot.createDiv({cls:"workspace-leaf"}),
        async setViewState() { this.view = new LiveConversationView(this); await this.view.onOpen(); },
        async openFile(file) {
          this.view = {containerEl:this.containerEl,getViewType:()=>"markdown",getState:()=>({file:file.path})};
          this.containerEl.createEl("h2",{text:file.name}); this.containerEl.createEl("p",{text:"Synthetic file content"});
          show(this);
        },
        detach() { this.view?.onClose?.(); this.containerEl.remove(); leaves.splice(leaves.indexOf(this),1);
          if (active===this) show(leaves[0]); }
      };
      leaf.containerEl.style.display = "none";
      leaves.push(leaf);
      return leaf;
    },
  });
  plugin.openObjectiveChat = (id, observedPath, host) => {
    if (chat) return chat.restore();
    chat = new LiveVoiceModal(app,plugin,()=>"fixture",()=>{chat=undefined;},{
      objective:{id,observedPath,title:get(id).record.title},
      workspace:{},host
    });
    chat.open();
  };
  plugin.releaseObjectiveChatHost = host => chat?.releaseObjectiveHost(host);
  window.focusFixture.closeChat = () => chat?.close();
  window.focusFixture.openWorkspace = () => new ObjectiveWorkspaceModal(app,plugin,parityTask.record.task_id).open();
}
view.onOpen().then(()=>{document.body.dataset.fixtureReady="true";}).catch(e=>{document.body.dataset.fixtureError=String(e);throw e;});
