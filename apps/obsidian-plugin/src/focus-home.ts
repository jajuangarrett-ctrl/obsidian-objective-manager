import { invertStatusChanges, isBulkStatus } from "./bulk-status";
import { renderRelatedCaptures } from "./related-captures";
import { renderChecklistOrderButton } from "./action-checklist-order";
import { hiddenChecklistMessage, actionProgressLabel, renderActionProgress, renderChecklistVisibilityToggles, visibleChecklistActions } from "./action-checklist-visibility";
import { Component, MarkdownRenderer, Notice, setIcon, TFolder } from "obsidian";
import { canTransition, planningDay, statusLabel, validatePlanningDay, type TaskStatus } from "@fjg/task-core";
import type FjgTaskManagerPlugin from "../main";
import type { IndexedTask } from "./workspace-service";
import { mountExpandedContent } from "./lazy-details";
import { renderActionWorkspaceButton } from "./action-workspace-modal";
import { objectiveAreas } from "./area-model";
import { parseTaskUpdatePreviews } from "./update-preview";
import { localDateKey } from "./dashboard-date";
import { OBJECTIVE_STATUS_CHOICES } from "./dashboard-model";
import { actionCanChangeWhen, invertWhenChanges, WhenSelection, whenTarget, type BulkDateField } from "./bulk-when";
import { canScheduleFocusObjective, canUseFocusObjective, FOCUS_LISTS, FOLLOW_UP_GROUP, focusDeadlines, focusDayLabel, focusGroups, searchFocusObjectives, type FocusList, type FocusAction, type FocusDeadline } from "./focus-home-model";

