import { build } from "esbuild";
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { mkdir, readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const here = dirname(fileURLToPath(import.meta.url));
const repository = resolve(here, "../../..");
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const out = process.env.SCREENSHOT_DIR;
if (out) await mkdir(out, { recursive: true });
const [host, plugin, bundle] = await Promise.all([
  readFile(resolve(here, "../objectives-app/host.css")),
  readFile(resolve(repository, "apps/obsidian-plugin/styles.css")),
  build({
    entryPoints: [resolve(here, "fixture.js")], platform: "browser", bundle: true, write: false,
    plugins: [{ name: "mock-obsidian", setup: b => b.onResolve({ filter: /^obsidian$/ }, () => ({ path: resolve(here, "../objectives-app/obsidian.js") })) }],
  }),
]);
const html = `<!doctype html><html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Focus Home fixture QA</title><link rel="stylesheet" href="/host.css"><link rel="stylesheet" href="/plugin.css"></head>
<body class="is-mobile is-phone theme-light"><main style="height:100%;width:100%"><div class="workspace-split mod-root" style="width:100%;height:100%"><div class="workspace-leaf"><div class="view-header">Synthetic Obsidian workspace</div></div></div></main><script src="/fixture.js"></script></body></html>`;
const assets = new Map([
  ["/", ["text/html; charset=UTF-8", html]], ["/host.css", ["text/css", host]], ["/plugin.css", ["text/css", plugin]],
  ["/fixture.js", ["text/javascript", bundle.outputFiles[0].contents]],
]);
const server = createServer((req, res) => {
  const file = assets.get(req.url.split("?")[0]);
  res.setHeader("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src data:");
  if (!file) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { "content-type": file[0] }); res.end(file[1]);
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const url = `http://127.0.0.1:${server.address().port}/`;
let browser;
try {
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  const page = await browser.newPage({ viewport: { width: 386, height: 678 }, isMobile: true, hasTouch: true });
  page.setDefaultTimeout(4000);

  const errors = [];
  const external = [];
  await page.route("**/*", async route => {
    if (route.request().url().startsWith(url)) await route.continue();
    else { external.push(route.request().url()); await route.abort(); }
  });
  page.on("pageerror", error => errors.push(String(error)));
  await page.goto(url);
  await page.waitForFunction(() => document.body.dataset.fixtureReady === "true" || document.body.dataset.fixtureError, null, { timeout: 4000 });
  assert.equal(await page.locator("body").getAttribute("data-fixture-error"), null);
  if (process.env.INSPECT === "1") {
    console.log(await page.locator(".view-content").ariaSnapshot());
    console.log(await page.locator(".view-content").evaluate(e => e.innerHTML.slice(0, 12000)));
  } else if (process.env.ONLY_BULK_STATUS === "1") {
    await checkBulkStatus(page,320,650);
    await checkBulkStatus(page,386,678);
    await checkBulkStatus(page,871,520);
  } else if (process.env.ONLY_BULK_DUE === "1") {
    await checkBulkDue(page,320,650);
    await checkBulkDue(page,386,678);
    await checkBulkDue(page,871,520);
  } else if (process.env.ONLY_URGENT === "1") {
    await checkUrgent(page,386,678,out);
    await checkUrgent(page,871,520,out);
    await checkUrgent(page,1200,700,out);
  } else if (process.env.ONLY_FOLLOW_UP === "1") {
    await checkFollowUp(page, 386, 678);
    await checkFollowUp(page, 871, 520);
    await checkFollowUp(page, 1200, 700);
  } else if (process.env.ONLY_ACTION_ROWS === "1") {
    await checkActionRows(page);
  } else if (process.env.ONLY_CHECKLIST_ORDER === "1") {
    await checkChecklistOrder(page);
  } else {
    if (process.env.ONLY_OBJECTIVE_CHAT !== "1") { await checkActionRows(page); await page.reload(); await runScenarios(page, out); await checkChecklistOrder(page); }
    await checkObjectiveChat(page, "desktop", 1200);
    await checkObjectiveChat(page, "mobile", 871);
    await checkObjectiveChat(page, "mobile", 386);
    await checkLegacyObjectiveChat(page);
    if (process.env.ONLY_OBJECTIVE_CHAT !== "1") await checkFollowUp(page, 386, 678);
  }
  assert.deepEqual(errors, [], "Browser runtime errors");
  assert.deepEqual(external, [], "Unexpected outside requests");
} finally {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
}

async function runScenarios(page, out) {
  const pane1=page.getByRole("region",{name:"Primary focus list"});
  const pane2=page.getByRole("region",{name:"Secondary focus list"});
  const home=page.getByRole("tab",{name:"Home",exact:true}), all=page.getByRole("tab",{name:"All",exact:true});
  const screen=async n=>{if(out)await page.screenshot({path:resolve(out,n+".png")});};
  const width=async loc=>(await loc.boundingBox()).width;
  const layout=page.getByRole("combobox",{name:"Home layout"});
  const row=()=>pane1.getByRole("button",{name:/^Confirm advisor coverage/});
  const sectionBar=page.getByRole("tablist",{name:"Objective Manager sections",includeHidden:true});
  const reveal=page.getByRole("button",{name:"Show section toolbar"});
  const hide=page.getByRole("button",{name:"Hide section toolbar"});
  assert.equal(await sectionBar.isVisible(),false,"Home starts without the section toolbar");
  assert.equal(await reveal.getAttribute("aria-expanded"),"false");
  assert.equal(await reveal.getAttribute("aria-controls"),await sectionBar.getAttribute("id"));
  const toggleBox=await reveal.boundingBox();
  assert.ok(toggleBox.width>=44 && toggleBox.height>=44);
  const hiddenY=(await pane1.boundingBox()).y;
  await reveal.tap();
  assert.equal(await home.getAttribute("aria-selected"),"true");
  assert.equal(await hide.getAttribute("aria-expanded"),"true");
  assert.ok((await pane1.boundingBox()).y-hiddenY>=44,"Hiding tabs gives their space back to the list");
  await hide.tap();
  assert.equal((await pane1.boundingBox()).y,hiddenY);
  await pane1.getByRole("heading",{name:"Today",exact:true,level:2}).waitFor();
  assert.equal(await pane2.isVisible(),false);
  assert.equal(await layout.isVisible(),false);
  assert.ok(await width(pane1)>370);
  assert.ok((await pane1.getByRole("button",{name:"Complete Confirm advisor coverage"}).boundingBox()).height>=44);
  const openSearch=page.getByRole("button",{name:"Search objectives",exact:true});
  const search=page.getByRole("region",{name:"Objective search",exact:true});
  const field=search.getByRole("searchbox",{name:"Search objectives"});
  const searchDetail=page.getByRole("region",{name:"Selected objective"});
  assert.equal(await openSearch.getAttribute("aria-expanded"),"false");
  assert.ok((await openSearch.boundingBox()).height>=44);
  await openSearch.tap();
  assert.equal(await field.evaluate(el=>el===document.activeElement),true);
  assert.equal(await field.getAttribute("autocapitalize"),"none");
  await field.fill("nonexistent xyz");
  await search.getByRole("status").getByText("No matching objectives.").waitFor();
  await field.fill("a historical completed");
  await field.press("Enter");
  await searchDetail.getByRole("heading",{name:"A historical completed objective",exact:true}).waitFor();
  assert.equal(await search.isVisible(),false,"On folded Home, the full result opens in the foreground");
  await searchDetail.getByRole("button",{name:"Back to search results"}).tap();
  assert.equal(await field.inputValue(),"a historical completed");
  await page.setViewportSize({width:871,height:669});
  await field.fill("check draft schedule");
  await search.getByRole("button",{name:/Confirm advisor coverage/}).tap();
  await searchDetail.getByRole("button",{name:"View Review",exact:true}).waitFor();
  assert.equal(await search.isVisible(),true,"On wide Home, search and objective tools remain side by side");
  assert.ok((await search.boundingBox()).x<(await searchDetail.boundingBox()).x);
  await screen("10-home-objective-search");
  await page.setViewportSize({width:386,height:678});
  await searchDetail.getByRole("button",{name:"Back to search results"}).tap();
  assert.equal(await field.inputValue(),"check draft schedule");
  await field.press("Escape");
  assert.equal(await openSearch.evaluate(el=>el===document.activeElement),true);
  await pane1.getByRole("heading",{name:"Today",exact:true,level:2}).waitFor();
  const status=pane1.getByRole("combobox",{name:"Status for Confirm advisor coverage"});
  assert.equal(await status.count(),0,"Collapsed rows do not reserve space for a picker");
  assert.ok((await row().locator("..").boundingBox()).height < 72,"Collapsed single-line row is compact");
  await row().click();
  assert.deepEqual(await status.locator("option").allTextContents(),["Inbox","Do First","Do Soon","Ongoing","Delegate","Waiting","On Hold","Completed"]);
  assert.equal(await status.inputValue(),"do-first");
  assert.ok((await status.boundingBox()).height>=44);
  await status.selectOption("waiting");
  assert.equal(await status.inputValue(),"waiting");
  assert.equal(await row().getAttribute("aria-expanded"),"true");
  assert.equal(await status.evaluate(el=>!!el.closest(".fjg-focus-tools")),true);
  await page.getByRole("button",{name:"Undo",exact:true}).click();
  assert.equal(await status.inputValue(),"do-first");
  await screen("01-folded-today");

  const quickPlus=page.getByRole("button",{name:"Quick Entry",exact:true});
  const plusBox=await quickPlus.boundingBox();
  assert.equal(await quickPlus.evaluate(el=>!!el.closest(".fjg-focus-toolbar")),true);
  assert.equal(await page.locator(".fjg-focus-addbar").count(),0);
  assert.equal(await quickPlus.count(),1);
  assert.ok(plusBox.width>=44 && plusBox.height>=44);
  assert.equal(await quickPlus.evaluate(el=>getComputedStyle(el).backgroundColor),"rgba(0, 0, 0, 0)");
  assert.ok((await pane1.getByRole("heading",{name:"Checklist"}).boundingBox()).y < (await pane1.getByText("Synthetic objective summary.",{exact:true}).boundingBox()).y);
  const edit=pane1.getByRole("button",{name:"Open action details for Check draft schedule",exact:true});
  const editBox=await edit.boundingBox();
  assert.ok(editBox.width>=44 && editBox.height>=44,"Editing has its own mobile touch target");
  const {day:fixtureDay,tomorrow:fixtureTomorrow,later:fixtureLater}=await page.evaluate(()=>window.focusFixture);
  await edit.tap();
  const actionDialog=page.getByRole("dialog",{name:"Check draft schedule"});
  const actionDate=actionDialog.getByLabel("Deadline");
  assert.equal(await actionDate.inputValue(),fixtureTomorrow);
  await actionDate.evaluate((el,next)=>{el.value=next;},fixtureLater);
  await actionDialog.getByRole("button",{name:"Save action",exact:true}).tap();
  await actionDialog.getByRole("button",{name:"Close action details",exact:true}).tap();
  assert.deepEqual(await page.evaluate(()=>window.fixtureEvents.filter(e=>e.action==="save-action")),
    [{action:"save-action",patch:{due:fixtureLater},parentDue:fixtureDay}],"One save replaces the action date without touching the parent deadline or status");
  assert.ok(await pane1.locator(".fjg-focus-action-due").isVisible(),"Home shows the saved action date");
  await edit.tap();
  assert.equal(await actionDate.inputValue(),fixtureLater,"The replacement persists when reopening the action editor");
  await actionDialog.getByRole("button",{name:"Close action details",exact:true}).tap();
  await page.evaluate(()=>window.focusFixture.openDeadline());
  const deadline=page.getByRole("dialog",{name:"Due date: Confirm advisor coverage"});
  const deadlineInput=deadline.getByLabel("Due date for Confirm advisor coverage");
  assert.equal(await deadlineInput.inputValue(),fixtureDay);
  await deadlineInput.evaluate((el,next)=>{el.value=next;},fixtureTomorrow);
  await deadline.getByRole("button",{name:"Save",exact:true}).tap();
  await deadline.waitFor({state:"hidden"});
  assert.deepEqual(await page.evaluate(()=>window.fixtureEvents.filter(e=>e.action==="save-deadline")),
    [{action:"save-deadline",old:fixtureDay,due:fixtureTomorrow}],"One save replaces the objective deadline as well");
  await page.evaluate(()=>window.focusFixture.openDeadline());
  await deadlineInput.evaluate((el,next)=>{el.value=next;},fixtureDay);
  await deadline.getByRole("button",{name:"Save",exact:true}).tap();
  await deadline.waitFor({state:"hidden"});
  const checklist= pane1.getByRole("button",{name:"Complete Check draft schedule",exact:true});
  await page.evaluate(()=>window.focusFixture.holdSave());
  await checklist.tap();
  assert.equal(await checklist.getAttribute("aria-pressed"),"true","Checklist reacts before saving finishes");
  assert.equal(await checklist.locator(".fjg-focus-icon").getAttribute("data-icon"),"circle-check");
  assert.equal(await checklist.isDisabled(),true);
  await page.evaluate(()=>window.focusFixture.rerender());
  assert.equal(await checklist.getAttribute("aria-pressed"),"true","Pending mark survives a redraw");
  await page.evaluate(()=>window.focusFixture.finishSave(true));
  await page.getByRole("alert").getByText("Fixture save failed").waitFor();
  assert.equal(await checklist.getAttribute("aria-pressed"),"false");
  assert.equal(await checklist.isEnabled(),true);
  await checklist.tap();
  await page.waitForFunction(()=>document.querySelector(".fjg-focus-action-toggle[aria-pressed=true]:not([aria-busy])"));
  const complete=pane1.getByRole("button",{name:"Complete Confirm advisor coverage"});
  await page.evaluate(()=>window.focusFixture.holdSave());
  await complete.tap();
  assert.equal(await complete.getAttribute("aria-pressed"),"true");
  assert.equal(await complete.locator(".fjg-focus-icon").getAttribute("data-icon"),"circle-check");
  await page.evaluate(()=>window.focusFixture.finishSave(false));
  await complete.waitFor({state:"hidden"});
  await page.getByRole("button",{name:"Undo",exact:true}).click();
  await complete.waitFor();
  assert.equal(await complete.getAttribute("aria-pressed"),"false");
  await row().getAttribute("aria-expanded").then(async open=>{if(open!=="true")await row().click();});
  await pane1.getByRole("button",{name:"When",exact:true}).click();
  const dates=await page.evaluate(()=>({tomorrow:window.focusFixture.tomorrow,day:window.focusFixture.day}));
  await page.getByLabel(/Planning day/).fill(dates.tomorrow);
  await pane1.getByRole("button",{name:"Save",exact:true}).click();
  await page.getByRole("button",{name:"Undo",exact:true}).waitFor();
  let event=await page.evaluate(()=>window.fixtureEvents.find(e=>e.action==="plan"));
  assert.equal(event.due,dates.day);assert.equal(event.day,dates.tomorrow);
  await page.getByRole("button",{name:"Undo",exact:true}).click();
  await page.getByRole("button",{name:"Undo",exact:true}).waitFor({state:"hidden"});

  await page.setViewportSize({width:871,height:669});
  await pane2.waitFor();assert.ok(await width(pane2)>415&&await width(pane2)<450);
  assert.ok((await pane1.boundingBox()).x < (await pane2.boundingBox()).x);
  await screen("02-unfolded-book-split");
  const reading=page.getByRole("region",{name:"Selected objective"});
  const rightScroller=pane2.locator(".fjg-focus-scroll");
  const rightTop=await rightScroller.evaluate(el=>{el.scrollTop=220;return el.scrollTop;});
  const readingHeading=reading.getByRole("heading",{name:"Confirm advisor coverage",level:2});
  await row().click();
  await readingHeading.waitFor();
  await reading.getByRole("button",{name:"Chat with this objective",exact:true}).click();
  assert.deepEqual(await page.evaluate(()=>window.fixtureEvents.find(e=>e.action==="objective-chat").args),[
    "obj_4","08 Tasks/Inbox/Files/Confirm advisor coverage/task.md"
  ]);
  await reading.getByText(/Synthetic objective summary/).waitFor();
  await reading.getByRole("button",{name:"Reopen Check draft schedule",exact:true}).waitFor();
  assert.ok((await reading.getByRole("heading",{name:"Checklist",exact:true}).boundingBox()).y <
    (await reading.getByRole("heading",{name:"Objective notes",exact:true}).boundingBox()).y);

  await reading.getByRole("combobox",{name:"Status for Confirm advisor coverage"}).waitFor();
  assert.equal(await pane2.isVisible(),false);
  assert.ok((await pane1.boundingBox()).x<(await reading.boundingBox()).x);
  assert.ok(await width(reading)>415 && await width(reading)<450);
  const readingScroll=reading.locator(".fjg-focus-scroll");
  await readingScroll.evaluate(e=>e.dataset.toolbarTestNode="same");
  await reveal.tap();
  await readingHeading.waitFor();
  await page.setViewportSize({width:669,height:871});
  await hide.waitFor();
  await hide.tap();
  assert.equal(await sectionBar.isVisible(),false);
  assert.equal(await readingScroll.getAttribute("data-toolbar-test-node"),"same","Toggle from open detail does not remount the scroller");
  await page.setViewportSize({width:871,height:669});
  await screen("02b-book-split-objective");
  await reading.getByRole("button",{name:"Full Width",exact:true}).click();
  assert.equal(await pane1.isVisible(),false);assert.ok(await width(reading)>850);
  await screen("02c-full-width-landscape");
  await reading.getByRole("button",{name:"Restore layout",exact:true}).click();
  assert.equal(await pane1.isVisible(),true);
  await page.setViewportSize({width:386,height:678});
  assert.equal(await pane1.isVisible(),false); assert.ok(await width(reading)>370);
  await page.setViewportSize({width:871,height:669});
  await reading.getByRole("button",{name:"Back to lists",exact:true}).click();
  assert.equal(await reading.isVisible(),false);await pane2.waitFor();
  assert.equal(await rightScroller.evaluate(el=>el.scrollTop),rightTop);
  assert.equal(await row().evaluate(el=>el===document.activeElement),true);

  const upcomingStatus=pane2.getByRole("combobox",{name:"Status for Prepare workshop agenda"});
  assert.equal(await upcomingStatus.count(),0);
  await pane2.getByRole("button",{name:/^Prepare workshop agenda/}).click();
  await upcomingStatus.selectOption("completed");
  await upcomingStatus.waitFor({state:"hidden"});
  await page.getByRole("button",{name:"Undo",exact:true}).click();
  assert.equal(await upcomingStatus.inputValue(),"do-soon");

  await pane1.getByRole("button",{name:/^Fixture row 00/}).dragTo(pane2.getByRole("heading",{name:"Tomorrow"}));
  await page.getByRole("button",{name:"Undo",exact:true}).waitFor();
  await pane2.getByRole("button",{name:/^Fixture row 00/}).waitFor();
  await page.getByRole("button",{name:"Undo",exact:true}).click();
  await pane1.getByRole("button",{name:/^Fixture row 00/}).waitFor();
  await page.getByRole("button",{name:"Quick Entry",exact:true}).dragTo(pane2.getByRole("heading",{name:"Tomorrow"}));
  assert.equal(await page.getByLabel("When · optional").inputValue(),dates.tomorrow);
  await page.getByRole("button",{name:"Cancel"}).click();


  await pane2.getByRole("button",{name:"Choose second list"}).click();
  await page.getByRole("searchbox",{name:"Find a list"}).fill("anyt");
  await page.getByRole("searchbox",{name:"Find a list"}).press("Enter");
  await pane2.getByRole("heading",{name:"Anytime",level:2}).waitFor();
  await page.setViewportSize({width:669,height:871});
  await pane2.waitFor();
  assert.equal(await pane1.isVisible(),false);assert.ok(await width(pane2)>650);
  await screen("03-portrait-active-page");
  await page.setViewportSize({width:871,height:669});
  await layout.selectOption("sidebar");
  await page.getByRole("navigation",{name:"Focus lists sidebar"}).waitFor();
  await row().click(); await readingHeading.waitFor();
  assert.ok(await width(reading)>630);
  await page.getByRole("navigation",{name:"Focus lists sidebar"}).waitFor();
  await screen("03b-sidebar-and-objective");
  await reading.getByRole("button",{name:"Full Width",exact:true}).click();
  assert.equal(await page.getByRole("navigation",{name:"Focus lists sidebar"}).isVisible(),false);
  await reading.getByRole("button",{name:"Restore layout",exact:true}).click();
  await reading.getByRole("button",{name:"Back to lists",exact:true}).click();

  assert.equal(await pane2.isVisible(),false);
  await layout.selectOption("single");
  assert.equal(await page.getByRole("navigation",{name:"Focus lists sidebar"}).isVisible(),false);
  await layout.selectOption("split");
  await pane2.getByRole("heading",{name:"Anytime",level:2}).waitFor();

  await page.getByRole("button",{name:"Quick Entry",exact:true}).click();
  assert.equal(await page.getByRole("textbox",{name:"Title",exact:true}).getAttribute("autocapitalize"),"none");
  assert.equal(await page.getByRole("textbox",{name:"Notes",exact:true}).getAttribute("autocapitalize"),"none");
  await page.getByRole("textbox",{name:"Title",exact:true}).fill("Captured from Home");
  await page.getByRole("textbox",{name:"Notes",exact:true}).fill("Keep this draft over rotation");
  await page.getByRole("textbox",{name:/Checklist/}).fill("One\nTwo");
  await page.getByRole("textbox",{name:/Tags/}).fill("Work, Planning");
  await page.setViewportSize({width:386,height:390});
  assert.equal(await page.getByRole("textbox",{name:"Notes",exact:true}).inputValue(),"Keep this draft over rotation");
  const save=await page.getByRole("button",{name:"Save Objective"}).boundingBox();
  assert.ok(save.y>=0 && save.y+save.height<=390);
  assert.equal(await page.getByRole("button",{name:"Save Objective"}).evaluate(b=>{const r=b.getBoundingClientRect();return b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));}),true);
  await screen("04-short-viewport-quick-entry");
  await page.getByRole("button",{name:"Save Objective"}).click();
  await page.waitForFunction(()=>window.fixtureEvents.some(e=>e.action==="capture"));
  event=await page.evaluate(()=>window.fixtureEvents.find(e=>e.action==="capture"));
  assert.deepEqual(event.p.initialActions,["One","Two"]);assert.equal(event.p.status,"inbox");

  await page.setViewportSize({width:871,height:669});
  await page.locator("body").evaluate(el=>{el.classList.remove("theme-light");el.classList.add("theme-dark","custom-theme");});
  await page.addStyleTag({content:`
    .custom-theme { --background-primary:#111634; --background-secondary:#1d2549; --text-normal:#f1f2ff; --text-muted:#c3cce1; }
    .custom-theme .fjg-focus-home button { height:44px !important; max-height:44px; font-size:19px; }
    .custom-theme .fjg-focus-home .fjg-focus-title { font-size:20px; }
    .custom-theme .fjg-focus-home button span { white-space:nowrap; }
  `});
  const overdue=pane1.getByRole("button",{name:/^Coordinate Three Temporary/});
  const next=pane1.getByRole("button",{name:/^Prepare the Annual Enrollment/});
  for (const [width,height] of [[871,669],[386,678],[669,871]]) {
    await page.setViewportSize({width,height});await overdue.waitFor();
    const a=await overdue.boundingBox(), b=await next.boundingBox();
    assert.ok(a.height>44, "Wrapped title must grow despite a fixed theme button height");
    assert.ok(a.y+a.height+2<=b.y, "Wrapped title and next row must not overlap");
    const inner=await overdue.evaluate(el=>{const t=el.firstElementChild.getBoundingClientRect(),m=el.querySelector(".fjg-focus-meta").getBoundingClientRect();return {titleBottom:t.bottom,metaTop:m.top,metaBottom:m.bottom,rowBottom:el.closest(".fjg-focus-row").getBoundingClientRect().bottom};});
    assert.ok(inner.titleBottom<=inner.metaTop && inner.metaBottom<=inner.rowBottom,"Metadata has space inside its own row");
    await screen("05-theme-long-title-"+width);
  }
  await pane1.getByRole("heading",{name:"Past Due",exact:true,level:3}).waitFor();
  await pane1.getByRole("button",{name:"View all 2 past-due objectives"}).click();
  await pane1.getByRole("heading",{name:/Past Due/,level:2}).waitFor();
  assert.equal(await pane1.locator(".fjg-focus-row").count(),2);
  assert.equal(await pane1.locator(".fjg-focus-group").getByText(/Completed overdue fixture/).count(),0);
  assert.equal(await pane1.locator(".fjg-focus-group").getByText(/Confirm advisor coverage/).count(),0);
  await pane1.getByRole("button",{name:"Choose primary list"}).click();
  const pickList=page.getByRole("navigation",{name:"Choose a focus list"});
  await pickList.getByRole("searchbox",{name:"Find a list"}).fill("wait");
  await pickList.getByRole("button",{name:"Waiting",exact:true}).click();
  await pane1.getByRole("heading",{name:/^Waiting/,level:2}).waitFor();
  await overdue.waitFor();
  assert.equal(await next.count(),0,"Waiting only shows objectives with that status");
  assert.equal(await pane1.getByText(/Follow up regarding overdue payments/).count(),0,"Converted originals stay out of Waiting");
  await pane1.getByRole("button",{name:"Choose primary list"}).click();
  await page.getByRole("button",{name:"Today",exact:true}).click();

  await reveal.tap();
  await all.click();
  assert.equal(await sectionBar.isVisible(),true,"Other sections keep the toolbar");
  await page.getByRole("heading",{name:"All",exact:true}).waitFor();
  await page.getByRole("searchbox",{name:"Search All objectives"}).waitFor();
  await page.getByRole("button",{name:/^All Open/}).waitFor();
  await page.getByRole("button",{name:/^All objectives/}).waitFor();
  for(const [tab,label,summary,expected] of [
    ["All", "Search All objectives", ".fjg-home-count", /1 matching/],
    [/^Overview/, "Search Overview objectives", ".fjg-overview-summary", /^1 of/],
    ["Area", "Search Area objectives", ".fjg-overview-summary", /^1 objectives/],
    ["Move", "Search Move queue", ".fjg-move-search-results p", /^1 matching/],
  ]){
    const target=page.getByRole("tab",{name:tab,exact:typeof tab==="string"});
    if(await target.getAttribute("aria-selected")!=="true")await target.click();
    const search=page.getByRole("searchbox",{name:label,exact:true});
    assert.equal(await search.getAttribute("autocapitalize"),"none");
    const original=await search.elementHandle();
    await search.fill("confirm advisor");
    await page.locator(summary).filter({hasText:expected}).first().waitFor();
    await search.press("End");
    await search.pressSequentially(" coverage",{delay:145});
    assert.equal(await search.inputValue(),"confirm advisor coverage");
    assert.equal(await original.evaluate(el=>el===document.activeElement && el.isConnected),true,"Filtering must not replace or refocus the field.");
    await original.dispose();
  }
  await page.getByRole("tab",{name:"Objectives",exact:true}).click();
  await page.locator('button[data-view="converted"]').click();
  await page.getByRole("searchbox",{name:"Search objectives in the current view"}).fill("");

  const convertedTitle=await page.evaluate(()=>window.focusFixture.convertedTitle);
  const convertedCard=page.locator(".fjg-task-rows .fjg-task-row").filter({has:page.getByRole("button",{name:convertedTitle,exact:true})});
  const convertedName=convertedCard.getByRole("button",{name:convertedTitle,exact:true});
  await convertedName.waitFor();

  const panel=page.locator(".fjg-objective-selection");
  const showBulk=panel.getByRole("button",{name:"Show bulk actions"});
  const hideBulk=panel.getByRole("button",{name:"Hide bulk actions"});
  const copyDelete=panel.getByRole("button",{name:"Copy delete prompt"});
  const selection=convertedCard.getByRole("checkbox",{name:/^Select objective/});
  const panelBox=await panel.boundingBox();
  const toggleSize=await showBulk.boundingBox();
  assert.ok(toggleSize.width>=44 && toggleSize.height>=44);
  assert.equal(await copyDelete.isVisible(),false);
  assert.equal(await showBulk.getAttribute("aria-expanded"),"false");
  assert.equal(await showBulk.getAttribute("aria-controls"),await panel.locator(".fjg-objective-selection-body").getAttribute("id"));
  await showBulk.click();
  assert.ok((await panel.boundingBox()).height>panelBox.height+150,"Collapsing gives substantial vertical space back");
  assert.equal(await copyDelete.isVisible(),true);
  assert.equal(await copyDelete.isEnabled(),false);
  await panel.getByRole("button",{name:"Select visible"}).click();
  await panel.getByText("1 checked",{exact:true}).waitFor();
  assert.equal(await selection.isChecked(),true);
  assert.equal(await copyDelete.isEnabled(),true);
  await hideBulk.focus();
  await hideBulk.press("Enter");
  assert.equal(await showBulk.evaluate(el=>el===document.activeElement),true);
  assert.equal(await selection.isChecked(),true);
  assert.equal(await copyDelete.isVisible(),false);
  await page.locator('button[data-view="completed"]').click();
  await panel.getByText("1 checked · 1 outside this view or filter",{exact:true}).waitFor();
  assert.equal(await showBulk.getAttribute("aria-expanded"),"false");
  await page.locator('button[data-view="converted"]').click();
  assert.equal(await selection.isChecked(),true);
  await showBulk.click();
  assert.equal(await copyDelete.isEnabled(),true);
  await panel.getByRole("button",{name:"Clear selection"}).click();
  assert.equal(await selection.isChecked(),false);
  assert.equal(await copyDelete.isEnabled(),false);
  await hideBulk.click();

  for(const [viewport,pane,stacked] of [[386,386,true],[871,871,true],[1100,340,true],[1280,1280,false]]){
    await page.setViewportSize({width:viewport,height:678});
    await page.locator(".workspace-leaf").evaluate((el,w)=>el.style.width=w+"px",pane);
    assert.equal(await convertedCard.count(),1);
    const metrics=await convertedName.evaluate(el=>{
      const card=el.closest(".fjg-task-row"), main=el.closest(".fjg-task-main"), controls=card.querySelector(".fjg-task-controls");
      const box=card.getBoundingClientRect();
      const labels=[el,...card.querySelectorAll(".fjg-conversion-info button")];
      return {
        width:el.getBoundingClientRect().width,
        stacked:controls.getBoundingClientRect().top>=main.getBoundingClientRect().bottom,
        inside:controls.getBoundingClientRect().right<=box.right+1,
        labelsFit:labels.every(label=>label.scrollWidth<=label.clientWidth+1 && label.scrollHeight<=label.clientHeight+1),
      };
    });
    assert.ok(metrics.width>=Math.min(210,pane*0.56),`Long title must be readable at ${viewport}/${pane}: ${JSON.stringify(metrics)}`);
    assert.equal(metrics.stacked,stacked);
    assert.ok(metrics.inside && metrics.labelsFit,`Card and link labels stay visible at ${viewport}/${pane}: ${JSON.stringify(metrics)}`);
    assert.equal(await convertedCard.getByText("Work continues in the linked action",{exact:true}).isVisible(),true);
  }
  await page.addStyleTag({content:`
    .is-mobile .modal button { background: #d5daee !important; height: 44px !important; }
    .modal { position: fixed; inset: 8px; z-index: 10; padding: 12px; overflow:auto; background: var(--background-secondary); }
  `});
  await page.evaluate(()=>{window.focusFixture.testRenameDialog=true;});
  const more=convertedCard.locator(".fjg-task-more > summary");
  await more.click();
  await convertedCard.getByRole("button",{name:`Rename ${convertedTitle}`,exact:true}).click();
  assert.equal(await page.evaluate(()=>window.fixtureEvents.at(-1).action),"rename");
  const renameDialog=page.getByRole("dialog",{name:`Rename ${convertedTitle}`,exact:true});
  assert.match(await renameDialog.innerText(),/Files and subfolders using the old objective title/);
  const renameInput=renameDialog.getByRole("textbox",{name:`New name for ${convertedTitle}`,exact:true});
  assert.equal(await renameInput.inputValue(),convertedTitle);
  await renameInput.fill("Conflicting name");
  await renameDialog.getByRole("button",{name:"Rename Objective",exact:true}).click();
  assert.match(await renameDialog.getByRole("alert").innerText(),/already exists/);
  await renameInput.fill("Revised objective title");
  await renameDialog.getByRole("button",{name:"Rename Objective",exact:true}).click();
  await renameDialog.waitFor({state:"detached"});
  const renameEvent=await page.evaluate(()=>window.fixtureEvents.at(-1));
  assert.equal(renameEvent.action,"rename-submit");
  assert.equal(renameEvent.args[1],"Revised objective title");
  await page.evaluate(()=>{window.focusFixture.testRenameDialog=false;});
  await page.locator(".workspace-leaf").evaluate(el=>el.style.removeProperty("width"));
  await page.setViewportSize({width:386,height:678});
  await home.click();await pane1.getByRole("heading",{name:"Today",exact:true,level:2}).waitFor();
  assert.equal(await sectionBar.isVisible(),false,"Returning to Home restores the space-saving default");
  assert.equal(await reveal.evaluate(el=>el===document.activeElement),true);
  for(const w of [386,871]){
    await page.setViewportSize({width:w,height:w===386?678:669});
    await row().click();
    const details=w===386?pane1:reading;
    const selected=details.locator(".fjg-focus-detail");
    const title="Confirm advisor coverage";
    const click = (name) => selected.getByRole("button",{name,exact:true}).tap();
    for(const [name, action] of [
      [`Choose People for ${title}`, "people"],
      [`Copy the objective attachment folder path for ${title}`, "copy"],
      [`Add an update to ${title}`, "add-update"],
      ["Review Files", "review"], ["View Review", "review"],
    ]){
      const control=selected.getByRole("button",{name,exact:true});
      assert.ok((await control.boundingBox()).height>=44);
      await click(name);
      const event=await page.evaluate(()=>window.fixtureEvents.at(-1));
      assert.equal(event.action,action);
      assert.equal(event.args[0],"obj_4");
      if(action==="review")assert.deepEqual(event.args,["obj_4","08 Tasks/Inbox/Files/Confirm advisor coverage/task.md",name==="Review Files"?"review":"view"]);
    }
    const review = page.getByRole("dialog", { name: "Objective file review", exact: true });
    await review.getByRole("heading", {name:"What changed",exact:true}).waitFor();
    assert.equal(await review.getByText("A third location requested coverage.",{exact:true}).first().isVisible(),true);
    assert.equal(await review.getByText("1 of 2 files couldn’t be reviewed.",{exact:false}).isVisible(),true);
    assert.equal(await review.getByText("Suggested action 4",{exact:true}).isVisible(),false);
    assert.equal(await review.getByText("Synthetic cross-file analysis.",{exact:true}).isVisible(),false);
    assert.equal(await review.evaluate(el=>el.scrollWidth <= el.clientWidth+1),true,`Review fits at ${w}px`);
    if(out) await page.screenshot({path:resolve(out,`review-brief-${w}.png`)});
    await review.getByText("Show details",{exact:true}).tap();
    await review.getByText("Synthetic cross-file analysis.",{exact:true}).waitFor();
    await review.getByText("Suggested action 4",{exact:true}).waitFor();
    await review.getByText("Sources · 1",{exact:true}).first().tap();
    const source = review.getByRole("button",{name:"Open source: Reports/Synthetic briefing.md",exact:true});
    assert.ok((await source.boundingBox()).height>=44);
    await source.tap();
    await review.waitFor({state:"detached"});
    assert.deepEqual(await page.evaluate(()=>window.fixtureEvents.at(-1)),{action:"review-source",args:["Reports/Synthetic briefing.md"]});
    const browse = selected.getByRole("button", { name: `Browse the objective Files folder for ${title}` });
    const folder = page.getByRole("dialog", { name: "Objective files", exact: true });
    await browse.click({ modifiers: ["Alt", "Shift"] });
    assert.deepEqual(await page.evaluate(()=>window.fixtureEvents.at(-1)), { action: "reveal", args: ["obj_4"] });
    assert.equal(await folder.count(),0);
    await browse.tap();
    await folder.waitFor();
    assert.equal(await folder.getByRole("button",{name:"Up",exact:true}).isDisabled(),true);
    assert.equal(await folder.getByRole("button",{name:"Open file Campus photo.png"}).isVisible(),true);
    await folder.getByRole("button",{name:"Open folder Reports"}).tap();
    await folder.getByRole("button",{name:"Open file Evidence.pdf"}).waitFor();
    await folder.getByRole("button",{name:"Back",exact:true}).tap();
    await folder.getByRole("button",{name:"Open folder Reports"}).waitFor();
    await folder.getByRole("button",{name:"Forward",exact:true}).tap();
    await folder.getByRole("button",{name:"Open file Evidence.pdf"}).waitFor();
    await folder.getByRole("button",{name:"Up",exact:true}).tap();
    const filter=folder.getByRole("searchbox",{name:"Filter this folder"});
    await filter.fill("not-present");
    await folder.getByText("No matches in this folder.").waitFor();
    await filter.fill("photo");
    assert.equal(await folder.getByRole("button",{name:"Open folder Reports"}).count(),0);
    await folder.getByRole("button",{name:"Open file Campus photo.png"}).tap();
    await folder.waitFor({state:"detached"});
    assert.deepEqual(await page.evaluate(()=>window.fixtureEvents.at(-1)),{action:"open-related",args:["08 Tasks/Inbox/Files/Confirm advisor coverage/Files/Campus photo.png"]});
    await selected.getByText("People: Example colleague · On agendas",{exact:true}).waitFor();
    assert.equal(await selected.getByRole("button",{name:/Finder/}).count(),0);
    const files=selected.getByRole("button",{name:"Files · 1",exact:true});
    if(await files.getAttribute("aria-expanded")!=="true")await files.tap();
    await click("Open Synthetic briefing.md");
    assert.equal(await page.evaluate(()=>window.fixtureEvents.at(-1).args[0]),"08 Tasks/Inbox/Files/Confirm advisor coverage/Files/Synthetic briefing.md");
    await page.evaluate(()=>window.focusFixture.rerender());
    assert.equal(await files.getAttribute("aria-expanded"),"true");
    const checklistTop=(await selected.getByRole("heading",{name:"Checklist",exact:true}).boundingBox()).y;
    for (const name of ["Deadline", "Review Files", "Chat with this objective"]) {
      assert.ok((await selected.getByRole("button",{name,exact:true}).boundingBox()).y < checklistTop,
        `${name} is above the checklist at ${w}px`);
    }
    const advanced=selected.locator(".fjg-focus-subtasks > summary");
    if(!await advanced.locator("..").evaluate(el=>el.open))await advanced.tap();
    await selected.getByRole("button",{name:"Attach file to action Check draft schedule"}).waitFor();
    await selected.getByRole("button",{name:"Move action Check draft schedule up"}).waitFor();
    await selected.locator(".fjg-subtask-item").filter({hasText:"Check draft schedule"}).getByRole("button",{name:"Promote",exact:true}).waitFor();
    const history=selected.locator(".fjg-focus-history > summary");
    if(!await history.locator("..").evaluate(el=>el.open))await history.tap();
    await selected.getByText("Synthetic update for Home parity.",{exact:true}).waitFor();
    const more=selected.locator(".fjg-task-more > summary");
    for(const [name,action] of [["Rename","rename"],["Add file","add-file"],["Complete","complete-confirmation"],["Delete…","delete-preview"],["Open note","open"],["Open Files workspace","files"]]){
      await more.tap();
      await click(`${name} ${title}`);
      assert.equal(await page.evaluate(()=>window.fixtureEvents.at(-1).action),action);
    }
    const widthAudit=await selected.evaluate(e=>{
      const right=e.getBoundingClientRect().left+e.clientWidth;
      return {outer:e.scrollWidth,inner:e.clientWidth,spills:[...e.querySelectorAll("*")].filter(x=>x.getBoundingClientRect().right>right+1 || x.clientWidth && x.scrollWidth>x.clientWidth+1).map(x=>[x.className,x.clientWidth,x.scrollWidth,x.textContent.slice(0,80)])};
    });
    assert.ok(widthAudit.outer<=widthAudit.inner+1,`No horizontal overflow at ${w}: ${JSON.stringify(widthAudit)}`);
    await more.tap();
    await selected.getByRole("button",{name:`Convert to action ${title}`,exact:true}).waitFor();
    await screen(`09-home-objective-controls-${w}`);
    await click(`Move folder ${title}`);
    const dialog=page.getByRole("dialog",{name:/Move objective/});
    const select=dialog.getByRole("option");
    const confirm=dialog.getByRole("button",{name:"Move objective"});
    assert.equal(await confirm.isDisabled(),true);
    await select.nth(1).tap();
    assert.equal(await select.nth(1).getAttribute("aria-selected"),"true");
    await select.nth(1).getByText("✓ Selected",{exact:true}).waitFor();
    assert.notEqual(await select.nth(0).evaluate(e=>getComputedStyle(e).backgroundColor),await select.nth(1).evaluate(e=>getComputedStyle(e).backgroundColor));
    assert.ok((await select.nth(1).boundingBox()).height>=44);
    await dialog.getByRole("searchbox").fill("Synthetic reference");
    await dialog.getByRole("status").getByText(/Selected folder: .*Long Folder/).waitFor();
    await select.first().tap();
    await dialog.getByRole("status").getByText("Selected folder: 03 Areas/Synthetic reference",{exact:true}).waitFor();
    assert.equal(await confirm.isEnabled(),true);
    await confirm.tap();
    await dialog.waitFor({state:"hidden"});
    if(w!==386)await reading.getByRole("button",{name:"Back to lists",exact:true}).click();
    else await row().click();
  }
  assert.deepEqual(await page.evaluate(()=>window.fixtureEvents.filter(e=>e.action==="move").map(e=>e.args)),[["03 Areas/Synthetic reference"],["03 Areas/Synthetic reference"]]);
  await page.setViewportSize({width:386,height:678});
  const deletion=page.getByRole("dialog",{name:"Delete objective: Synthetic objective"});
  await page.evaluate(()=>window.focusFixture.openDelete());
  await deletion.getByText("Other note.md → Vault/Synthetic/Attachment.md",{exact:true}).waitFor();
  assert.equal(await deletion.getByRole("textbox").count(),0);
  const trash=deletion.getByRole("button",{name:"Move to Trash"});
  assert.equal(await trash.isDisabled(),true);
  await deletion.getByRole("checkbox",{name:"I reviewed what will go to Trash"}).check();
  assert.equal(await trash.isEnabled(),true);
  await trash.tap();
  await deletion.waitFor({state:"hidden"});
  await page.evaluate(()=>window.focusFixture.openDelete(true));
  await deletion.getByText("Contains another objective",{exact:true}).waitFor();
  assert.equal(await trash.count(),0);
  await deletion.getByRole("button",{name:"Close"}).click();
  assert.deepEqual(await page.evaluate(()=>window.fixtureEvents.filter(e=>e.action==="trash-preview").map(e=>e.args)),[[{acknowledgeLinks:true}]]);
  // Reproduce the reported pattern in a fresh Home session: the action is due before its parent.
  await page.setViewportSize({width:871,height:669});
  await page.reload();
  const groupOf=card=>card.locator("..");
  const actionCard=pane2.locator(".fjg-focus-dated-action").filter({hasText:"Follow up on the pod"});
  const parentLink=actionCard.getByRole("button",{name:"Action in Synthetic coverage objective",exact:true});
  await parentLink.waitFor();
  const dateLabel=offset=>page.evaluate(n=>{
    const d=new Date(window.focusFixture.day+"T12:00:00");
    d.setDate(d.getDate()+n);
    return d.toLocaleDateString(undefined,{weekday:"short",month:"short",day:"numeric"});
  },offset);
  assert.equal(await groupOf(actionCard).getByRole("heading", {level:3}).textContent(),await dateLabel(4));
  const parentRow=pane2.locator(".fjg-focus-row").filter({hasText:"Synthetic coverage objective"});
  assert.equal(await groupOf(parentRow).getByRole("heading", {level:3}).textContent(),await dateLabel(5));
  await parentLink.click();
  await page.getByRole("region",{name:"Selected objective"}).getByRole("heading",{name:"Synthetic coverage objective",exact:true}).waitFor();
  assert.equal(await pane2.isVisible(),true,"Upcoming stays alongside the objective detail in Book Split");
  await page.getByRole("button",{name:"Back to lists",exact:true}).click();
  assert.equal(await parentLink.evaluate(el=>el===document.activeElement),true);
  await page.setViewportSize({width:386,height:678});
  await pane2.getByRole("button",{name:"Open action details for Follow up on the pod",exact:true}).tap();
  await page.getByLabel("Deadline",{exact:true}).fill(await page.evaluate(()=>window.focusFixture.tomorrow));
  await page.getByRole("button",{name:"Save action",exact:true}).tap();
  await page.getByRole("button",{name:"Close action details",exact:true}).tap();
  await groupOf(actionCard).getByRole("heading",{name:"Tomorrow",exact:true}).waitFor();
  assert.equal(await groupOf(parentRow).getByRole("heading",{level:3}).textContent(),await dateLabel(5));
  await actionCard.getByRole("button",{name:"Complete Follow up on the pod",exact:true}).tap();
  await actionCard.waitFor({state:"detached"});
  assert.match(await parentRow.textContent(),/Synthetic coverage objective/);
  // Fresh folded Today rather than the previously active secondary Upcoming pane.
  await page.reload();
  await pane1.getByRole("button",{name:"Choose primary list"}).click();
  await page.getByRole("button",{name:"Logbook",exact:true}).click();
  await pane1.getByLabel("2 completed objectives",{exact:true}).waitFor();
  await pane1.getByRole("button",{name:"Choose primary list"}).click();
  await page.getByRole("button",{name:"Today",exact:true}).click();
  // Hide is a view-only preference shared with All and restored on reload.
  await row().click();
  const inline=pane1.locator(".fjg-focus-detail");
  const completedRow=inline.getByRole("button",{name:"Reopen Send final schedule",exact:true});
  await completedRow.waitFor();
  const quickChecklist=inline.locator(".fjg-focus-checklist");
  await quickChecklist.getByRole("button",{name:"Hide completed actions",exact:true}).tap();
  await completedRow.waitFor({state:"detached"});
  await quickChecklist.getByRole("button",{name:"Complete Check draft schedule",exact:true}).waitFor();
  await quickChecklist.getByText("Actions · 1 of 2 complete",{exact:true}).waitFor();
  const progress=quickChecklist.getByRole("progressbar",{name:"Action completion"});
  assert.equal(await progress.getAttribute("max"),"2");
  assert.equal(await progress.getAttribute("value"),"1");
  assert.equal(await page.evaluate(()=>localStorage.getItem("hideCompletedActions")),"true");
  await reveal.click();
  await all.click();
  const compactCard=page.locator(".fjg-home-card").filter({has:page.getByRole("button",{name:"Confirm advisor coverage",exact:true})});
  await compactCard.getByRole("button",{name:"Actions · 1 of 2 complete",exact:true}).click();
  const allChecklist=page.getByRole("dialog",{name:"Confirm advisor coverage",exact:true});
  await allChecklist.getByRole("checkbox",{name:"Complete Check draft schedule"}).waitFor();
  assert.equal(await allChecklist.getByRole("checkbox",{name:"Complete Send final schedule"}).count(),0);
  await page.reload();
  await row().click();
  await quickChecklist.getByRole("button",{name:"Show completed actions",exact:true}).waitFor();
  assert.equal(await completedRow.count(),0);
  await quickChecklist.getByRole("button",{name:"Complete Check draft schedule",exact:true}).tap();
  await quickChecklist.getByText("All actions complete. Completed actions are hidden.",{exact:true}).waitFor();
  await quickChecklist.getByText("Actions · 2 of 2 complete",{exact:true}).waitFor();
  assert.equal(await progress.getAttribute("value"),"2");
  await quickChecklist.getByRole("button",{name:"Show completed actions",exact:true}).tap();
  await completedRow.waitFor();
  assert.equal(await completedRow.getAttribute("aria-pressed"),"true","Showing completed actions does not change their status");
  console.log("PASS Home and All share completed-action visibility, including persistence, live completion, and all-hidden recovery");
  // Both filters can be enabled together without changing counts or statuses.
  await page.evaluate(()=>window.focusFixture.addDelegatedAction());
  const delegatedRow=quickChecklist.getByRole("button",{name:"Complete Send agenda to team",exact:true});
  const hideDelegated=quickChecklist.getByRole("button",{name:"Hide delegated actions",exact:true});
  await delegatedRow.waitFor();
  assert.ok((await hideDelegated.boundingBox()).height>=44);
  const editsBefore=await page.evaluate(()=>window.fixtureEvents.filter(e=>e.action==="save-action").length);
  await hideDelegated.tap();
  await delegatedRow.waitFor({state:"detached"});
  assert.equal(await completedRow.count(),1);
  await quickChecklist.getByRole("button",{name:"Hide completed actions",exact:true}).tap();
  await quickChecklist.getByText("No visible actions. Completed and delegated actions are hidden.",{exact:true}).waitFor();
  assert.equal(await progress.getAttribute("max"),"3");
  assert.equal(await progress.getAttribute("value"),"2");
  assert.equal(await page.evaluate(()=>window.fixtureEvents.filter(e=>e.action==="save-action").length),editsBefore);
  await quickChecklist.getByRole("button",{name:"Show completed actions",exact:true}).tap();
  await completedRow.waitFor();
  assert.equal(await delegatedRow.count(),0);
  await reveal.click();
  await all.click();
  await compactCard.getByRole("button",{name:"Actions · 2 of 3 complete",exact:true}).click();
  await allChecklist.getByRole("button",{name:"Show delegated actions",exact:true}).waitFor();
  assert.equal(await allChecklist.getByRole("checkbox",{name:"Complete Send agenda to team",exact:true}).count(),0);
  await page.reload();
  await page.evaluate(()=>window.focusFixture.addDelegatedAction());
  await row().click();
  await quickChecklist.getByRole("button",{name:"Show delegated actions",exact:true}).waitFor();
  assert.equal(await delegatedRow.count(),0);
  await quickChecklist.getByRole("button",{name:"Show delegated actions",exact:true}).tap();
  await delegatedRow.waitFor();
  assert.equal(await delegatedRow.getAttribute("aria-pressed"),"false");
  console.log("PASS Home and All share delegated-action visibility, including independent filters, retained progress, reload, and all-hidden recovery");
  console.log("PASS Home toolbar visibility and space, folded, book split, portrait active pane, sidebar/single, touch targets, checklist editing and direct date replacement, plan/undo retains deadline, capture resize, All, themed Move folder selection, and explicit no-typing Trash confirmation, stable lowercase search fields, readable Converted cards across pane sizes, collapsible bulk actions without losing selection, and Home objective details parity, objective search, and independently dated actions with reschedule and completion at 386 and 871 px");
}

