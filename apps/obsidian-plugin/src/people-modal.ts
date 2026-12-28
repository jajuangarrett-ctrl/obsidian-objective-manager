import { App, Modal, Notice, Setting } from "obsidian";
import type FjgTaskManagerPlugin from "../main";
import { normalizePeople, personKey, agendaChoice } from "./people-model";
export class PeopleModal extends Modal {
  private selected: string[];
  private agenda: boolean;
  private agendaTouched = false;
  constructor(app: App, private plugin: FjgTaskManagerPlugin, private taskId: string, private done?:()=>void) {
    super(app); const record=plugin.workspaceService.getById(taskId).record; this.selected=[...(record.people||[])]; this.agenda=agendaChoice(record, this.selected.length ? this.selected : ["first assignment"]);
  }
  onOpen():void { this.render(); }
  private render():void {
    this.contentEl.empty(); this.setTitle(`People: ${this.plugin.workspaceService.getById(this.taskId).record.title}`);
    this.contentEl.createEl("p",{text:"Select the employees associated with this objective. Use the same name as their agenda. First-time People assignments appear on agendas by default. Existing saved choices are preserved. Turn Show on agendas off to exclude an objective from agendas."});
    renderPeopleChoices(this.contentEl, this.plugin.workspaceService.peopleNames(), this.selected,
      next=>{this.selected=next;}, ()=>this.render());
    new Setting(this.contentEl).setName("Show on agendas").setDesc("Only open objectives appear. Completed, archived, and deselected objectives disappear after the agenda folder is refreshed. Browser meeting checkmarks do not complete the objective.").addToggle(toggle=>toggle.setValue(this.agenda).onChange(value=>{this.agenda=value;this.agendaTouched=true;}));
    new Setting(this.contentEl).addButton(button=>button.setButtonText("Cancel").onClick(()=>this.close())).addButton(button=>button.setButtonText("Save People").setCta().onClick(async()=>{
      button.setDisabled(true);try {await this.plugin.workspaceService.changePeople(this.taskId,this.selected,this.agendaTouched ? this.agenda : undefined);this.plugin.refreshDashboard();this.done?.();this.close();new Notice("People saved. Refresh the Agenda Items folder in Agenda Center to load the latest objectives.");}catch(error){new Notice(String(error));button.setDisabled(false);}
    }));
  }
  onClose():void {this.contentEl.empty();}
}


function renderPeopleChoices(root: HTMLElement, roster: string[], initial: string[], changed: (names:string[])=>void, rerender:()=>void): void {
  let selected = [...initial];
  for(const name of normalizePeople([...roster,...selected])) {
    new Setting(root).setName(name).addToggle(toggle=>toggle.setValue(selected.some(value=>personKey(value)===personKey(name))).onChange(value=>{
      selected=selected.filter(item=>personKey(item)!==personKey(name));if(value)selected.push(name);changed(selected);
    }));
  }
  let name="";
  new Setting(root).setName("Add a person").addText(text=>text.setPlaceholder("Exact staff display name").onChange(value=>name=value))
    .addButton(button=>button.setButtonText("Add").onClick(()=>{if(name.trim()){selected=normalizePeople([...selected,name]);changed(selected);rerender();}}));
}

export class ActionPeopleModal extends Modal {
  private selected: string[];
  private readonly original: string[];
  private readonly title: string;
  constructor(app: App, private plugin: FjgTaskManagerPlugin,
    private target: {id:string; observedPath:string; actionId:string}, private done?:()=>void) {
    super(app);
    const task=plugin.workspaceService.getById(target.id);
    const actions=task.record.subtasks.filter(action=>action.id===target.actionId);
    if (task.taskFile.path!==target.observedPath || task.archived || task.record.converted_to ||
        ["completed","archived"].includes(task.record.status) || actions.length!==1 || actions[0].status==="archived")
      throw new Error("This action moved or is read-only. Reopen it first.");
    this.title=actions[0].title;
    this.original=normalizePeople(actions[0].people || []);
    this.selected=[...this.original];
  }
  onOpen():void { this.render(); }
  private render():void {
    this.contentEl.empty();this.setTitle(`People: ${this.title}`);
    this.contentEl.createEl("p",{text:"Choose the people responsible for this action from the same People list. Open assigned actions appear on their agendas. The parent objective's People and Delegated to fields are not changed."});
    renderPeopleChoices(this.contentEl,this.plugin.workspaceService.peopleNames(),this.selected,
      next=>{this.selected=next;},()=>this.render());
    new Setting(this.contentEl).addButton(button=>button.setButtonText("Cancel").onClick(()=>this.close()))
      .addButton(button=>button.setButtonText("Save People").setCta().onClick(async()=>{
        button.setDisabled(true);
        try {
          await this.plugin.workspaceService.changeActionPeople(this.target,this.original,this.selected);
          this.plugin.refreshDashboard();this.done?.();this.close();
          new Notice("Action People saved. Refresh Agenda Center to see the latest assignments.");
        } catch(error){new Notice(String(error));button.setDisabled(false);}
      }));
  }
  onClose():void {this.contentEl.empty();}
}
