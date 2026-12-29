import { ItemView, Notice, type WorkspaceLeaf } from "obsidian";
import { statusLabel } from "@fjg/task-core";
import type FjgTaskManagerPlugin from "../main";
import { whenKey } from "./bulk-when";
import { groupPlanner, localDay, moveDay, plannerCards, weekDays, weekStart, type PlannerCard } from "./weekly-planner-model";
export const WEEKLY_PLANNER_VIEW="fjg-objective-weekly-planner";
export class WeeklyPlannerView extends ItemView {
  private week=weekStart(new Date());
  private query="";
  private drag:PlannerCard|null=null;
  private saving=false;
  constructor(leaf:WorkspaceLeaf,private plugin:FjgTaskManagerPlugin){super(leaf);}
  getViewType(){return WEEKLY_PLANNER_VIEW;}
  getDisplayText(){return "Weekly Planner";}
  getIcon(){return "calendar-days";}
  async onOpen(){this.render();}
  render(){
    const root=this.contentEl, scroll=root.scrollTop;
    root.empty();root.addClass("fjg-weekly-planner");
    root.createEl("h2",{text:"Weekly planner"});
    root.createEl("p",{text:"Plan objectives and actions by When. Due dates stay unchanged. Drag cards to a day or choose a date.",cls:"fjg-planner-description"});
    const header=root.createDiv({cls:"fjg-planner-header"});
    const button=(p:HTMLElement,text:string,fn:()=>void)=>{const b=p.createEl("button",{text,attr:{type:"button"}});b.addEventListener("click",fn);return b;};
    button(header,"← Previous",()=>{this.week=moveDay(this.week,-7);this.render();});
    button(header,"This week",()=>{this.week=weekStart(new Date());this.render();});
    button(header,"Next →",()=>{this.week=moveDay(this.week,7);this.render();});
    const days=weekDays(this.week);
    header.createEl("strong",{text:days[0]+" – "+days[6]});
    const search=header.createEl("input",{attr:{type:"search",placeholder:"Filter cards",value:this.query,"aria-label":"Filter planner cards"}});
    search.addEventListener("input",()=>{this.query=search.value;const start=search.selectionStart;this.render();const next=root.querySelector<HTMLInputElement>("input[type=search]");next?.focus();if(start!==null)try{next?.setSelectionRange(start,start);}catch{}});
    const query=this.query.trim().toLowerCase();
    const cards=plannerCards(this.plugin.workspaceService.list()).filter(c=>!query||[c.target.title,c.parent,c.kind,...c.people].join(" ").toLowerCase().includes(query));
    const groups=groupPlanner(cards,days);
    const board=root.createDiv({cls:"fjg-planner-board"});
    const lane=(parent:HTMLElement,title:string,items:PlannerCard[],day?:string)=>{
      const col=parent.createDiv({cls:"fjg-planner-lane"});
      const total=items.reduce((sum,c)=>sum+(c.minutes||0),0);
      col.createEl("h3",{text:title+" · "+items.length+(total?" · "+total+" min":"")});
      if(day!==undefined){
        col.addEventListener("dragover",e=>{if(this.drag&&!this.saving){e.preventDefault();e.dataTransfer!.dropEffect="move";col.addClass("is-drop-target");}});
        col.addEventListener("dragleave",()=>col.removeClass("is-drop-target"));
        col.addEventListener("drop",e=>{e.preventDefault();col.removeClass("is-drop-target");const card=this.drag;this.drag=null;if(card)void this.schedule(card,day);});
      }
      if(!items.length)col.createEl("p",{text:"No cards",cls:"fjg-planner-description"});
      for(const card of items){
        const el=col.createDiv({cls:"fjg-planner-card",attr:{draggable:"true","data-card":whenKey(card.target)}});
        el.addEventListener("dragstart",e=>{this.drag=card;e.dataTransfer?.setData("text/plain",whenKey(card.target));if(e.dataTransfer)e.dataTransfer.effectAllowed="move";});
        el.addEventListener("dragend",()=>{this.drag=null;});
        el.createEl("strong",{text:card.target.title});
        el.createDiv({text:[card.kind,card.parent,statusLabel(card.status)].filter(Boolean).join(" · "),cls:"fjg-planner-description"});
        if(card.minutes!==undefined)el.createDiv({text:"Estimate: "+card.minutes+" min"});
        if(card.people.length)el.createDiv({text:"People: "+card.people.join(", ")});
        el.createDiv({text:"Due: "+(card.due||"None"),cls:card.due && card.due<localDay(new Date())?"fjg-planner-overdue":""});
        const actions=el.createDiv({cls:"fjg-planner-actions"});
        button(actions,"Open",()=>{try{if(card.target.actionId)this.plugin.openCaptureActionV1(card.target.taskId,card.target.actionId);else this.plugin.openObjectiveWorkspace(card.target.taskId);}catch(e){new Notice(String(e));}});
        const date=actions.createEl("input",{attr:{type:"date",value:card.target.prior,"aria-label":"When for "+card.target.title}});
        date.disabled=this.saving;
        date.addEventListener("change",()=>void this.schedule(card,date.value));
        if(card.target.prior)button(actions,"Clear When",()=>void this.schedule(card,""));
      }
      return col;
    };
    lane(board,"Unplanned",groups.unplanned,"");
    lane(board,"Earlier / carry forward",groups.earlier);
    for(const group of groups.days){
      const day=new Date(group.day+"T12:00:00");
      lane(board,day.toLocaleDateString(undefined,{weekday:"short",month:"short",day:"numeric"}),group.cards,group.day);
    }
    lane(board,"Later",groups.later);
    root.scrollTop=scroll;
  }
  private async schedule(card:PlannerCard,day:string){
    if(this.saving||day===card.target.prior)return;
    this.saving=true;
    try{
      const result=await this.plugin.workspaceService.bulkChangePlanningDays([{...card.target,day}]);
      if(result.skipped.length)throw Error(result.skipped[0].reason);
      new Notice(day?"When set to "+day:"When cleared");
    }catch(e){new Notice(e instanceof Error?e.message:String(e));}
    finally{this.saving=false;this.plugin.refreshDashboard();}
  }
}