async function checkObjectiveChat(page, host, w) {
  await page.setViewportSize({width:w,height:690});
  await page.goto(url+"?chat="+host);
  const objective = page.getByRole("region",{name:"Primary focus list"}).getByRole("button",{name:/^Confirm advisor coverage/});
  await objective.click();
  await page.getByRole("button",{name:"Files · 1",exact:true}).click();
  const openChat = page.getByRole("button",{name:"Chat with this objective",exact:true});
  const file = page.getByRole("button",{name:"Open Synthetic briefing.md",exact:true});
  await openChat.click();
  const lane = page.getByRole("complementary",{name:"Objective conversation"});
  const panel = page.locator(".fjg-live-objective-chat");
  await panel.getByText("Confirm advisor coverage · Read-only · This objective and its Files folder only").waitFor();
  const min = panel.getByRole("button",{name:"Minimize chat"});
  const restore = page.getByRole("button",{name:"Restore objective chat"});
  const frame = page.locator(".workspace-split.mod-root");
  if (w >= 720) {
    await lane.waitFor();
    assert.ok((await lane.boundingBox()).x < (await file.boundingBox()).x,"Chat is left of the actual related-files UI");
    await file.click();
    await page.getByRole("heading",{name:"Synthetic briefing.md"}).waitFor();
    assert.equal(await lane.isVisible(),true,"Selecting a file keeps chat beside it");
  } else {
    assert.equal(await lane.count(),0,"Compact view uses tab switching, not side-by-side");
    assert.equal(await file.isVisible(),false);
  }
  const speak = panel.getByRole("button",{name:/^Speak replies:/});
  if ((await speak.getAttribute("aria-pressed")) === "true") await speak.click();
  assert.equal(await panel.locator("audio").evaluate(el=>el.muted && !el.controls), true);
  await panel.getByRole("button",{name:"Type a message"}).click();
  const draft = panel.getByRole("textbox",{name:"Message this objective"});
  await draft.fill("Keep this unsubmitted draft");
  await min.click();
  await panel.waitFor({state:"hidden"});
  assert.equal(await frame.evaluate(el=>el.classList.contains("fjg-live-lane-root")),false);
  if (w < 720) await file.click();
  await page.getByRole("heading",{name:"Synthetic briefing.md"}).waitFor();
  await restore.click();
  assert.equal(await draft.inputValue(),"Keep this unsubmitted draft");
  assert.equal(await speak.getAttribute("aria-pressed"), "false");
  if (w >= 720) assert.equal(await page.getByRole("heading",{name:"Synthetic briefing.md"}).isVisible(),true);
  if (host === "mobile" && w >= 720) {
    await page.setViewportSize({width:386,height:678});
    await lane.waitFor({state:"detached"});
    await restore.click();
    assert.equal(await draft.inputValue(),"Keep this unsubmitted draft");
    await page.setViewportSize({width:871,height:669});
    await lane.waitFor();
    await page.getByRole("heading",{name:"Synthetic briefing.md"}).waitFor();
    assert.equal(await draft.inputValue(),"Keep this unsubmitted draft");
  }
  await page.evaluate(()=>window.focusFixture.closeChat());
  await restore.waitFor({state:"detached"});
  await lane.waitFor({state:"detached"});
  console.log(`PASS objective chat beside files, minimize and restore at ${w}px`);
}