type BulkField = BulkDateField | "status";
type Pane = 0 | 1;
interface ObjectiveDetailSections {
  controls(parent: HTMLElement, task: IndexedTask, guard: () => void, reopen: () => void): void;
  files(parent: HTMLElement, task: IndexedTask, disclosure: { initiallyOpen: boolean; onToggle: (open: boolean) => void }): void;
  actions(parent: HTMLElement, task: IndexedTask): void;
  updates(parent: HTMLElement, task: IndexedTask): void;
}
type SectionToolbar = { expanded: boolean; controls: string; toggle: () => boolean };
type Draft = { title: string; notes: string; when: string; checklist: string; tags: string; destination: string };
type Undo = { text: string; apply: () => Promise<unknown> };
type Drag = { type: "objective"; id: string; path: string; prior: string } | {type:"capture"};
const emptyDraft = (when = "", destination = ""): Draft => ({title:"",notes:"",when,checklist:"",tags:"",destination});
const description = (s: string) => s.split(/\r?\n/).map(x=>x.trim())
  .filter(x=>x && !/^#{1,6}\s|^[-*]\s*\[[x ]\]/i.test(x)).slice(0,3).join(" ").slice(0,700);
const isTextInput = (el: Element | null): el is HTMLInputElement|HTMLTextAreaElement =>
  el?.tagName==="INPUT" || el?.tagName==="TEXTAREA";

export class FocusHome {
  private lists: [FocusList, FocusList] = ["today", "upcoming"];
  private activePane: Pane = 0;
  private selected: [string,string] = ["",""];
  private layout: "split" | "sidebar" | "single" = "split";
  private readonly positions = new Map<string,number>();
  private picker: Pane | null = null;
  private search = "";
  private objectiveSearch?: { query: string; result?: { id: string; path: string; wide: boolean } };
  private draft?: Draft;
  private drag?: Drag;
  private undo?: Undo;
  private busy = false;
  private pendingCheck?: { key: string; checked: boolean };
  private restoreKey = "";
  private promiseError = "";
  private scheduleId = "";
  private postpone = "";
  private bulkField?: BulkField;
  private bulkStatus = "";
  private readonly whenSelection = new WhenSelection();
  private bulkDay = "";
  private detailId = "";
  private detailPath = "";
  private detailReturnKey = "";
  private readingWide = false;
  private urgentOpen = true;
  private urgentShowAll = false;
  private markdown?: Component;
  private cancelDayRefresh?: () => void;
  private readonly expandedFiles = new Set<string>();
  private readonly expandedFollowUps = new Set<string>();
  private readonly expandedCaptures = new Set<string>();
  private readonly expandedHistory = new Set<string>();
  constructor(private plugin: FjgTaskManagerPlugin, private redraw: () => void, private objective: ObjectiveDetailSections) {}

  dispose(): void {
    this.markdown?.unload(); this.markdown=undefined;
    this.cancelDayRefresh?.(); this.cancelDayRefresh=undefined;
  }

  private refreshAfterMidnight(shell: HTMLElement, today: string): void {
    this.cancelDayRefresh?.();
    const win=shell.ownerDocument.defaultView;
    if(!win)return;
    const midnight=new Date();
    midnight.setHours(24,0,0,0);
    const refresh=()=>{if(shell.isConnected && localDateKey()!==today)this.redraw();};
    const timer=win.setTimeout(refresh,Math.max(1,midnight.getTime()-Date.now()+100));
    win.addEventListener("focus",refresh);
    this.cancelDayRefresh=()=>{
      win.clearTimeout(timer);
      win.removeEventListener("focus",refresh);
    };
  }

  snapshot(root: HTMLElement): void {
    const urgent = root.querySelector<HTMLDetailsElement>("details.fjg-focus-urgent");
    if (urgent) this.urgentOpen = urgent.open;
    this.dispose();
    root.querySelectorAll<HTMLElement>("[data-focus-scroll]").forEach(el => {
      if (el.getClientRects().length) this.positions.set(el.dataset.focusScroll!,el.scrollTop);
    });
  }

  render(root: HTMLElement, tasks: IndexedTask[], sections: SectionToolbar): void {
    const areas = objectiveAreas(this.plugin.app.vault.getAllLoadedFiles().filter(f=>f instanceof TFolder).map(f=>f.path),tasks);
    const picks = [...FOCUS_LISTS, ...areas.map(a=>({key:`area:${a.path}` as const,label:a.label,icon:"folder",tone:"blue"}))];
    const label = (key:FocusList)=>picks.find(p=>p.key===key)?.label || "Today";
    for(const p of [0,1] as const) if (!picks.some(x=>x.key===this.lists[p])) this.lists[p]=p===0?"today":"upcoming";
    const shell = root.createEl("section",{cls:"fjg-focus-home",attr:{"aria-label":"Focus Lists"}});
    shell.dataset.layout=this.layout;
    shell.dataset.activePane=String(this.activePane);
    const landscape=()=>!!shell.ownerDocument.defaultView?.matchMedia("(orientation: landscape)").matches && shell.clientWidth>=690;
    const searchSession = this.objectiveSearch;
    const closeSearch = () => {
      this.objectiveSearch = undefined;
      this.scheduleId = "";
      this.positions.delete("objective-search");
      jump("focus-search-button");
    };
    const closeDetail=()=>{
      if (searchSession?.result) {
        searchSession.result = undefined;
        this.scheduleId = "";
        jump("focus-objective-search");
        return;
      }
      const id=this.detailId;
      this.detailId="";this.detailPath="";this.readingWide=false;this.scheduleId="";
      const key=this.detailReturnKey || `focus-row-0-${id}`; this.detailReturnKey="";
      jump(key);
    };
    const button=(parent:HTMLElement,text:string,act:()=>void,opts:{cls?:string,icon?:string,key?:string,label?:string,pressed?:boolean}={})=>{
      const el=parent.createEl("button",{type:"button",cls:opts.cls,attr:{
        ...(opts.key?{"data-focus-key":opts.key}:{}),...(opts.label?{"aria-label":opts.label}:{}),...(opts.pressed===undefined?{}:{"aria-pressed":String(opts.pressed)})}});
      if(opts.icon) setIcon(el.createSpan({cls:"fjg-focus-icon",attr:{"aria-hidden":"true"}}),opts.icon);
      if(text) el.createSpan({text});
      el.addEventListener("click",act);return el;
    };
    // Reflect a tap before writing vault files. Keep the pending mark across redraws,
    // but leave ordering and Logbook membership to the confirmed record.
    const checkButton=(parent:HTMLElement, key:string, checked:boolean, title:string, action:()=>Promise<unknown>,
      opts:{ checklist?:boolean; disabled?:boolean }={})=>{
      const draw=(value:boolean, pending:boolean)=>{
        const icon=el.querySelector<HTMLElement>(".fjg-focus-icon");
        if(icon) setIcon(icon,value?"circle-check":"circle");
        el.setAttribute("aria-pressed",String(value));
        if(pending)el.setAttribute("aria-busy","true");
        else el.removeAttribute("aria-busy");
        el.disabled=!!opts.disabled||pending;
      };
      const el=button(parent,"",()=>void this.run(async()=>{
        this.pendingCheck={key,checked:!checked};
        draw(!checked,true);
        try { await action(); }
        finally { this.pendingCheck=undefined; }
        this.plugin.refreshDashboard();
      },el),{cls:opts.checklist?"fjg-focus-action-toggle":"fjg-focus-check",
        label:`${checked?"Reopen":"Complete"} ${title}`,icon:checked?"circle-check":"circle",pressed:checked});
      const pending=this.pendingCheck?.key===key?this.pendingCheck:undefined;
      if(pending)draw(pending.checked,true);
      else el.disabled=!!opts.disabled;
      return el;
    };
    const jump=(key:string)=>{this.restoreKey=key;this.redraw();};
    const bulkField=this.bulkField;
    const bulkLabel=bulkField==="status"?"Status":bulkField==="due"?"Due":"When";
    const bulkKey=(field:BulkField)=>field==="status"?"focus-bulk-status":field==="due"?"focus-bulk-due":"focus-bulk-when";
    const closeBulk=()=>{
      this.bulkField=undefined;this.whenSelection.clear();this.bulkDay="";this.bulkStatus="";
      if(bulkField)jump(bulkKey(bulkField));
    };
    const selectionButton=(row:HTMLElement,task:IndexedTask,action?:FocusAction["action"])=>{
      if(!bulkField)return;
      const target=whenTarget(task,action,bulkField);
      const enabled=bulkField==="status"
        ? canUseFocusObjective(task)&&(!action||(task.record.status!=="completed"&&action.status!=="archived"))
        : canScheduleFocusObjective(task)&&(!action||actionCanChangeWhen(action));
      const checked=this.whenSelection.has(target);
      const region=row.closest(".fjg-focus-pane")?.getAttribute("aria-label") ?? "details";
      const key=JSON.stringify([bulkField,row.dataset.bulkRegion ?? region,target.taskId,target.actionId || null]);
      const el=button(row,"",()=>{
        if (this.busy || !enabled) return;
        this.whenSelection.set(target,!checked);
        jump(key);
      },{key,cls:"fjg-focus-when-check",icon:checked?"square-check":"square",pressed:checked,
        label:`${checked?"Unselect":"Select"} ${target.actionId?"action":"objective"} ${target.title} for bulk ${bulkLabel}`});
      el.disabled=!enabled;
      row.toggleClass("is-bulk-when-selected",checked);
    };

    const run=(action:()=>Promise<unknown>,from?:HTMLButtonElement|HTMLInputElement|HTMLSelectElement)=>void this.run(action,from);
    const taskNow=(task:IndexedTask,editing=true)=>{
      const current=this.plugin.workspaceService.getById(task.record.task_id);
      if (current.taskFile.path!==task.taskFile.path || (editing && !canUseFocusObjective(current))) throw new Error("This objective changed. Reopen it before editing.");
      return current;
    };
    const changeDay=(task:IndexedTask, day:string, prior=task.record.scheduled_for||"")=>{
      if(day===prior) return;
      run(async()=>{
        const current=taskNow(task);
        const saved=await this.plugin.workspaceService.changePlanningDay(current.record.task_id,day,current.taskFile.path,prior);
        this.scheduleId="";this.undo={text:day?"Planning day updated":"Planning day cleared",apply:()=>this.plugin.workspaceService.changePlanningDay(current.record.task_id,prior,saved.taskFile.path,day)};
        this.plugin.refreshDashboard();
      });
    };
    const capture=(date="",pane:Pane=0)=>{
      const list=this.lists[pane]; this.draft??=emptyDraft(date,list.startsWith("area:")?list.slice(5):"");
      this.promiseError="";jump("focus-capture-title");
    };
    const setList=(pane:Pane,key:FocusList)=>{
      if(pane===0){this.detailId="";this.detailPath="";this.detailReturnKey="";this.readingWide=false;}
      this.lists[pane]=key;this.selected[pane]="";this.picker=null;this.search="";this.scheduleId="";
      jump(pane===0?"focus-primary-pick":"focus-secondary-pick");
    };
    const toolbar=shell.createDiv({cls:"fjg-focus-toolbar"});
    button(toolbar,"Lists",()=>{this.objectiveSearch=undefined;this.picker=this.picker!==null?null:(this.detailId?0:this.activePane); this.search="";jump(this.picker!==null?"focus-jump":"focus-lists");},{icon:"panel-left",key:"focus-lists"});
    const layout=toolbar.createEl("select",{cls:"fjg-focus-layout",attr:{"aria-label":"Home layout","data-focus-key":"focus-layout"}});
    for(const [key,text] of [["split","Book Split"],["sidebar","Sidebar"],["single","Single Pane"]])layout.createEl("option",{value:key,text});
    layout.value=this.layout;layout.addEventListener("change",()=>{this.layout=layout.value as typeof this.layout;if(this.layout!=="split")this.activePane=0;this.picker=null;jump("focus-layout");});
    button(toolbar,"",()=>this.plugin.openLiveVoice(()=>JSON.stringify({mode:"home",focusList:this.lists[0],secondaryList:this.layout==="split"?this.lists[1]:undefined})),{label:"Talk to Vault",icon:"mic"});
    const trailing=toolbar.createDiv({cls:"fjg-focus-toolbar-end"});
    const searchButton = button(trailing,"",()=>{
      if (searchSession) { closeSearch(); return; }
      this.objectiveSearch = { query: "" };
      this.picker = null;
      this.scheduleId = "";
      jump("focus-objective-search");
    }, { cls: "fjg-focus-search-button", label: "Search objectives", icon: "search", key: "focus-search-button" });
    searchButton.title = "Search objectives";
    searchButton.setAttribute("aria-expanded", String(!!searchSession));
    for(const [field,label,icon] of [["scheduled_for","Bulk When","calendar-range"],["due","Bulk Due","calendar-clock"],["status","Bulk Status","list-checks"]] as const){
      const key=bulkKey(field);
      const toggle=button(trailing,"",()=>{
        if(this.busy)return;
        if(bulkField===field){closeBulk();return;}
        this.bulkField=field;this.whenSelection.clear();this.bulkDay="";this.bulkStatus="";
        this.scheduleId="";this.promiseError="";this.picker=null;
        jump(key);
      },{cls:"fjg-focus-bulk-when-toggle",label,icon,key});
      toggle.title=field==="status"?"Bulk Status: change selected items’ status":field==="due"?"Bulk Due: change deadlines for selected items":"Bulk When: reschedule selected items";
      toggle.setAttribute("aria-expanded",String(bulkField===field));
    }
    const add=button(trailing,"",()=>capture("",this.layout==="split"?this.activePane:0),{cls:"fjg-focus-plus",label:"Quick Entry",icon:"plus",key:"focus-add-0"});
    add.draggable=true;
    add.addEventListener("dragstart",ev=>{this.drag={type:"capture"};ev.dataTransfer?.setData("text/plain","New objective");if(ev.dataTransfer)ev.dataTransfer.effectAllowed="copy";});
    add.addEventListener("dragend",()=>{this.drag=undefined;});
    let sectionsExpanded=sections.expanded;
    const updateSectionsButton=()=>{
      const label=sectionsExpanded ? "Hide section toolbar" : "Show section toolbar";
      sectionsButton.setAttribute("aria-expanded",String(sectionsExpanded));
      sectionsButton.setAttribute("aria-label",label);
      sectionsButton.title=label;
    };
    const sectionsButton=button(trailing,"",()=>{sectionsExpanded=sections.toggle();updateSectionsButton();},
      {cls:"fjg-focus-sections-toggle",icon:"panel-top"});
    sectionsButton.setAttribute("aria-controls",sections.controls);
    updateSectionsButton();
    if(bulkField==="status" && !this.draft){
      const chosen=this.whenSelection.snapshot(),service=this.plugin.workspaceService;
      const panel=shell.createDiv({cls:"fjg-focus-bulk-when",attr:{role:"region","aria-label":"Bulk Status"}});
      panel.createEl("strong",{text:`Bulk Status · ${chosen.length} selected`,attr:{"aria-live":"polite"}});
      const controls=panel.createDiv({cls:"fjg-focus-bulk-when-controls"});
      const select=controls.createEl("select",{attr:{"aria-label":"New status","data-focus-key":"focus-bulk-status-value"}});
      select.createEl("option",{text:"Choose status",value:""});
      for(const value of OBJECTIVE_STATUS_CHOICES)select.createEl("option",{text:statusLabel(value),value});
      select.value=this.bulkStatus;
      const apply=button(controls,"Apply",()=>run(async()=>{
        const status=this.bulkStatus;
        if(!isBulkStatus(status)||!chosen.length)return;
        const {changed,unchanged,skipped}=await service.bulkChangeStatuses(chosen.map(item=>({...item,status})));
        this.bulkField=undefined;this.whenSelection.clear();this.bulkStatus="";
        const summary=[
          changed.length?`Updated status for ${changed.length} ${changed.length===1?"item":"items"}`:"",
          unchanged.length?`${unchanged.length} already ${statusLabel(status)}`:"",
          skipped.length?`${skipped.length} skipped because they changed or couldn’t be saved`:"",
        ].filter(Boolean).join(" · ");
        if(changed.length)this.undo={text:summary,apply:async()=>{
          const restored=await service.bulkChangeStatuses(invertStatusChanges(changed));
          new Notice(`Restored status for ${restored.changed.length} ${restored.changed.length===1?"item":"items"}`+
            (restored.skipped.length?`; ${restored.skipped.length} no longer matched and were left unchanged.`:"."));
        }};
        if(skipped.length||!changed.length)new Notice(summary||"No statuses changed.");
        this.restoreKey=bulkKey(bulkField);this.plugin.refreshDashboard();
      },apply),{cls:"mod-cta"});
      const sync=()=>{this.bulkStatus=select.value;apply.disabled=!isBulkStatus(this.bulkStatus)||!chosen.length;};
      select.addEventListener("change",sync);sync();
      button(controls,"Cancel",()=>{if(!this.busy)closeBulk();});
      if(!chosen.length)panel.createEl("p",{text:"Select objectives or actions. When and Due dates stay the same."});
    }else if(bulkField && !this.draft) {
      const service=this.plugin.workspaceService;
      const save=bulkField==="due"?service.bulkChangeDueDates.bind(service):service.bulkChangePlanningDays.bind(service);
      const chosen=this.whenSelection.snapshot();
      const panel=shell.createDiv({cls:"fjg-focus-bulk-when",attr:{role:"region","aria-label":`Bulk ${bulkLabel}`}});
      panel.createEl("strong",{text:`Bulk ${bulkLabel} · ${chosen.length} selected`,attr:{"aria-live":"polite"}});
      const controls=panel.createDiv({cls:"fjg-focus-bulk-when-controls"});
      const input=controls.createEl("input",{type:"date",attr:{"aria-label":`New ${bulkLabel} date`,"data-focus-key":"focus-bulk-date"}});
      input.value=this.bulkDay;
      const saveDate=async(day:string)=>{
        if(!chosen.length)return;
        const results=await save(chosen.map(item=>({...item,day})));
        this.bulkField=undefined;this.whenSelection.clear();this.bulkDay="";this.bulkStatus="";
        const {changed,unchanged,skipped}=results;
        const summary=[
          changed.length?`${day?"Updated":"Cleared"} ${bulkLabel} for ${changed.length} ${changed.length===1?"item":"items"}`:"",
          unchanged.length?`${unchanged.length} ${day?"already on that date":"already without a date"}`:"",
          skipped.length?`${skipped.length} skipped because they changed, were unavailable, or couldn't be saved`:"",
        ].filter(Boolean).join(" · ");
        if(changed.length) this.undo={text:summary,apply:async()=>{
          const restored=await save(invertWhenChanges(changed));
          const failures=restored.skipped.length;
          new Notice(`Restored ${bulkLabel} for ${restored.changed.length} ${restored.changed.length===1?"item":"items"}`+
            (failures?`; ${failures} no longer matched and were left unchanged.`:"."));
        }};
        if(skipped.length || !changed.length) new Notice(summary || `No ${bulkLabel} dates changed.`);
        this.restoreKey=bulkKey(bulkField);this.plugin.refreshDashboard();
      };
      const apply=button(controls,"Apply",()=>run(async()=>{
        const day=validatePlanningDay(this.bulkDay);
        if(day)await saveDate(day);
      },apply),{cls:"mod-cta"});
      const clear=button(controls,"Clear date",()=>run(()=>saveDate(""),clear));
      clear.title=`Remove the ${bulkLabel} date from selected items without changing the other date`;
      clear.disabled=!chosen.some(item=>Boolean(item.prior));
      const readValue=()=>{this.bulkDay=input.value;apply.disabled=!this.bulkDay || !chosen.length;};
      input.addEventListener("input",readValue);input.addEventListener("change",readValue);readValue();
      button(controls,"Cancel",()=>{if(!this.busy)closeBulk();});
      if(!chosen.length) panel.createEl("p",{text:bulkField==="due"?"Select objectives or actions. When dates stay the same.":"Select objectives or actions. Deadlines stay the same."});
    }
    if(this.undo){
      const undo=this.undo, notice=shell.createDiv({cls:"fjg-focus-undo",attr:{role:"status"}});
      notice.createSpan({text:undo.text});
      button(notice,"Undo",()=>run(async()=>{await undo.apply();this.undo=undefined;this.plugin.refreshDashboard();}),{key:"focus-undo"});
      button(notice,"",()=>{this.undo=undefined;this.redraw();},{icon:"x",label:"Dismiss undo"});
    }
    if(this.promiseError && !this.draft) shell.createEl("p",{cls:"fjg-focus-error",text:this.promiseError,attr:{role:"alert"}});

    if(this.draft) {
      shell.addClass("is-capturing");
      const draft=this.draft, form=shell.createEl("form",{cls:"fjg-focus-capture",attr:{"aria-label":"Quick Entry"}});
      const head=form.createDiv({cls:"fjg-focus-capture-head"}); head.createEl("h2",{text:"New objective"});
      button(head,"Cancel",()=>{if(this.busy)return;this.draft=undefined;this.promiseError="";jump("focus-add-0");},{icon:"x"});
      const fields=form.createDiv({cls:"fjg-focus-fields"});
      const field=(label:string, key:keyof Draft, type="text")=>{
        const wrap=fields.createEl("label");wrap.createSpan({text:label});
        const input=type==="textarea"?wrap.createEl("textarea",{attr:{rows:key==="checklist"?"3":"2",autocapitalize:"none"}}):wrap.createEl("input",{type,attr:type==="text"?{autocapitalize:"none"}:{}});
        input.value=draft[key];input.dataset.focusKey="focus-capture-"+key;
        input.addEventListener("input",()=>{draft[key]=input.value;});
        if(key==="title"){input.required=true;input.maxLength=240;}
        return input;
      };
      field("Title","title");field("Notes","notes","textarea");field("Checklist · one action per line","checklist","textarea");field("Tags · comma separated","tags");field("When · optional","when","date");
      const dest=fields.createEl("label"); dest.createSpan({text:"Save to"});
      const choose=dest.createEl("select");
      choose.createEl("option",{value:"",text:"Inbox"});
      for(const a of areas) choose.createEl("option",{value:a.path,text:a.label});
      choose.value=draft.destination;choose.addEventListener("change",()=>{draft.destination=choose.value;});
      if(this.promiseError) fields.createEl("p",{text:this.promiseError,cls:"fjg-focus-error",attr:{role:"alert"}});
      const footer=form.createDiv({cls:"fjg-focus-capture-footer"}); const save=footer.createEl("button",{type:"submit",cls:"mod-cta",text:"Save Objective"});
      save.disabled=this.busy;
      form.addEventListener("submit",event=>{event.preventDefault();run(async()=>{
        if(!draft.title.trim()) throw new Error("Enter an objective title.");
        await this.plugin.workspaceService.createTask({title:draft.title.trim(),details:draft.notes,status:"inbox",scheduledFor:validatePlanningDay(draft.when),destination:draft.destination||undefined,
          tags:draft.tags.split(",").map(t=>t.trim()).filter(Boolean),initialActions:draft.checklist.split(/\r?\n/).map(t=>t.trim()).filter(Boolean)});
        this.draft=undefined;this.restoreKey="focus-add-0";this.plugin.refreshDashboard();new Notice("Objective captured.");
      },save);});
      this.restore(shell);
      return;
    }

    const listNav=(parent:HTMLElement,pane:Pane,searchable:boolean)=>{
      const nav=parent.createEl("nav",{cls:"fjg-focus-lists",attr:{"aria-label":searchable?"Choose a focus list":"Focus lists sidebar"}});
      const populate=(target:HTMLElement,query="")=>{
        target.empty();const q=query.toLocaleLowerCase().trim();
        for(const pick of picks.filter(x=>!q || x.label.toLocaleLowerCase().includes(q))){
          const item=button(target,pick.label,()=>setList(pane,pick.key),{icon:pick.icon,pressed:this.lists[pane]===pick.key});
          item.dataset.tone=pick.tone;if(pick.key.startsWith("area:"))item.addClass("is-area");
        }
        if(!target.childElementCount)target.createEl("p",{text:"No matching lists",cls:"fjg-focus-empty"});
      };
      if(searchable){
        nav.createEl("h2",{text:pane===0?"Lists":"Second list"});
        const field=nav.createEl("input",{type:"search",placeholder:"Jump to a list",attr:{"aria-label":"Find a list","data-focus-key":"focus-jump",autocapitalize:"none"}});
        field.value=this.search;const options=nav.createDiv();
        field.addEventListener("input",()=>{this.search=field.value;populate(options,this.search);});
        field.addEventListener("keydown",ev=>{if(ev.key==="Enter"){ev.preventDefault();options.querySelector("button")?.click();}if(ev.key==="Escape"){this.picker=null;jump("focus-lists");}});
        populate(options,this.search);
      }else populate(nav);
    };

    if(this.picker!==null){
      const back=shell.createDiv({cls:"fjg-focus-picker"});
      button(back,"Back to list",()=>{this.picker=null;jump("focus-lists");},{icon:"chevron-left"});
      listNav(back,this.picker,true);this.restore(shell);return;
    }

    const today=localDateKey();
    this.refreshAfterMidnight(shell,today);
    const pastDueGroups=focusGroups(tasks,"past-due",today,areas);
    const pastDueCount=pastDueGroups.reduce((sum, group) => sum + group.tasks.length + group.actions.length, 0);
    const pastDueLabel=`${pastDueCount} past-due ${pastDueGroups.some(group=>group.actions.length) ? "items" : "objectives"}`;
    const body=shell.createDiv({cls:"fjg-focus-body"});
    const selection = searchSession ? searchSession.result : { id: this.detailId, path: this.detailPath, wide: this.readingWide };
    const focusedTask = selection && tasks.find(t=>t.record.task_id===selection.id && t.taskFile.path===selection.path && canUseFocusObjective(t));
    if (searchSession) {
      if (!focusedTask) searchSession.result = undefined;
      shell.addClass("is-objective-search");
      if (!focusedTask) shell.addClass("is-searching");
      shell.dataset.activePane = "0";
    } else if (this.detailId && !focusedTask) {
      this.detailId="";this.detailPath="";this.detailReturnKey="";this.readingWide=false;
    }
    if(focusedTask){shell.addClass("has-objective-detail");shell.toggleClass("is-reading-wide",!!selection?.wide);}
    if (!searchSession) {
      const sidebar=body.createDiv({cls:"fjg-focus-sidebar"}); if(this.layout==="sidebar") listNav(sidebar,0,false);
    }
    const updateStatus=async(task:IndexedTask,target:TaskStatus|"restore",refresh=true)=>{
      const r=task.record,id=r.task_id;
      const current=taskNow(task);
      if(current.record.status!==r.status)throw new Error("This objective changed. Refresh before changing its status.");
      if(target!=="restore" && (target===r.status || !OBJECTIVE_STATUS_CHOICES.some(option=>option===target) || !canTransition(r.status,target))) return;
      const saved=await this.plugin.workspaceService.changeStatus(id,target);
      this.undo={text:`Status changed to ${statusLabel(saved.record.status)}`,apply:async()=>{
        const now=taskNow(saved);
        if(now.record.status!==saved.record.status || now.record.updated_at!==saved.record.updated_at)throw new Error("This objective has changed since that action.");
        await this.plugin.workspaceService.changeStatus(id,r.status);
      }};
      if(refresh)this.plugin.refreshDashboard();
    };
    const renderAction=(row:HTMLElement, task:IndexedTask, action:FocusAction["action"], scheduled=false, followUp=false)=>{
      const id=task.record.task_id,done=task.record.status==="completed";
      if(bulkField) selectionButton(row,task,action);
      else checkButton(row,JSON.stringify([id,action.id]),action.completed,action.title,async()=>{
        const current=taskNow(task),fresh=current.record.subtasks.find(x=>x.id===action.id);
        if(!fresh||fresh.status!==action.status||current.record.status==="completed")throw new Error("This action changed. Reopen it before editing.");
        await this.plugin.workspaceService.updateSubtask(id,action.id,{status:action.completed?"do-soon":"completed"});
      },{checklist:true,disabled:done});
      const title=renderActionWorkspaceButton(row,task,action,this.plugin,"title");
      if(action.people?.length)title.createEl("small",{text:`People: ${action.people.join(", ")}`,cls:"fjg-focus-action-due"});
      const actionDay=planningDay(action.due);
      if(actionDay)title.createEl("small",{text:`${scheduled && actionDay < today ? "Past due" : "Due"} ${focusDayLabel(actionDay)}`,cls:"fjg-focus-action-due"});
      if (action.status !== "do-soon" && !action.completed) title.createEl("small",{text:statusLabel(action.status),cls:"fjg-focus-action-due"});
      const plan=planningDay(action.scheduled_for);
      if(plan) title.createEl("small",{text:`${followUp ? "Follow up" : "Planned"} ${focusDayLabel(plan)}`,cls:"fjg-focus-action-due fjg-focus-planning-date"});
      if(followUp) {
        const latest = parseTaskUpdatePreviews(action.history || "")[0];
        const preview = latest && description(latest.text).slice(0,140);
        if(preview) title.createEl("small",{text:`Last update: ${preview}`,cls:"fjg-focus-action-due"});
      }
      renderActionWorkspaceButton(row,task,action,this.plugin,true);
    };
    const renderDetails=(detail:HTMLElement,task:IndexedTask,pane:Pane,full=false)=>{
      const r=task.record,id=r.task_id,done=r.status==="completed";
      const actions=r.subtasks.filter(x=>x.status!=="archived");
      const tools=detail.createDiv({cls:"fjg-focus-tools"});
      // A native select, outside the title button, sits with the other expanded actions.
      const status=tools.createEl("select",{cls:"fjg-focus-status",attr:{"aria-label":`Status for ${r.title}`}});
      for(const value of OBJECTIVE_STATUS_CHOICES) if(canTransition(r.status,value)) status.createEl("option",{text:statusLabel(value),value});
      status.value=r.status;
      status.addEventListener("change",()=>{
        const target=status.value as TaskStatus;
        status.value=r.status;
        run(()=>updateStatus(task,target),status);
      });
      const people = `People: ${(r.people || []).join(", ") || "None"}${r.agenda_selected ? " · On agendas" : ""}`;
      if (done) {
        if (r.people?.length || r.agenda_selected) tools.createSpan({ text: people, cls: "fjg-task-static-meta" });
      } else {
        button(tools, people, () => run(async () => {
          taskNow(task); this.plugin.openPeoplePicker(id);
        }), { label: `Choose People for ${r.title}` });
      }
      if (r.delegated_to) tools.createSpan({ text: `Delegated to ${r.delegated_to}`, cls: "fjg-task-static-meta" });
      if(!done){
        if(!bulkField) button(tools,"When",()=>{this.scheduleId=this.scheduleId===id?"":id;this.postpone=r.scheduled_for||"";jump(this.scheduleId?`focus-when-${pane}-${id}`:full?"focus-objective-detail":`focus-row-${pane}-${id}`);},{icon:"calendar-days"});
        button(tools,"Deadline",()=>this.plugin.openTaskDueDateModal(id));
        button(tools,"Add action",()=>this.plugin.openObjectiveActionModal(id));
      }
      this.objective.controls(detail, task, () => { taskNow(task); }, () => run(() => updateStatus(task, "restore")));
      if(this.scheduleId===id && !done){
        const date=detail.createDiv({cls:"fjg-focus-schedule"});
        const input=date.createEl("input",{type:"date",attr:{"aria-label":`Planning day for ${r.title}`,"data-focus-key":`focus-when-${pane}-${id}`}});input.value=this.postpone;
        input.addEventListener("input",()=>{this.postpone=input.value;});
        button(date,"Save",()=>changeDay(task,input.value));
        button(date,"Today",()=>changeDay(task,today));
        button(date,"Clear",()=>changeDay(task,""));
      }
      const disclosureKey = JSON.stringify([pane, id]);
      try {
        this.objective.files(detail, task, {
          initiallyOpen: this.expandedFiles.has(disclosureKey),
          onToggle: (open) => { if (open) this.expandedFiles.add(disclosureKey); else this.expandedFiles.delete(disclosureKey); },
        });
      } catch (error) {
        detail.createEl("p", { text: `Could not load objective files: ${error instanceof Error ? error.message : String(error)}` });
      }
      if(actions.length){
        const checklist=detail.createDiv({cls:"fjg-focus-checklist"});
        const heading=checklist.createDiv({cls:"fjg-checklist-heading"});
        heading.createEl(full?"h3":"h4",{text:"Checklist"});
        const complete=actions.filter(action=>action.completed).length;
        const progress=heading.createDiv({cls:"fjg-checklist-progress"});
        progress.createSpan({text:actionProgressLabel(complete,actions.length)});
        renderActionProgress(progress,complete,actions.length);
        renderChecklistVisibilityToggles(heading,this.plugin,undefined,`focus-checklist-visibility-${pane}-${id}`);
        const visible=visibleChecklistActions(actions,this.plugin.settings);
        renderChecklistOrderButton(heading,task,visible,this.plugin);
        if(!visible.length) checklist.createEl("p",{text:hiddenChecklistMessage(actions),cls:"fjg-checklist-empty"});
        for(const action of visible){
          const row=checklist.createDiv({cls:"fjg-focus-action-row"});
          renderAction(row,task,action);
        }
      }
      if(full && task.notes.trim()){
        detail.createEl("h3",{text:"Objective notes"});
        const target=detail.createDiv({cls:"fjg-focus-notes markdown-rendered"});
        this.markdown=new Component();this.markdown.load();
        const component=this.markdown;
        void MarkdownRenderer.render(this.plugin.app,task.notes,target,task.taskFile.path,component)
          .catch(()=>{if(target.isConnected)target.textContent=task.notes;});
      }else {
        const preview=description(task.notes);
        if(preview)detail.createEl("p",{text:preview});
      }
      if (actions.length) this.objective.actions(detail, task);
      const capturesPath = task.taskFile.path;
      renderRelatedCaptures(detail, this.plugin.app, capturesPath, {
        initiallyOpen: this.expandedCaptures.has(disclosureKey),
        onToggle: (open) => { if (open) this.expandedCaptures.add(disclosureKey); else this.expandedCaptures.delete(disclosureKey); },
        onCreateAction: task.archived || task.record.status === "completed" ? undefined : (source) => this.plugin.createActionFromCaptureV1(capturesPath, source),
        verifyObjective: () => { try { return taskNow(task, false).taskFile.path === capturesPath; } catch { return false; } },
      });
      const history = detail.createEl("details", { cls: "fjg-focus-history" });
      history.createEl("summary", { text: "Updates" });
      history.open = this.expandedHistory.has(disclosureKey);
      history.addEventListener("toggle", () => {
        if (!history.isConnected) return;
        if (history.open) this.expandedHistory.add(disclosureKey);
        else this.expandedHistory.delete(disclosureKey);
      });
      mountExpandedContent(history, () => {
        if (task.updates.some(update => update.type !== "created")) this.objective.updates(history, task);
        else {
          history.createEl("p", { text: "No updates yet." });
          button(history, "Open update log", () => run(async () => { taskNow(task); await this.plugin.openTaskUpdates(id); }));
        }
      });
    };
    const renderUrgent = (parent: HTMLElement) => {
      const { dueToday, pastDue } = focusDeadlines(tasks, today);
      const card = parent.createEl("details", { cls: "fjg-focus-urgent" });
      card.open = this.urgentOpen;
      card.addEventListener("toggle", () => { if (card.isConnected) this.urgentOpen = card.open; });
      const summary = card.createEl("summary", { attr: { "data-focus-key": "focus-urgent" } });
      setIcon(summary.createSpan({ cls: "fjg-focus-icon", attr: { "aria-hidden": "true", "data-tone": "red" } }), "calendar-clock");
      summary.createSpan({ text: "Urgent", cls: "fjg-focus-urgent-title" });
      const counts = summary.createSpan({ cls: "fjg-focus-urgent-counts" });
      counts.createSpan({ text: `${dueToday.length} due today` });
      counts.createSpan({ text: `${pastDue.length} past due`, cls: pastDue.length ? "fjg-focus-overdue" : undefined });
      setIcon(summary.createSpan({ cls: "fjg-focus-icon fjg-focus-urgent-chevron", attr: { "aria-hidden": "true" } }), "chevron-down");
      mountExpandedContent(card, () => {
        const contents = card.createDiv({ cls: "fjg-focus-urgent-contents" });
        if (!dueToday.length && !pastDue.length) {
          contents.createEl("p", { text: "No open deadlines due today or past due." });
          return;
        }
        const limit = 3;
        // Keep both groups represented before allocating the remaining preview slots.
        const todaySlots = Math.min(dueToday.length, pastDue.length ? limit - 1 : limit);
        const pastSlots = Math.min(pastDue.length, limit - todaySlots);
        const size = Math.min(dueToday.length, limit - pastSlots) + pastSlots;
        const renderRows = (label: string, rows: FocusDeadline[], slots: number) => {
          if (!rows.length) return;
          const group = contents.createEl("section", { cls: "fjg-focus-urgent-group", attr: { "aria-label": label } });
          group.createEl("h3", { text: label });
          for (const { task, action, due } of rows.slice(0, this.urgentShowAll ? rows.length : slots)) {
            const record = task.record;
            const key = JSON.stringify(["focus-urgent-row", record.task_id, action?.id ?? null]);
            const row = bulkField ? group.createDiv({cls:"fjg-focus-urgent-bulk-row"}) : group;
            if(bulkField){
              row.dataset.bulkRegion="urgent";
              selectionButton(row,task,action);
            }
            const el = button(row, "", () => run(async () => {
              taskNow(task);
              this.activePane=0;this.selected[0]="";this.scheduleId="";this.readingWide=false;
              this.detailId=record.task_id;this.detailPath=task.taskFile.path;this.detailReturnKey=key;
              this.positions.delete("detail:"+record.task_id);jump("focus-objective-detail");
            }), { cls: "fjg-focus-urgent-row", key, label: action ? `Open objective ${record.title} for action ${action.title}` : `Open urgent objective ${record.title}` });
            el.createSpan({ text: action?.title ?? record.title, cls: "fjg-focus-urgent-row-title" });
            const meta = el.createEl("small", { cls: "fjg-focus-meta" });
            if (action) meta.createSpan({ text: `In ${record.title}` });
            const status = action?.status ?? record.status;
            meta.createSpan({ text: statusLabel(status) });
            meta.createSpan({ text: due === today ? "Due today" : `Due ${focusDayLabel(due)}`, cls: due < today ? "fjg-focus-overdue" : undefined });
            const plan = planningDay(action ? action.scheduled_for : record.scheduled_for);
            if (plan > today) meta.createSpan({ text: `Follow up ${focusDayLabel(plan)}`, cls: "fjg-focus-planning-date" });
          }
        };
        renderRows("Due today", dueToday, size - pastSlots);
        renderRows("Past due", pastDue, pastSlots);
        const total = dueToday.length + pastDue.length;
        if (total > limit) button(contents, this.urgentShowAll ? "Show fewer" : `View all ${total}`, () => {
          this.urgentShowAll = !this.urgentShowAll;
          // Start at the card, rather than moving focus to the end of a long list.
          jump("focus-urgent");
        }, { cls: "fjg-focus-urgent-more", pressed: this.urgentShowAll });
      });
    };
    if (searchSession) {
      const part = body.createEl("section", { cls: "fjg-focus-pane is-pane-0 fjg-focus-search", attr: { "aria-label": "Objective search" } });
      const head = part.createDiv({ cls: "fjg-focus-search-head" });
      const field = head.createEl("input", { type: "search", placeholder: "Search objectives…",
        attr: { "aria-label": "Search objectives", "data-focus-key": "focus-objective-search", autocapitalize: "none", autocomplete: "off" } });
      button(head, "Cancel", closeSearch);
      field.value = searchSession.query;
      const scroll = part.createDiv({ cls: "fjg-focus-scroll", attr: { "data-focus-scroll": "objective-search" } });
      const summary = scroll.createEl("p", { cls: "fjg-focus-search-summary", attr: { role: "status" } });
      const results = scroll.createDiv();
      const renderResults = () => {
        results.empty();
        const found = searchFocusObjectives(tasks, searchSession.query);
        summary.textContent = !searchSession.query.trim() ? "Search by objective, action, person, or tag."
          : !found.length ? "No matching objectives."
          : found.length > 100 ? `Showing 100 of ${found.length} matches. Keep typing to narrow the results.`
          : `${found.length} ${found.length === 1 ? "match" : "matches"}`;
        for (const task of found.slice(0, 100)) {
          const selected = searchSession.result?.id === task.record.task_id;
          const row = results.createDiv({ cls: `fjg-focus-row${selected ? " is-open" : ""}` });
          if(bulkField) selectionButton(row,task);
          const name = button(row, task.record.title, () => run(async () => {
            taskNow(task);
            this.scheduleId = "";
            searchSession.result = { id: task.record.task_id, path: task.taskFile.path, wide: false };
            this.positions.delete("search-detail:" + task.record.task_id);
            jump("focus-objective-detail");
          }), { cls: "fjg-focus-title", pressed: selected });
          name.createEl("small", { text: statusLabel(task.record.status) + (task.record.due ? ` · Due ${task.record.due}` : ""), cls: "fjg-focus-meta" });
        }
      };
      field.addEventListener("input", () => {
        searchSession.query = field.value;
        renderResults();
        scroll.scrollTop = 0;
      });
      field.addEventListener("keydown", event => {
        if (event.key === "Enter" && !event.isComposing) { event.preventDefault(); results.querySelector<HTMLButtonElement>(".fjg-focus-title")?.click(); }
      });
      renderResults();
      scroll.scrollTop = this.positions.get("objective-search") || 0;
    } else for(const pane of [0,1] as const){
      if(pane===1 && (this.layout!=="split" || (focusedTask && this.activePane!==1))) continue;
      if(pane===0 && focusedTask && this.activePane===1) continue;
      const list=this.lists[pane], scrollerKey=pane+":"+list;
      const part=body.createEl("section",{cls:`fjg-focus-pane is-pane-${pane}`,attr:{"aria-label":pane===0?"Primary focus list":"Secondary focus list"}});
      const activate=()=>{this.activePane=pane;shell.dataset.activePane=String(pane);};
      part.addEventListener("pointerdown",activate);
      part.addEventListener("focusin",activate);
      const primaryScroll = pane === 0 ? part.createDiv({cls:"fjg-focus-scroll",attr:{"data-focus-scroll":scrollerKey}}) : undefined;
      if (primaryScroll) renderUrgent(primaryScroll);
      const paneHeader=(primaryScroll ?? part).createDiv({cls:"fjg-focus-pane-header"});
      const selectedList=picks.find(p=>p.key===list);
      const heading=paneHeader.createEl("h2",{cls:"fjg-focus-heading"});
      heading.dataset.tone=selectedList?.tone||"blue";
      setIcon(heading.createSpan({cls:"fjg-focus-list-icon",attr:{"aria-hidden":"true"}}),selectedList?.icon||"list");
      heading.createSpan({text:label(list)});
      if(list==="past-due") heading.createSpan({text:String(pastDueCount),cls:"fjg-focus-count",attr:{"aria-label":`${pastDueLabel}`}});
      button(paneHeader,"",()=>{this.picker=pane;this.search="";jump("focus-jump");},{icon:"chevron-down",label:pane?"Choose second list":"Choose primary list",key:pane?"focus-secondary-pick":"focus-primary-pick"});
      const scroller=primaryScroll ?? part.createDiv({cls:"fjg-focus-scroll",attr:{"data-focus-scroll":scrollerKey}});
      const groups=focusGroups(tasks,list,today,areas);
      if(list==="logbook") {
        const count=groups.reduce((total,group)=>total+group.tasks.length,0);
        heading.createSpan({text:String(count),cls:"fjg-focus-count",attr:{"aria-label":`${count} completed ${count===1?"objective":"objectives"}`}});
      }
      if(!groups.some(g=>g.tasks.length || g.actions.length))scroller.createEl("p",{cls:"fjg-focus-empty",text:list==="today"?"Nothing planned for today. Add an objective or schedule one from another list.":list==="past-due"?"No open objectives or actions are past due.":"Nothing in this list yet."});
      const drop=(element:HTMLElement,day:string)=>{
        element.addEventListener("dragover",event=>{if(!this.drag || this.busy)return;event.preventDefault();element.addClass("is-drop");});
        element.addEventListener("dragleave",()=>element.removeClass("is-drop"));
        element.addEventListener("drop",event=>{
          const dragging=this.drag;this.drag=undefined;element.removeClass("is-drop");if(!dragging||this.busy)return;event.preventDefault();
          if(dragging.type==="capture")capture(day,pane);
          else {const current=tasks.find(t=>t.record.task_id===dragging.id&&t.taskFile.path===dragging.path);
            if(current&&canScheduleFocusObjective(current))changeDay(current,day,dragging.prior);}
        });
      };
      for(const group of groups){
        const followUp=group.key===FOLLOW_UP_GROUP;
        const disclosure=followUp ? scroller.createEl("details",{cls:"fjg-focus-follow-ups"}) : undefined;
        if(disclosure) {
          const key=`${pane}:${list}`;
          const count=group.tasks.length + group.actions.length;
          const summary=disclosure.createEl("summary",{text:`Follow-up scheduled (${count})`,attr:{"data-focus-key":`focus-follow-up-${pane}`}});
          disclosure.open=this.expandedFollowUps.has(key);
          disclosure.addEventListener("toggle",()=>{
            if(!disclosure.isConnected)return;
            if(disclosure.open)this.expandedFollowUps.add(key);
            else this.expandedFollowUps.delete(key);
          });
          if (list === "today") summary.title="These deadlines are still past due. Items return to Today on their When date.";
        }
        const section=(disclosure ?? scroller).createEl("section",{cls:"fjg-focus-group"});
        if(group.label && !followUp){
          const caption=section.createDiv({cls:"fjg-focus-date"});
          caption.createEl("h3",{text:group.label});
          if(group.key==="0-overdue") {
            caption.addClass("is-past-due");
            button(caption,`View all · ${group.tasks.length + group.actions.length}`,()=>setList(pane,"past-due"),{cls:"fjg-focus-past-due-link",label:`View all ${pastDueLabel}`});
          }
          if(group.scheduleDay)drop(caption,group.scheduleDay);
        }
        for(const task of group.tasks){
          const r=task.record,id=r.task_id,done=r.status==="completed", opened=this.selected[pane]===id, activeDetail=pane===0&&focusedTask?.record.task_id===id;
          const row=section.createDiv({cls:`fjg-focus-row${opened||activeDetail?" is-open":""}`});
          if(bulkField) selectionButton(row,task);
          else checkButton(row,id,done,r.title,()=>updateStatus(task,done?"restore":"completed",false));
          const name=button(row,"",()=>{
            this.scheduleId="";
            if(pane===0 && landscape()){
              this.activePane=0;this.selected[0]="";this.detailId=id;this.detailPath=task.taskFile.path;this.detailReturnKey=`focus-row-${pane}-${id}`;
              this.positions.delete("detail:"+id);jump("focus-objective-detail");
            }else{
              this.selected[pane]=opened?"":id;jump(`focus-row-${pane}-${id}`);
            }
          },{cls:"fjg-focus-title",key:`focus-row-${pane}-${id}`});
          name.setAttribute("aria-expanded",String(opened||activeDetail));name.createSpan({text:r.title});
          const due=planningDay(r.due), past=!!due && due<today && !done;
          if(r.scheduled_for || r.due){
            const sub=name.createEl("small",{cls:"fjg-focus-meta"});
            if(r.scheduled_for)sub.createSpan({text:`${followUp ? "Follow up" : "Planned"} ${r.scheduled_for}`,cls:"fjg-focus-planning-date"});
            if(r.due)sub.createSpan({text:`${past?"Past due":"Due"} ${r.due}`,cls:past?"fjg-focus-overdue":undefined});
          }
          if(followUp) {
            const latest=task.updates?.find(update=>update.type==="update" || update.type==="note");
            const preview=latest && description(latest.text).slice(0,140);
            if(preview) name.createEl("small",{text:`Last update: ${preview}`,cls:"fjg-focus-meta"});
          }
          if(!bulkField && canScheduleFocusObjective(task)){
            name.draggable=true;
            name.addEventListener("dragstart",ev=>{this.drag={type:"objective",id,path:task.taskFile.path,prior:r.scheduled_for||""};ev.dataTransfer?.setData("text/plain","Objective");if(ev.dataTransfer)ev.dataTransfer.effectAllowed="move";});
            name.addEventListener("dragend",()=>{this.drag=undefined;});
          }

          if(opened && !(pane===0 && focusedTask?.record.task_id===id))renderDetails(section.createDiv({cls:"fjg-focus-detail"}),task,pane);
        }
        for (const {task,action} of group.actions) {
          const key=`focus-action-parent-${pane}-${JSON.stringify([task.record.task_id,action.id])}`;
          const card=section.createDiv({cls:"fjg-focus-dated-action"});
          renderAction(card.createDiv({cls:"fjg-focus-action-row"}),task,action,true,followUp);
          button(card,`Action in ${task.record.title}`,()=>run(async()=>{
            taskNow(task);
            this.activePane=pane;this.scheduleId="";this.readingWide=false;
            this.detailId=task.record.task_id;this.detailPath=task.taskFile.path;this.detailReturnKey=key;
            this.positions.delete("detail:"+this.detailId);jump("focus-objective-detail");
          }),{cls:"fjg-focus-action-parent",key});
        }
      }
      scroller.scrollTop=this.positions.get(scrollerKey)||0;
    }
    if(focusedTask){
      const r=focusedTask.record,id=r.task_id;
      const detail=body.createEl("section",{cls:"fjg-focus-reading",attr:{"aria-label":"Selected objective"}});
      const bar=detail.createDiv({cls:"fjg-focus-reading-header"});
      button(bar,"Back",closeDetail,{icon:"chevron-left",label:searchSession?"Back to search results":"Back to lists"});
      button(bar,selection?.wide?"Restore layout":"Full Width",()=>{
        if (searchSession?.result) searchSession.result.wide = !searchSession.result.wide;
        else this.readingWide = !this.readingWide;
        jump("focus-reading-width");
      },{cls:"fjg-focus-reading-width",icon:selection?.wide?"minimize-2":"maximize-2",key:"focus-reading-width"});
      const key=(searchSession?"search-detail:":"detail:")+id;
      const scroll=detail.createDiv({cls:"fjg-focus-scroll",attr:{"data-focus-scroll":key}});
      scroll.createEl("h2",{text:r.title,attr:{tabindex:"-1","data-focus-key":"focus-objective-detail"}});
      const meta=scroll.createEl("p",{text:statusLabel(r.status),cls:"fjg-focus-reading-meta"});
      if(r.scheduled_for){
        meta.append(" · ");
        meta.createSpan({text:`Planned ${r.scheduled_for}`,cls:"fjg-focus-planning-date"});
      }
      if(r.due)meta.append(` · Due ${r.due}`);
      renderDetails(scroll.createDiv({cls:"fjg-focus-detail"}),focusedTask,0,true);
      scroll.scrollTop=this.positions.get(key)||0;
    }
    shell.addEventListener("keydown",event=>{
      if(event.key==="Escape" && bulkField && !this.busy && !this.draft){event.preventDefault();closeBulk();return;}
      if(event.key==="Escape" && this.scheduleId){this.scheduleId="";this.redraw();}
      else if(event.key==="Escape" && searchSession){
        event.preventDefault(); if (focusedTask) closeDetail(); else closeSearch(); return;
      }
      else if(event.key==="Escape" && focusedTask && !isTextInput(shell.ownerDocument.activeElement) && shell.ownerDocument.activeElement?.tagName!=="SELECT"){closeDetail();}
      if(shell.ownerDocument.activeElement?.tagName==="SELECT")return;
      if((event.key==="/" || (event.key==="k"&&(event.metaKey||event.ctrlKey)))&&!isTextInput(shell.ownerDocument.activeElement)){
        event.preventDefault();event.stopPropagation();this.objectiveSearch=undefined;this.picker=0;this.search="";jump("focus-jump");
      }
    });
    this.restore(shell);
  }

  private restore(shell: HTMLElement): void {
    if(!this.restoreKey)return;
    const key=this.restoreKey;this.restoreKey="";
    const target=Array.from(shell.querySelectorAll<HTMLElement>("[data-focus-key]")).find(el=>el.dataset.focusKey===key&&el.getClientRects().length);
    target?.focus({preventScroll:true});
  }

  private async run(action:()=>Promise<unknown>, control?:HTMLButtonElement|HTMLInputElement|HTMLSelectElement):Promise<void>{
    if(this.busy)return;
    this.busy=true;if(control)control.disabled=true;this.promiseError="";
    try{await action();}
    catch(error){this.promiseError=error instanceof Error?error.message:String(error);this.redraw();}
    finally{this.busy=false;if(control)control.disabled=false;if(this.draft && this.promiseError)this.redraw();}
  }
}
