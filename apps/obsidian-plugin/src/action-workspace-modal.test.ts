import { expect, it, vi } from "vitest";

class Element {
  children: Element[] = [];
  handlers = new Map<string, (event: { preventDefault(): void }) => void>();
  value = "";
  disabled = false;
  constructor(public tag = "div", public text = "", public attr: Record<string,string> = {}) {}
  createEl(tag:string, options:{ type?: string; text?: string; attr?: Record<string,string> } = {}) {
    const result = new Element(tag,options.text,{...options.attr,...(options.type ? {type:options.type} : {})}); this.children.push(result); return result;
  }
  createDiv(options={}) { return this.createEl("div",options); }
  createSpan(options={}) { return this.createEl("span",options); }
  addClass() {}
  setAttribute(key:string,value:string) { this.attr[key]=value; }
  hidden = false;
  empty() { this.children = []; }
  addEventListener(key:string, handler:(event:{preventDefault():void})=>void) { this.handlers.set(key,handler); }
  fire(key: string) { this.handlers.get(key)?.({preventDefault(){}}); }
  all(): Element[] { return this.children.flatMap(item=>[item,...item.all()]); }
  find(text:string) { return this.all().find(item=>item.text===text)!; }
}
const shown = vi.hoisted(() => ({ last: undefined as unknown }));
vi.mock("obsidian",()=>({
  Modal: class {
    modalEl=new Element(); contentEl=new Element();
    setTitle=vi.fn(); open(){ shown.last=this; (this as any).onOpen(); }
    close(){ (this as any).onClose(); }
  },
  Notice: class {}, Platform:{isMobile:true}, setIcon:vi.fn(),
}));
vi.mock("./modals",()=>({TaskFileModal:class {}}));
vi.mock("./subtask-modals",()=>({PromoteSubtaskModal:class {},SubtaskVaultFileModal:class {}}));
import { ActionWorkspaceModal, renderActionWorkspaceButton } from "./action-workspace-modal";
import type FjgTaskManagerPlugin from "../main";
import type { IndexedTask } from "./workspace-service";

it("opens the exact Home action and keeps update, chat, review, and deadline scoped to it", async ()=>{
  const make=(id:string)=>({id,title:"Matching title",status:"waiting" as const,completed:false,notes:"",history:"",
    due:"2026-12-08",source_task_id:"",attachment_folder:`Subtasks/${id}`});
  const action=make("second");
  const task={archived:false,taskFile:{path:"Fixture/Parent - Objective.md"},record:{title:"Parent",task_id:"parent",status:"ongoing",subtasks:[make("first"),action]}} as unknown as IndexedTask;
  const scope={id:"parent",observedPath:task.taskFile.path,actionId:"second"};
  const plugin={
    app:{}, workspaceService:{getById:()=>task,subtaskFiles:vi.fn(()=>[]),patchActionDetails:vi.fn(async()=>{}),appendActionUpdate:vi.fn(async()=>{})},
    openObjectiveChat:vi.fn(),openObjectiveFileReview:vi.fn(),releaseObjectiveChatHost:vi.fn(),refreshDashboard:vi.fn(),openActionPeoplePicker:vi.fn(),
  };
  const row=new Element();
  renderActionWorkspaceButton(row as never,task,action,plugin as unknown as FjgTaskManagerPlugin,true);
  expect(row.children).toHaveLength(1);
  expect(row.children[0].attr["aria-label"]).toBe("Open action details for Matching title");
  row.children[0].fire("click");
  const modal=shown.last as ActionWorkspaceModal;
  const body=(modal as unknown as {contentEl:Element}).contentEl;
  body.find("Chat with this action").fire("click");
  expect(plugin.openObjectiveChat).toHaveBeenCalledWith(scope.id,scope.observedPath,expect.anything(),scope.actionId,expect.any(Function));
  body.find("Review Files").fire("click");
  expect(plugin.openObjectiveFileReview).toHaveBeenCalledWith(scope.id,scope.observedPath,"review",scope.actionId);
  body.find("People: None").fire("click");
  expect(plugin.openActionPeoplePicker).toHaveBeenCalledWith(scope.id,scope.observedPath,scope.actionId,expect.any(Function));
  const form=body.all().find(x=>x.tag==="form")!;
  form.all().filter(x=>x.attr.type==="date")[1].value="2026-12-15";
  form.fire("submit");
  await vi.waitFor(()=>expect(plugin.refreshDashboard).toHaveBeenCalledTimes(1));
  expect(plugin.workspaceService.patchActionDetails).toHaveBeenCalledWith(scope,action,expect.objectContaining({due:"2026-12-15"}));
  body.all().find(x=>x.attr["aria-label"]==="New action update")!.value="Spoke with partner.";
  body.find("Add update").fire("click");
  await vi.waitFor(()=>expect(plugin.workspaceService.appendActionUpdate).toHaveBeenCalledWith(scope,"Spoke with partner."));
});