async function checkLegacyObjectiveChat(page) {
  await page.setViewportSize({width:1200,height:690});
  await page.goto(url+"?chat=desktop");
  await page.waitForFunction(()=>document.body.dataset.fixtureReady==="true");
  await page.addStyleTag({content:".modal.fjg-objective-workspace-shell{position:fixed;left:12%;top:35px;z-index:10;background:var(--background-secondary);padding:12px} .modal.fjg-objective-workspace-shell.fjg-live-inline-wide{padding-left:calc(var(--fjg-live-lane-pane-width) + 12px)}"});
  await page.evaluate(()=>window.focusFixture.openWorkspace());
  const objective = page.getByRole("dialog",{name:"Confirm advisor coverage",exact:true});
  await objective.getByRole("button",{name:"Chat with this objective",exact:true}).click();
  const lane = objective.getByRole("complementary",{name:"Objective conversation"});
  await lane.waitFor();
  const button = objective.getByRole("button",{name:"Synthetic briefing.md",exact:true});
  assert.ok((await lane.boundingBox()).x < (await button.boundingBox()).x);
  await lane.getByRole("button",{name:"Minimize chat"}).click();
  await lane.waitFor({state:"detached"});
  await objective.getByRole("button",{name:"Restore objective chat"}).waitFor();
  await button.click();
  await objective.waitFor({state:"detached"});
  await page.getByRole("heading",{name:"Synthetic briefing.md"}).waitFor();
  await page.getByRole("button",{name:"Restore objective chat"}).click();
  await page.getByRole("complementary",{name:"Objective conversation"}).waitFor();
  await page.evaluate(()=>window.focusFixture.closeChat());
  console.log("PASS legacy dialog keeps the same minimized chat when a file opens in the workspace");
}


