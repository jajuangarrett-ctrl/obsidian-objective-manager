// End-to-end test only in the isolated Obsidian fixture, with synthetic People and objective records.
(async()=>{
 const vault=app.vault,w=app.workspace;if(vault.getName()!=="obsidian-books-test")throw Error("Fixture only");
 const om=app.plugins.getPlugin("fjg-task-manager"),agenda=app.plugins.getPlugin("agenda-capture"),vcc=app.plugins.getPlugin("vault-control-center"),service=om.workspaceService;
 const stamp=Date.now().toString(),area="03 Areas/Action People QA "+stamp,alpha="QA Alex "+stamp,beta="QA Sam "+stamp,other="QA Parent "+stamp;
 const folder="05 People/Agenda Items",createdFolders=[],results=[];
 const wait=ms=>new Promise(r=>setTimeout(r,ms)),check=(ok,msg)=>{if(!ok)throw Error(msg)},until=async(fn,msg)=>{for(let i=0;i<100;i++){const x=fn();if(x)return x;await wait(80)}throw Error(msg)};
 const rootLeaves=()=>{const a=[];w.iterateRootLeaves(l=>a.push(l));return a;};
 const modal=()=>[...document.querySelectorAll(".modal")].at(-1);
 const button=(host,text)=>[...host.querySelectorAll("button")].find(b=>b.textContent.trim()===text);
 const ensure=async(path)=>{let q="";for(const part of path.split("/")){q=q?q+"/"+part:part;if(!vault.getAbstractFileByPath(q)){await vault.createFolder(q);createdFolders.push(q)}}};
 const rosterPath=folder+"/_roster.json";let originalRoster,rosterFile;
 try{
  await ensure(area);await ensure(folder);rosterFile=vault.getFileByPath(rosterPath);
  originalRoster=rosterFile?await vault.read(rosterFile):null;
  const existing=originalRoster?JSON.parse(originalRoster):{members:[]};
  const roster=JSON.stringify({...existing,members:[...(existing.members||[]),alpha,beta,other]});
  if(rosterFile)await vault.modify(rosterFile,roster);else rosterFile=await vault.create(rosterPath,roster);
  await service.refresh();
  check(service.peopleNames().includes(alpha)&&service.peopleNames().includes(beta),"Fixture roster not indexed");
  check(service.listRelocationDestinations().includes(area),"Fixture destination unavailable");
  const parent=await service.createTask({title:"Objective People QA "+stamp,status:"do-soon",people:[other],agendaSelected:true,destination:area,details:"Preserve parent notes"});
  const id=parent.record.task_id,action=await service.addSubtask(id,"Action People QA "+stamp,{due:"2027-01-08",notes:"Preserve action notes"});
  const sibling=await service.addSubtask(id,"Different action "+stamp);
  const path=parent.taskFile.path;
  await vcc.openDashboard();const vccLeaf=w.getLeavesOfType("fjg-vault-control-center")[0];
  await agenda.activateDashboard();const agendaLeaf=w.getLeavesOfType("fjg-agenda-dashboard")[0],av=agendaLeaf.view;
  const before=rootLeaves().slice();
  om.openObjectiveWorkspace(id,false,true);await until(()=>modal()?.textContent.includes("Action People QA "+stamp),"Action checklist did not render");
  const details=await until(()=>[...modal().querySelectorAll("button")].find(x=>x.getAttribute("aria-label")==="Open action details for "+action.title),"Action details missing");
  details.click();const actionModal=await until(()=>[...document.querySelectorAll(".modal.fjg-action-workspace")].at(-1),"Action details modal missing");
  const note=actionModal.querySelector(".fjg-action-workspace-fields textarea");check(note?.value==="Preserve action notes","Action notes missing");note.value="Unsaved action draft";
  const peopleButton=button(actionModal,"People: None");check(peopleButton,"People selector missing in Action details");peopleButton.click();
  const picker=await until(()=>modal()?.querySelectorAll(".setting-item").length&&modal(),"People modal missing");
  const selectName=name=>{const row=[...picker.querySelectorAll(".setting-item")].find(e=>e.querySelector(".setting-item-name")?.textContent===name);check(row,"Roster selection missing: "+name);const control=row.querySelector(".checkbox-container");check(control,"No person toggle");control.click();};
  selectName(alpha);selectName(beta);button(picker,"Save People").click();
  await until(()=>service.getById(id).record.subtasks.find(a=>a.id===action.id)?.people?.length===2,"People not persisted");
  await until(()=>!picker.isConnected,"People modal did not close");
  const current=service.getById(id).record;
  check(current.people.length===1&&current.people[0]===other,"Parent assignments changed");
  check(!current.subtasks.find(a=>a.id===sibling.id).people?.length,"Sibling action was assigned");
  check(note.value==="Unsaved action draft","People selection lost unsaved action edit");
  check(peopleButton.textContent.includes(alpha)&&peopleButton.textContent.includes(beta),"Action People button not refreshed");
  button(actionModal,"Save action").click();
  await until(()=>service.getById(id).record.subtasks.find(a=>a.id===action.id)?.notes==="Unsaved action draft","Draft could not save after assignment");
  check(service.getById(id).record.subtasks.find(a=>a.id===action.id).people.length===2,"Action edit dropped People");
  results.push("Same roster multiple selections, exact action, parent and sibling unchanged, draft preserved");
  // Close only the two fixture modals and inspect the actual Agenda Center view.
  actionModal.querySelector(".modal-close-button")?.click();const objectiveModal=[...document.querySelectorAll(".modal.fjg-objective-workspace-shell")].find(m=>m.textContent.includes("Objective People QA "+stamp));objectiveModal?.querySelector(".modal-close-button")?.click();
  await av.refresh(true);await until(()=>av.agendas.some(a=>a.name===alpha&&a.tasks.some(t=>t.actionId===action.id)),"Action did not appear on assigned agenda");
  check(av.agendas.find(a=>a.name===beta)?.tasks.some(t=>t.actionId===action.id),"Second person missing action");
  check(!av.agendas.find(a=>a.name===other)?.tasks.some(t=>t.actionId===action.id),"Parent person incorrectly inherited action");
  const selectAgenda=async(name)=>{await w.revealLeaf(agendaLeaf);const rail=await until(()=>[...av.containerEl.querySelectorAll(".agenda-rail-row")].find(b=>b.querySelector(".agenda-rail-name")?.textContent===name),"Agenda person absent");rail.click();};
  await selectAgenda(alpha);const openAction=await until(()=>[...av.containerEl.querySelectorAll(".ag-objective-open")].find(b=>b.getAttribute("aria-label")==="Open parent objective for action: "+action.title),"Action link not rendered");
  check(openAction.parentElement.querySelector(".ag-action-label")?.textContent.includes(parent.record.title),"Parent context missing from action row");
  check(!openAction.parentElement.querySelector(".ag-complete"),"Action incorrectly received Markdown completion button");
  openAction.click();await until(()=>vccLeaf.view.activePreviewFile?.path===path,"Action did not open correct parent in VCC");
  check(rootLeaves().length===before.length&&rootLeaves().every(l=>before.includes(l)),"New tab opened by action");
  await vccLeaf.view.closePreview({restoreFocus:false});
  await selectAgenda(other);const openObjective=await until(()=>[...av.containerEl.querySelectorAll(".ag-objective-open")].find(b=>b.getAttribute("aria-label")==="Open objective: "+parent.record.title),"Objective link missing");
  openObjective.click();await until(()=>vccLeaf.view.activePreviewFile?.path===path,"Objective did not open in VCC");
  check(rootLeaves().length===before.length&&rootLeaves().every(l=>before.includes(l)),"New tab opened by objective");results.push("Action and objective agenda rows route to existing VCC, no new tabs");
  await service.updateSubtask(id,action.id,{status:"completed"});await av.refresh(true);
  await until(()=>!av.agendas.some(a=>a.tasks.some(t=>t.actionId===action.id)),"Completed action lingered on agenda");
  check(av.agendas.some(a=>a.name===other&&a.tasks.some(t=>t.objectiveId===id&&t.source==="objective")),"Parent objective unexpectedly removed");
  await service.updateSubtask(id,action.id,{status:"do-soon"});await av.refresh(true);
  await until(()=>av.agendas.some(a=>a.name===alpha&&a.tasks.some(t=>t.actionId===action.id)),"Reopened action did not return");
  await service.changeActionPeople({id,observedPath:path,actionId:action.id},[alpha,beta],[]);await av.refresh(true);
  await until(()=>!av.agendas.some(a=>a.tasks.some(t=>t.actionId===action.id)),"Unassigned action remained");
  results.push("Completion, reopening, unassignment and parent agenda independence");
  return JSON.stringify({pass:true,results});
 }finally{
  for(const m of [...document.querySelectorAll(".modal")].reverse())if(m.textContent.includes(stamp))m.querySelector(".modal-close-button")?.click();
  for(const l of w.getLeavesOfType("fjg-vault-control-center"))if(l.view.activePreviewFile?.path.startsWith(area+"/"))await l.view.closePreview({restoreFocus:false});
  const fixture=vault.getFolderByPath(area);if(fixture)await vault.trash(fixture,true);
  if(rosterFile&&vault.getAbstractFileByPath(rosterPath)===rosterFile){if(originalRoster===null)await vault.trash(rosterFile,true);else await vault.modify(rosterFile,originalRoster);}
  await service.refresh();
  const snapshot=vault.getFileByPath(folder+"/_objectives.json");
  if(createdFolders.includes(folder)&&snapshot)await vault.trash(snapshot,true);
  for(const path of createdFolders.reverse()){let f=vault.getFolderByPath(path);if(f&&!f.children.length)await vault.trash(f,true);}
  agenda.refreshDashboard();
 }
})().catch(e=>"FAIL "+e.stack)
