// Run only in isolated obsidian-books-test. This exercises actual native dialog
// controls and persists changes only in synthetic objectives; no real vault data.
(async()=>{
  const vault=app.vault,w=app.workspace;
  if(vault.getName()!=='obsidian-books-test')throw Error('Synthetic test vault required.');
  const om=app.plugins.getPlugin('fjg-task-manager'),service=om?.workspaceService;
  const check=(v,m)=>{if(!v)throw Error(m)},sleep=(ms=80)=>new Promise(r=>setTimeout(r,ms));
  const until=async(fn,label)=>{for(let i=0;i<150;i++){const r=fn();if(r)return r;await sleep()}throw Error(label)};
  check(om?.manifest.version==='0.30.81'&&service&&typeof om.openHomepageObjectiveV1==='function'&&typeof om.openHomepageActionV1==='function','Install test build first');
  const stamp=Date.now().toString(),base='03 Areas',folder=base+'/Homepage Full Editor QA '+stamp;
  const title='Objective controls '+stamp,actionTitle='Action controls '+stamp;
  const docs=()=>[...new Set([document,typeof activeDocument!=='undefined'?activeDocument:document])];
  const modal=(selector='.modal')=>docs().flatMap(d=>[...d.querySelectorAll(selector)]).filter(m=>m.textContent.includes(stamp)).at(-1);
  const close=m=>m?.querySelector('.modal-close-button,.modal-header-button:has(.lucide-x)')?.click();
  const button=(host,label)=>[...host.querySelectorAll('button')].find(b=>b.textContent.trim()===label);
  const rootLeaves=()=>{const out=[];w.iterateRootLeaves(l=>out.push(l));return out};
  const baseline=rootLeaves(),activeFile=w.getActiveFile()?.path;
  const noTabs=()=>{const now=rootLeaves();check(now.length===baseline.length&&now.every(l=>baseline.includes(l)),'Opened another workspace tab');check(w.getActiveFile()?.path===activeFile,'Opened a Markdown file')};
  const madeBase=!vault.getAbstractFileByPath(base);
  let goalId,goalPath,goalModal,actionModal,goalClosed=0,actionClosed=0;
  try{
    if(madeBase)await vault.createFolder(base);
    await vault.createFolder(folder);await service.refresh();
    const goal=await service.createTask({title,status:'do-soon',due:'2027-01-09',scheduledFor:'2027-01-05',destination:folder,details:'Synthetic objective context'});
    goalId=goal.record.task_id;goalPath=goal.taskFile.path;
    const action=await service.addSubtask(goalId,actionTitle,{status:'waiting',due:'2027-01-08',notes:'Synthetic action notes'});
    let staleRejected=false;try{om.openHomepageObjectiveV1(goalId,goalPath+'-wrong');}catch(e){staleRejected=true}
    check(staleRejected,'Stale path accepted');
    om.openHomepageObjectiveV1(goalId,goalPath,()=>goalClosed++);
    goalModal=await until(()=>modal('.modal.fjg-objective-workspace-shell'),'Native objective modal missing');
    const select=await until(()=>goalModal.querySelector('select[aria-label^="Status for "]'),'Editable native status missing');
    check(!select.disabled&&select.value==='do-soon','Status unavailable or wrong');
    check(button(goalModal,'When 2027-01-05')&&button(goalModal,'Due 2027-01-09')&&button(goalModal,'People: None')&&button(goalModal,'Update')&&button(goalModal,'Add action'),'Native fields missing');
    check(goalModal.querySelector('details.fjg-task-more')?.textContent.includes('Rename')&&goalModal.textContent.includes('Move folder')&&goalModal.textContent.includes('Add file'),'Native More menu missing');
    select.value='waiting';select.dispatchEvent(new Event('change',{bubbles:true}));
    await until(()=>service.getById(goalId).record.status==='waiting','Objective status not persisted');
    await until(()=>goalModal.querySelector('select[aria-label^="Status for "]')?.value==='waiting','Status not refreshed');
    button(goalModal,'Due 2027-01-09').click();
    const due=await until(()=>modal('.modal.fjg-task-due-date-modal'),'Native due modal missing');
    due.querySelector('input[type=date]').value='2027-02-01';button(due,'Save').click();
    await until(()=>service.getById(goalId).record.due==='2027-02-01'&&button(goalModal,'Due 2027-02-01'),'Due date did not persist and refresh');
    button(goalModal,'When 2027-01-05').click();
    const when=await until(()=>{const m=modal('.modal.fjg-task-due-date-modal');return m?.querySelector('.modal-title')?.textContent.startsWith('When date:')&&m},'Native When modal missing');
    when.querySelector('input[type=date]').value='2027-01-22';button(when,'Save').click();
    await until(()=>service.getById(goalId).record.scheduled_for==='2027-01-22'&&button(goalModal,'When 2027-01-22'),'When did not persist and refresh');
    check(service.getById(goalId).record.due==='2027-02-01','When edit changed deadline');
    noTabs();close(goalModal);await until(()=>!goalModal.isConnected,'Objective modal did not close');check(goalClosed===1,'Objective close callback missing');
    staleRejected=false;try{om.openHomepageActionV1(goalId,goalPath+'-wrong',action.id);}catch(e){staleRejected=true}
    check(staleRejected,'Stale action parent path accepted');
    om.openHomepageActionV1(goalId,goalPath,action.id,()=>actionClosed++);
    actionModal=await until(()=>modal('.modal.fjg-action-workspace'),'Native action modal missing');
    const actionForm=actionModal.querySelector('form.fjg-action-workspace-fields');
    check(actionForm.querySelector('textarea').value==='Synthetic action notes','Wrong action identity');
    const actionSelect=actionForm.querySelector('select');
    check(actionSelect.value==='waiting'&&!actionSelect.disabled&&button(actionModal,'Save action'),'Action editable fields missing');
    actionSelect.value='ongoing';actionForm.querySelector('textarea').value='Synthetic revised action notes';
    button(actionModal,'Save action').click();
    await until(()=>service.getById(goalId).record.subtasks.find(a=>a.id===action.id)?.status==='ongoing','Action status not persisted');
    await until(()=>actionModal.querySelector('form textarea')?.value==='Synthetic revised action notes','Action notes not persisted');
    check(service.getById(goalId).record.subtasks.find(a=>a.id===action.id).notes==='Synthetic revised action notes','Action notes did not save');
    noTabs();close(actionModal);await until(()=>!actionModal.isConnected,'Action modal did not close');check(actionClosed===1,'Action close callback missing');
    await service.refresh();
    const saved=service.getById(goalId).record;
    check(saved.status==='waiting'&&saved.due==='2027-02-01'&&saved.scheduled_for==='2027-01-22'&&saved.subtasks.find(a=>a.id===action.id).status==='ongoing','Canonical reload lost edits');
    return JSON.stringify({pass:true,syntheticVault:vault.getName(),version:om.manifest.version,nativeObjectiveStatus:true,whenAndDue:true,peopleUpdateAndMore:true,exactNativeActionStatusAndNotes:true,canonicalReload:true,closeCallbacks:true,staleGuard:true,noMarkdown:true,noNewTabs:true});
  }finally{
    for(const d of docs())for(const m of [...d.querySelectorAll('.modal')].reverse())if(m.textContent.includes(stamp))close(m);
    await sleep(900);
    const fixture=vault.getFolderByPath(folder);if(fixture)await vault.trash(fixture,true);
    if(madeBase){const b=vault.getFolderByPath(base);if(b&&!b.children.length)await vault.trash(b,true)}
    await service.refresh();
  }
})().catch(e=>{throw Error(e.stack||e.message)})