async function checkChecklistOrder(page) {
  for (const width of [386, 871, 1200]) {
    await page.setViewportSize({width,height:678});
    await page.goto(url+"?order=1");
    await page.evaluate(()=>{localStorage.setItem("hideCompletedActions","true");localStorage.setItem("hideDelegatedActions","true");});
    await page.reload();
    await page.waitForFunction(()=>document.body.dataset.fixtureReady==="true");
    await page.getByRole("region",{name:"Primary focus list"}).getByRole("button",{name:/^Confirm advisor coverage/}).click();
    const open = page.getByRole("button",{name:"Reorder actions",exact:true});
    const dialog = page.getByRole("dialog",{name:"Reorder actions",exact:true});
    const save = dialog.getByRole("button",{name:"Save order",exact:true});
    const oldPosition = dialog.getByRole("combobox",{name:"Position for Call the workshop team (currently 2)",exact:true});
    const nextPosition = dialog.getByRole("combobox",{name:"Position for Call the workshop team (currently 1)",exact:true});
    const visibleOrder = () => page.locator(".fjg-focus-checklist .fjg-focus-action-name").allTextContents();
    const original = await visibleOrder();
    assert.equal(original.length,2);
    await open.click();
    assert.equal(await save.isEnabled(),false);
    assert.equal(await dialog.getByText("Hidden delegated fixture",{exact:true}).count(),0);
    assert.equal(await dialog.getByText("Send final schedule",{exact:true}).count(),0);
    assert.ok((await oldPosition.boundingBox()).height>=44);
    await oldPosition.focus();
    await oldPosition.selectOption("0");
    await nextPosition.waitFor();
    assert.deepEqual(await visibleOrder(),original,"Draft changes do not write to the checklist");
    await dialog.getByRole("button",{name:"Cancel",exact:true}).click();
    await dialog.waitFor({state:"detached"});
    assert.deepEqual(await visibleOrder(),original,"Cancelling does not write");
    await open.click(); await oldPosition.focus(); await oldPosition.selectOption("0"); await nextPosition.waitFor();
    await save.click(); await dialog.waitFor({state:"detached"});
    assert.deepEqual(await visibleOrder(),[...original].reverse());
    const writes=await page.evaluate(()=>window.fixtureEvents.filter(e=>e.action==="reorder-actions"));
    assert.deepEqual(writes,[{action:"reorder-actions",ids:["later-action","delegated","done","a"]}]);
    console.log(`PASS checklist reordering at ${width}px: Cancel, save, touch targets, and hidden slots`);
  }
  await page.evaluate(()=>{localStorage.removeItem("hideCompletedActions");localStorage.removeItem("hideDelegatedActions");});
}

async function checkActionRows(page) {
  for (const width of [871, 386]) {
    await page.setViewportSize({width,height:678});
    await page.reload();
    // Simulate an Obsidian theme adding an accent fill and a fixed button height.
    await page.addStyleTag({content:".theme-light button { background: rgb(218, 211, 250) !important; height:44px!important; max-height:44px!important; } .theme-light button span { white-space:nowrap; }"});
    const pane=page.getByRole("region",{name:"Primary focus list"});
    await pane.getByRole("button",{name:/^Confirm advisor coverage/}).click();
    const title=page.getByRole("button",{name:"Open action: Check draft schedule",exact:true});
    const circle=page.getByRole("button",{name:"Complete Check draft schedule",exact:true});
    assert.equal(await circle.getAttribute("aria-pressed"),"false");
    for (const button of [title,circle]) {
      assert.equal(await button.evaluate(el=>getComputedStyle(el).backgroundColor),"rgba(0, 0, 0, 0)");
      const rect=await button.boundingBox();
      assert.ok(rect.height>=44 && rect.width>=44);
    }
    assert.equal(await title.evaluate(el=>getComputedStyle(el).maxHeight),"none");
    const wrapped=await title.evaluate(el=>{
      const name=el.querySelector(".fjg-focus-action-name"), original=name.textContent;
      name.textContent="A deliberately long action title that should wrap onto several lines while dates and status stay inside the action row. ".repeat(5);
      const ok=el.getBoundingClientRect().height>44&&el.scrollWidth<=el.clientWidth;
      name.textContent=original;
      return ok;
    });
    assert.equal(wrapped,true,"Long action titles wrap and grow instead of overlapping other rows");
    await title.click();
    await page.getByRole("dialog",{name:"Check draft schedule",exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>window.fixtureEvents.filter(e=>e.action==="save-action").length),0,"Opening by title never checks the task off");
    await page.reload();
    await pane.getByRole("button",{name:/^Confirm advisor coverage/}).click();
    await circle.click();
    await page.getByRole("button",{name:"Reopen Check draft schedule",exact:true}).waitFor();
    assert.deepEqual(await page.evaluate(()=>window.fixtureEvents.filter(e=>e.action==="save-action").map(e=>e.patch)),[{status:"completed"}]);
    assert.equal(await page.getByRole("dialog").count(),0,"Completion does not open the details");
  }
  await page.setViewportSize({width:871,height:678});
  await page.reload();
  await page.addStyleTag({content:".theme-light button { background: rgb(218,211,250) !important; }"});
  const card=page.locator(".fjg-focus-dated-action").filter({hasText:"Follow up on the pod"});
  const title=card.getByRole("button",{name:"Open action: Follow up on the pod",exact:true});
  assert.equal(await title.evaluate(el=>getComputedStyle(el).backgroundColor),"rgba(0, 0, 0, 0)");
  await title.click();
  await page.getByRole("dialog",{name:"Follow up on the pod",exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>window.fixtureEvents.filter(e=>e.action==="save-action").length),0,"Opening a dated action does not change its status");
  console.log("PASS Home checklist and dated action: transparent buttons, split hit targets, safe title navigation and circle-only completion.");
  await page.setViewportSize({width:386,height:678});
}


async function checkFollowUp(page, width, height) {
  await page.setViewportSize({width,height});
  const start = new Date(2026, 11, 8, 12);
  await page.clock.setFixedTime(start);
  await page.goto(url+"?follow-up=1");
  const pane=page.getByRole("region",{name:"Primary focus list"});
  const folded=pane.locator(".fjg-focus-follow-ups");
  const objective=pane.getByRole("button",{name:/^HR approval follow-up/});
  const action=pane.getByRole("button",{name:"Open action: Check with HR"});
  await folded.getByText("Follow-up scheduled (1)",{exact:true}).waitFor();
  assert.equal(await folded.getAttribute("open"),null);
  assert.equal(await action.isVisible(),false);
  await pane.getByRole("button",{name:/^Deadline cannot be hidden/}).waitFor();
  await objective.click();
  await page.getByRole("button",{name:"When",exact:true}).click();
  await page.getByLabel("Planning day for HR approval follow-up").fill("2026-12-09");
  await page.locator(".fjg-focus-schedule").getByRole("button",{name:"Save",exact:true}).click();
  // Wide layouts show the open objective beside the list. Back restores the list without changing the schedule.
  const back=page.getByRole("button",{name:"Back to lists"});
  if(await back.isVisible()) await back.click();
  await folded.getByText("Follow-up scheduled (2)",{exact:true}).waitFor();
  assert.equal(await objective.isVisible(),false);
  await folded.locator(":scope > summary").click();
  await folded.getByText("Last update: Emailed HR for approval.").waitFor();
  await folded.getByText("Last update: Sent the draft to HR.").waitFor();
  assert.equal(await folded.getByText(/Past due/).count(),2);
  await pane.getByRole("button",{name:"View all 4 past-due items"}).click();
  await pane.getByRole("heading",{name:/Past Due/,level:2}).waitFor();
  assert.equal(await folded.getAttribute("open"),null);
  await pane.getByRole("button",{name:"Choose primary list"}).click();
  await page.getByRole("button",{name:/^Today$/}).click();
  await page.clock.setFixedTime(new Date(2026,11,9,12));
  await page.evaluate(()=>window.dispatchEvent(new Event("focus")));
  const today=pane.locator(".fjg-focus-group").filter({has:page.getByRole("heading",{name:"Today",level:3,exact:true})});
  await today.getByRole("button",{name:/^HR approval follow-up/}).waitFor();
  assert.equal(await objective.count(),1);
  assert.equal(await action.count(),1);
  assert.match(await objective.innerText(),/Past due 2026-12-07/);
  assert.match(await action.innerText(),/Past due/);
  const saved=await page.evaluate(()=>window.fixtureEvents.filter(e=>e.action==="plan"));
  assert.equal(saved.length,1);
  assert.equal(saved[0].due,"2026-12-07");
  await page.clock.setFixedTime(new Date());
  console.log(`Follow-up grouping, deadline, count, and resurfacing verified at ${width}px`);
}

async function checkUrgent(page,width,height,out) {
  await page.setViewportSize({width,height});
  await page.goto(url+"?urgent=1");
  await page.waitForFunction(() => document.body.dataset.fixtureReady === "true");
  const primary=page.locator(".fjg-focus-pane.is-pane-0");
  const card=primary.locator(".fjg-focus-urgent"), header=card.locator("summary");
  const rows=card.locator(".fjg-focus-urgent-row");
  const box=await card.boundingBox(), heading=await primary.getByRole("heading",{name:"Today",exact:true,level:2}).boundingBox();
  assert.ok(box.y < heading.y, "Urgent is above the primary list heading");
  assert.equal(await page.locator(".fjg-focus-urgent").count(),1);
  assert.ok(await header.evaluate(e=>e.parentElement.open));
  assert.match(await header.innerText(),/2 due today/);
  assert.match(await header.innerText(),/3 past due/);
  assert.equal(await rows.count(),3);
  assert.equal(await card.getByRole("region",{name:"Past due",exact:true}).getByRole("button").count(),1);
  const follow=card.getByRole("button",{name:"Open urgent objective Urgent waiting with a future follow-up"});
  const followLabel=follow.getByText(/^Follow up /);
  const dueLabel=follow.getByText(/^Due /);
  const color=label=>label.evaluate(e=>getComputedStyle(e).color);
  assert.equal(await color(followLabel),"rgb(36, 101, 207)","When is blue in the light theme");
  assert.equal(await color(dueLabel),"rgb(169, 50, 57)","overdue retains its red");
  await page.evaluate(()=>document.body.classList.replace("theme-light","theme-dark"));
  assert.equal(await color(followLabel),"rgb(141, 187, 255)","When uses the dark theme's brighter blue");
  assert.equal(await color(dueLabel),"rgb(255, 174, 174)","dark overdue retains its existing color");
  await page.evaluate(()=>document.body.classList.replace("theme-dark","theme-light"));
  assert.ok(await rows.evaluateAll(list=>list.every(e=>e.getBoundingClientRect().height>=44)));
  assert.ok(await card.evaluate(e=>e.scrollWidth<=e.clientWidth+1));
  if(out)await page.screenshot({path:resolve(out,"urgent-"+width+".png")});
  await header.click();
  assert.equal(await rows.first().isVisible(),false);
  await page.evaluate(()=>window.focusFixture.rerender());
  assert.equal(await header.evaluate(e=>e.parentElement.open),false);
  assert.match(await header.innerText(),/3 past due/);
  await header.click();
  await card.getByRole("button",{name:"View all 5"}).click();
  assert.equal(await rows.count(),5);
  assert.ok(!(await card.innerText()).includes("Urgent completed action"));
  const action=card.getByRole("button",{name:"Open objective Urgent delegated parent for action Urgent delegated action"});
  await action.click();
  const detail=page.getByRole("region",{name:"Selected objective"});
  await detail.getByRole("heading",{name:"Urgent delegated parent",exact:true}).waitFor();
  if(width>=690){
    const l=await primary.boundingBox(), r=await detail.boundingBox();
    assert.ok(l && r && r.x>=l.x+l.width-1,"Objective detail opens to the right");
  } else assert.equal(await primary.isVisible(),false);
  await detail.getByRole("button",{name:"Back to lists"}).click();
  assert.equal(await action.evaluate(e=>document.activeElement===e),true);
  await card.getByRole("button",{name:"Show fewer"}).click();
  assert.equal(await rows.count(),3);
  console.log(`Urgent layout passed at ${width}px`);
}

async function checkBulkDue(page,width,height) {
  await page.setViewportSize({width,height});
  await page.clock.setFixedTime(new Date(2026,11,15,12));
  await page.goto(url+"?urgent=1");
  const toolbar=page.locator(".fjg-focus-toolbar");
  const due=toolbar.getByRole("button",{name:"Bulk Due",exact:true});
  const when=toolbar.getByRole("button",{name:"Bulk When",exact:true});
  await due.waitFor();
  assert.ok(await toolbar.evaluate(e=>e.scrollWidth<=e.clientWidth+1),"Home toolbar does not overflow");
  assert.ok((await due.boundingBox()).width>=44,"Bulk Due remains a comfortable tap target");
  await due.click();
  const panel=page.getByRole("region",{name:"Bulk Due",exact:true});
  const card=page.locator(".fjg-focus-urgent");
  assert.ok(await panel.getByRole("button",{name:"Clear date",exact:true}).isDisabled());
  await card.getByRole("button",{name:/^Select objective Confirm advisor coverage for bulk Due$/}).click();
  await card.getByRole("button",{name:/^Select action Urgent delegated action for bulk Due$/}).click();
  assert.match(await panel.innerText(),/2 selected/);
  assert.ok(await panel.getByRole("button",{name:"Apply"}).isDisabled());
  await panel.getByLabel("New Due date").fill("2026-12-30");
  await panel.getByRole("button",{name:"Apply"}).click();
  await page.getByText("Updated Due for 2 items",{exact:true}).waitFor();
  assert.match(await card.locator("summary").innerText(),/0 due today/);
  const saved=await page.evaluate(()=>window.fixtureEvents.filter(e=>e.action==="bulk-date"));
  assert.equal(saved.length,2);
  assert.ok(saved.every(e=>e.field==="due" && e.day==="2026-12-30"));
  assert.equal(saved.find(e=>e.actionId==="same").scheduled,"2026-12-16");
  assert.ok(saved.every(e=>e.status!=="completed"));
  await page.getByRole("button",{name:"Undo",exact:true}).click();
  await page.waitForFunction(()=>window.fixtureEvents.filter(e=>e.action==="bulk-date").length===4);
  assert.match(await card.locator("summary").innerText(),/2 due today/);
  await due.click();
  await card.getByRole("button",{name:/^Select objective Confirm advisor coverage for bulk Due$/}).click();
  await when.click();
  const whenPanel=page.getByRole("region",{name:"Bulk When",exact:true});
  assert.match(await whenPanel.innerText(),/0 selected/);
  const whenClear=whenPanel.getByRole("button",{name:"Clear date",exact:true});
  assert.ok(await whenClear.isDisabled());
  await card.getByRole("button",{name:/^Select action Urgent delegated action for bulk When$/}).click();
  assert.ok(await whenClear.isEnabled());
  await whenClear.click();
  await page.getByText("Cleared When for 1 item",{exact:true}).waitFor();
  assert.match(await card.locator("summary").innerText(),/2 due today/);
  assert.deepEqual(await page.evaluate(()=>window.fixtureEvents.filter(e=>e.action==="bulk-date").at(-1)),
    {action:"bulk-date",field:"scheduled_for",actionId:"same",day:"",scheduled:"",due:"2026-12-15",status:"delegate"});
  await page.getByRole("button",{name:"Undo",exact:true}).click();
  await page.waitForFunction(()=>window.fixtureEvents.filter(e=>e.action==="bulk-date").length===6);
  await due.click();
  await card.getByRole("button",{name:/^Select objective Confirm advisor coverage for bulk Due$/}).click();
  await card.getByRole("button",{name:/^Select action Urgent delegated action for bulk Due$/}).click();
  const dueClear=panel.getByRole("button",{name:"Clear date",exact:true});
  const bounds=await dueClear.boundingBox();
  assert.ok(bounds && bounds.x>=0 && bounds.x+bounds.width<=width,"clear control fits the Home pane");
  await dueClear.click();
  await page.getByText("Cleared Due for 2 items",{exact:true}).waitFor();
  assert.match(await card.locator("summary").innerText(),/0 due today/);
  const cleared=await page.evaluate(()=>window.fixtureEvents.filter(e=>e.action==="bulk-date").slice(-2));
  assert.ok(cleared.every(e=>e.field==="due" && e.day==="" && e.due===""));
  assert.equal(cleared.find(e=>e.actionId==="same").scheduled,"2026-12-16");
  await page.getByRole("button",{name:"Undo",exact:true}).click();
  await page.waitForFunction(()=>window.fixtureEvents.filter(e=>e.action==="bulk-date").length===10);
  assert.match(await card.locator("summary").innerText(),/2 due today/);
  assert.ok(await card.getByRole("button",{name:"Open urgent objective Confirm advisor coverage"}).isVisible());
  console.log(`Bulk When / Due apply, clear, undo and mode switch passed at ${width}px`);
}

async function checkBulkStatus(page,width,height) {
  await page.setViewportSize({width,height});
  await page.clock.setFixedTime(new Date(2026,11,15,12));
  await page.goto(url+"?urgent=1");
  const toolbar=page.locator(".fjg-focus-toolbar");
  const status=toolbar.getByRole("button",{name:"Bulk Status",exact:true});
  await status.waitFor();
  assert.ok(await toolbar.evaluate(e=>e.scrollWidth<=e.clientWidth+1),"Home toolbar stays in bounds");
  assert.ok((await status.boundingBox()).width>=44,"Bulk Status keeps its tap target");
  await status.click();
  const panel=page.getByRole("region",{name:"Bulk Status",exact:true});
  const card=page.locator(".fjg-focus-urgent");
  await card.getByRole("button",{name:"Select objective Confirm advisor coverage for bulk Status",exact:true}).click();
  await card.getByRole("button",{name:"Select action Urgent delegated action for bulk Status",exact:true}).click();
  assert.match(await panel.innerText(),/2 selected/);
  assert.ok(await panel.getByRole("button",{name:"Apply"}).isDisabled());
  assert.equal(await panel.locator('option[value="archived"]').count(),0);
  await panel.getByLabel("New status").selectOption("completed");
  await panel.getByRole("button",{name:"Apply"}).click();
  await page.getByText("Updated status for 2 items",{exact:true}).waitFor();
  assert.match(await card.locator("summary").innerText(),/0 due today/);
  const saved=await page.evaluate(()=>window.fixtureEvents.filter(e=>e.action==="bulk-status"));
  assert.equal(saved.length,2);
  assert.ok(saved.every(e=>e.status==="completed"&&e.due==="2026-12-15"));
  assert.equal(saved.find(e=>e.actionId==="same").when,"2026-12-16");
  await page.getByRole("button",{name:"Undo",exact:true}).click();
  await page.waitForFunction(()=>window.fixtureEvents.filter(e=>e.action==="bulk-status").length===4);
  assert.match(await card.locator("summary").innerText(),/2 due today/);
  await status.click();
  await card.getByRole("button",{name:"Select objective Confirm advisor coverage for bulk Status",exact:true}).click();
  await toolbar.getByRole("button",{name:"Bulk Due",exact:true}).click();
  assert.match(await page.getByRole("region",{name:"Bulk Due",exact:true}).innerText(),/0 selected/);
  console.log(`Bulk Status apply/complete/undo and mode isolation passed at ${width}px`);
}
