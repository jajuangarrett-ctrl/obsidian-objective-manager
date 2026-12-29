import { objectiveFileShortcutHint, openObjectiveFilesFromGesture } from "./file-focus-integration";
import { renderRelatedCaptures } from "./related-captures";
import { renderActionWorkspaceButton, renderActionPeopleButton } from "./action-workspace-modal";
import { renderChecklistOrderButton } from "./action-checklist-order";
import { hiddenChecklistMessage, actionProgressLabel, renderActionProgress, renderChecklistVisibilityToggles, visibleChecklistActions } from "./action-checklist-visibility";
import { FocusHome } from "./focus-home";
import {watchLocalDate} from "./dashboard-date";
import { mountExpandedContent } from "./lazy-details";
import { renderObjectiveFilesDisclosure } from "./objective-file-review-ui";
import { isSelectionView, renderSelectionCheckbox, renderSelectionSummary } from "./objective-selection";
import { isConvertedOriginal } from "@fjg/task-core";
import { renderConversion } from "./conversion-ui";
import { renderObjectiveMoreMenu } from "./objective-more-menu";
import { ObjectiveWorkspaceContent } from "./objective-workspace-modal";
import { renderOverviewGroups } from "./overview-view";
import { filterAreaObjectives, NO_AREA, objectiveAreas } from "./area-model";
import { matchesPerson, personKey } from "./people-model";
import { ItemView, Notice, Platform, setIcon, TFolder, WorkspaceLeaf } from "obsidian";
import { statusLabel } from "@fjg/task-core";
import type { TaskStatus } from "@fjg/task-core";
import type FjgTaskManagerPlugin from "../main";
import { DashboardProjectPickerModal } from "./modals";
import {
  ALL_PROJECTS,
  DashboardMode,
  groupTasksForKanban,
  isDueOrOverdue,
  kanbanMoveTarget,
  matchesProject,
  mostRecentlyModifiedTasks,
  NO_PROJECT,
  OBJECTIVE_STATUS_CHOICES,
  projectSelectionAfterArchive,
  ProjectSummary,
  summarizeProjects,
  TASK_VIEWS,
  taskMatchesView,
  TaskViewKey
} from "./dashboard-model";
import type { IndexedTask } from "./workspace-service";
import { ConvertSubtasksModal, PromoteSubtaskModal, SubtaskEditModal, SubtaskVaultFileModal } from "./subtask-modals";
import { TaskFileModal } from "./modals";
import { eligibleForMove, filterHomeTasks, HomeScope, HomeSort, homeDisplayStatus, homeRowStatuses, matchesHomeScope, nextObjectiveAction } from "./home-model";
import { taskFolderClipboardPath } from "./task-folder-path";

import { TASK_DASHBOARD_VIEW } from "./dashboard-view-type";
export { TASK_DASHBOARD_VIEW } from "./dashboard-view-type";

let nextDashboardTabsId = 0;

export class TaskDashboardView extends ItemView {
  private mode: DashboardMode = "home";
  private readonly focusHome: FocusHome;
  private tabPosition = 0;
  private homeToolbarVisible = false;
  private readonly bulkActionsDisclosure = { expanded: false, renderIcon: (button: HTMLButtonElement) => setIcon(button, "panel-top") };
  private readonly tabsId = `fjg-dashboard-sections-${++nextDashboardTabsId}`;
  private homeScope: HomeScope = "open";
  private homeQuery = "";
  private overviewQuery = "";
  private readonly collapsedOverviewStatuses = new Set<TaskStatus>();
  private overviewSelected = "";
  private overviewListTop = 0;
  private overviewWorkspace?: ObjectiveWorkspaceContent;
  private overviewWorkspaceId = "";
  private overviewPanelTitle?: HTMLElement;

  async onClose(): Promise<void> { this.focusHome.dispose(); this.cancelSearchRender(); this.overviewWorkspace?.dispose(); this.stopDateWatch?.();this.stopDateWatch=undefined; }

  private toggleOverviewObjective(id: string): void {
    const closing = this.overviewSelected === id;
    const root = this.containerEl.children[1] as HTMLElement;
    if (Platform.isMobile && !this.overviewSelected) this.overviewListTop = root.scrollTop;
    this.overviewSelected = closing ? "" : id;
    this.render();
    if (!Platform.isMobile) return;
    root.scrollTop = closing ? this.overviewListTop : 0;
    if (closing) {
      const row = Array.from(root.querySelectorAll<HTMLElement>(".fjg-overview-row"))
        .find(candidate => candidate.dataset.taskId === id);
      (row?.querySelector<HTMLElement>(".fjg-overview-title") ?? root.querySelector<HTMLElement>(".fjg-overview-search"))
        ?.focus({ preventScroll: true });
    } else {
      root.querySelector<HTMLElement>(".fjg-overview-back")?.focus({ preventScroll: true });
    }
  }

  private areaPath = "";
  private areaQuery = "";
  private homeProject = "";
  private person = "";
  private readonly expandedPeople = new Set<string>();
  private homeStatus = "";
  private homeSort: HomeSort = "updated";
  private homeList = false;
  private moveQuery = "";
  private moveRoot = "";
  private readonly moveDestinations = new Map<string, string>();
  private readonly moveErrors = new Map<string, string>();
  private readonly movingTasks = new Set<string>();
  private readonly rowPositions = new Map<string, number>();
  private query = "";
  private projectQuery = "";
  private view: TaskViewKey = "do-first";
  private project = ALL_PROJECTS;
  private readonly expandedCaptureTasks = new Set<string>();
  private readonly expandedUpdateTasks = new Set<string>();
  private readonly expandedSubtasks = new Set<string>();

  constructor(leaf: WorkspaceLeaf, private readonly taskPlugin: FjgTaskManagerPlugin) {
    super(leaf);
    this.focusHome = new FocusHome(taskPlugin, () => this.render(), {
      controls: (parent, task, guard, reopen) => this.renderObjectiveControls(parent, task, { guard, reopen }),
      files: (parent, task, disclosure) => this.renderObjectiveFiles(parent, task, disclosure),
      actions: (parent, task) => this.renderSubtasks(parent, task, true),
      updates: (parent, task) => this.renderRecentUpdates(parent, task),
    });
  }

  getViewType(): string {
    return TASK_DASHBOARD_VIEW;
  }

  getDisplayText(): string {
    return "FJG Objective Manager";
  }

  getIcon(): string {
    return "list-checks";
  }

  private stopDateWatch?:()=>void;
  private searchRenderTimer: number | null = null;
  private pendingRender = false;

  onResize(): void {
    if (this.pendingRender && this.containerEl.isShown()) this.render();
    this.fitFocusViewport();
  }

  private fitFocusViewport(): void {
    const root = this.contentEl;
    const vv = root.ownerDocument.defaultView?.visualViewport;
    if (vv && this.mode === "home" && root.querySelector(".fjg-focus-home:is(.is-capturing,.is-searching)")) {
      root.style.setProperty("--focus-visible-height", `${Math.max(140, Math.floor(vv.height + vv.offsetTop - root.getBoundingClientRect().top))}px`);
    } else root.style.removeProperty("--focus-visible-height");
  }

  private cancelSearchRender(): void {
    if (this.searchRenderTimer !== null) window.clearTimeout(this.searchRenderTimer);
    this.searchRenderTimer = null;
  }

  private queueSearchRender(render: () => void): void {
    this.cancelSearchRender();
    this.searchRenderTimer = window.setTimeout(() => {
      this.searchRenderTimer = null;
      render();
    }, 120);
  }

  async onOpen(): Promise<void> {
    this.stopDateWatch?.();
    const doc=this.containerEl.ownerDocument;
    this.stopDateWatch=watchLocalDate(()=>this.render(),doc.defaultView||window,doc);
    const viewport=doc.defaultView?.visualViewport;
    if(viewport){
      const fit=()=>this.fitFocusViewport();
      viewport.addEventListener("resize",fit);
      viewport.addEventListener("scroll",fit);
      this.register(()=>{viewport.removeEventListener("resize",fit);viewport.removeEventListener("scroll",fit);});
    }
    this.view = this.taskPlugin.settings.dashboardDefault;
    const renderWhenVisible = () => {
      if (this.pendingRender && this.containerEl.isShown()) this.render();
    };
    this.registerEvent(this.app.workspace.on("active-leaf-change", renderWhenVisible));
    this.registerEvent(this.app.workspace.on("layout-change", renderWhenVisible));
    this.render();
  }

  /** Called by the plugin after a project has been successfully archived. */
  clearArchivedProjectSelection(projectName: string): boolean {
    const nextProject = projectSelectionAfterArchive(this.project, projectName);
    if (nextProject === this.project) return false;
    this.project = nextProject;
    return true;
  }

  render(): void {
    this.cancelSearchRender();
    if (!this.containerEl.isShown()) { this.pendingRender = true; return; }
    this.pendingRender = false;
    const root = this.containerEl.children[1] as HTMLElement;
    const top = root.scrollTop;
    const panelTop = root.querySelector<HTMLElement>(".fjg-overview-details")?.scrollTop ?? 0;
    const oldNavigation = root.querySelector<HTMLElement>(".fjg-dashboard-tabs");
    if (oldNavigation && !oldNavigation.hidden) this.tabPosition = oldNavigation.scrollLeft;
    root.querySelectorAll<HTMLElement>("[data-home-row]").forEach(row => this.rowPositions.set(row.dataset.homeRow!, row.scrollLeft));
    this.focusHome.snapshot(root);
    const focused = root.querySelector<HTMLInputElement | HTMLTextAreaElement>("input:focus, textarea:focus");
    const focusKey = focused?.dataset.focusKey;
    const caret = focused?.selectionStart;
    const caretEnd = focused?.selectionEnd;
    root.empty();
    root.addClass("fjg-task-dashboard");
    root.toggleClass("fjg-task-dashboard-focus", this.mode === "home");
    if (this.mode !== "home") root.style.removeProperty("--focus-visible-height");
    const allTasks = this.taskPlugin.workspaceService.list({ includeArchived: true });
    const mobileDetail = Platform.isMobile && this.mode === "overview" && this.overviewSelected
      ? allTasks.find(task => task.record.task_id === this.overviewSelected && !task.archived && task.record.status !== "archived")
      : undefined;
    if (mobileDetail) {
      this.renderOverviewDetails(root, mobileDetail, true);
      root.scrollTop = top;
      return;
    }

    if (this.mode !== "home") this.renderHeader(root);
    const tasks = this.taskPlugin.workspaceService.list();
    const projects = summarizeProjects(
      tasks.map((task) => task.record),
      this.taskPlugin.workspaceService.projectNames()
    );
    const navigation = this.renderSectionTabs(root, allTasks.filter(task => !task.archived).length);
    if (this.mode === "home") {
      navigation.hidden = !this.homeToolbarVisible;
      this.focusHome.render(root, allTasks, {
        expanded: this.homeToolbarVisible,
        controls: this.tabsId,
        toggle: () => {
          this.homeToolbarVisible = !this.homeToolbarVisible;
          if (!this.homeToolbarVisible) this.tabPosition = navigation.scrollLeft;
          navigation.hidden = !this.homeToolbarVisible;
          this.restoreSectionTabs(navigation);
          this.fitFocusViewport();
          return this.homeToolbarVisible;
        },
      });
      this.fitFocusViewport();
    } else if (this.mode === "all") {
      this.renderAll(root, allTasks);
    } else if (this.mode === "people") {
      this.renderPeople(root, allTasks);
    } else if (this.mode === "move") {
      this.renderMove(root, allTasks);
    } else if (this.mode === "overview") {
      this.renderOverview(root, allTasks.filter(task => !task.archived && task.record.status !== "archived"));
    } else if (this.mode === "area") {
      this.renderArea(root, allTasks);
    } else if (this.mode === "kanban") {
      this.renderKanban(root, allTasks.filter((task) => task.record.status !== "archived"));
    } else {
      this.renderTasks(root, allTasks, projects);
    }
    this.restoreSectionTabs(navigation);
    root.scrollTop = top;
    const details = root.querySelector<HTMLElement>(".fjg-overview-details");
    if (details) details.scrollTop = panelTop;
    if (focusKey && !root.contains(root.ownerDocument.activeElement)) { const input = Array.from(root.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input[data-focus-key], textarea[data-focus-key]")).find(e => e.dataset.focusKey === focusKey); input?.focus({preventScroll:true}); if (caret != null) input?.setSelectionRange(caret,caretEnd ?? caret); }
  }

  private renderHeader(root: HTMLElement): void {
    const header = root.createDiv({ cls: "fjg-task-header" });
    const titleWrap = header.createDiv();
    titleWrap.createEl("p", { text: "OBJECTIVE WORKSPACES", cls: "fjg-eyebrow" });
    titleWrap.createEl("h1", { text: "FJG Objective Manager" });
    const actions = header.createDiv({ cls: "fjg-header-actions" });
    const voiceButton = actions.createEl("button", { text: "Talk to Vault", cls: "fjg-live-trigger",
      attr: { "aria-label": "Talk to Vault with GPT-Live", title: "Ask about objectives and make updates by voice" } });
    const micIcon = voiceButton.createSpan();
    setIcon(micIcon, "mic");
    voiceButton.addEventListener("click", () => this.taskPlugin.openLiveVoice(() =>
      JSON.stringify({ mode: this.mode, view: this.view, project: this.project, search: this.query })));
    const createButton = actions.createEl("button", { text: "Capture objective", cls: "mod-cta" });
    createButton.addEventListener("click", () => this.taskPlugin.openQuickCaptureModal());
    actions.appendChild(voiceButton);
    const appView = actions.createEl("button", { text: "Objectives App View", cls: "fjg-open-app-view", attr: { type: "button", title: "Open the separate iOS-style Objectives workspace" } });
    appView.addEventListener("click", () => void this.taskPlugin.activateObjectivesAppView());
    const planner=actions.createEl("button",{text:"Weekly planner"});
    planner.addEventListener("click",()=>void this.taskPlugin.openWeeklyPlannerV1());
    const captureAction = actions.createEl("button", { text: "Capture action" });
    captureAction.addEventListener("click", () => new SubtaskEditModal(this.app, null, async (title, due, notes, status, parentId) => {
      if (!parentId) throw new Error("Choose a parent objective.");
      await this.taskPlugin.workspaceService.addSubtask(parentId, title, { due, notes, status });
      this.expandedSubtasks.add(parentId);
      this.render();
      new Notice("Action captured.");
    }, this.taskPlugin.workspaceService).open());
    const convert = actions.createEl("button", { text: "Convert objectives to actions" });
    convert.addEventListener("click", () => new ConvertSubtasksModal(this.app, this.taskPlugin.workspaceService, () => this.render()).open());
    const briefingButton = actions.createEl("button", {
      text: "Open objective briefing",
      attr: {
        title: "Refresh and open the Objective Manager briefing for Claudian",
        "aria-label": "Refresh and open Objective Manager briefing"
      }
    });
    briefingButton.addEventListener("click", () => void this.taskPlugin.openTaskBriefing());
    const refreshButton = actions.createEl("button", { text: "Refresh" });
    refreshButton.setAttribute("title", "Refresh objectives and regenerate the Objective Manager briefing");
    refreshButton.setAttribute("aria-label", "Refresh objectives and regenerate Objective Manager briefing");
    refreshButton.addEventListener("click", async () => {
      await this.taskPlugin.workspaceService.refresh();
      this.render();
    });
    const more = actions.createEl("details", { cls: "fjg-header-more" });
    more.createEl("summary", { text: "More actions" });
    const menu = more.createDiv({ cls: "fjg-header-more-menu" });
    for (const button of [captureAction, convert, briefingButton, refreshButton]) menu.appendChild(button);
  }

  private renderSectionTabs(root: HTMLElement, taskCount: number): HTMLElement {
    const tabs = root.createDiv({
      cls: "fjg-dashboard-tabs",
      attr: { id: this.tabsId, role: "tablist", "aria-label": "Objective Manager sections" }
    });
    this.sectionTab(tabs, "home", "Home", "house");
    this.sectionTab(tabs, "all", "All", "layout-list");
    this.sectionTab(tabs, "tasks", "Objectives", "list-checks");
    this.sectionTab(tabs, "overview", "Overview", "layout-grid", taskCount);
    this.sectionTab(tabs, "area", "Area", "folder-tree");
    this.sectionTab(tabs, "kanban", "Kanban", "columns-3", taskCount);
    this.sectionTab(tabs, "people", "People", "users");
    this.sectionTab(tabs, "move", "Move", "folder-input");
    return tabs;
  }

  private restoreSectionTabs(navigation: HTMLElement): void {
    if (navigation.hidden) return;
    const selectedTab = navigation.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!selectedTab) return;
    navigation.scrollLeft = this.tabPosition;
    const selected = selectedTab.getBoundingClientRect(), bounds = navigation.getBoundingClientRect();
    if (selected.right > bounds.right) navigation.scrollLeft += selected.right - bounds.right + 6;
    else if (selected.left < bounds.left) navigation.scrollLeft -= bounds.left - selected.left + 6;
    this.tabPosition = navigation.scrollLeft;
  }

  private sectionTab(
    parent: HTMLElement,
    mode: DashboardMode,
    label: string,
    icon: string,
    count?: number
  ): void {
    const button = parent.createEl("button", {
      cls: `fjg-dashboard-tab${this.mode === mode ? " is-active" : ""}`,
      attr: {
        role: "tab",
        "aria-selected": String(this.mode === mode)
      }
    });
    const iconEl = button.createSpan({ cls: "fjg-tab-icon" });
    setIcon(iconEl, icon);
    button.createSpan({ text: label });
    if (count !== undefined) button.createSpan({ text: String(count), cls: "fjg-tab-count" });
    button.addEventListener("click", () => {
      if (this.mode !== mode) this.homeToolbarVisible = false;
      this.mode = mode;
      this.render();
      const root = this.contentEl;
      root.querySelector<HTMLElement>(
        mode === "home" ? ".fjg-focus-sections-toggle" : '.fjg-dashboard-tab[aria-selected="true"]'
      )?.focus({ preventScroll: true });
    });
  }

  private renderAll(root: HTMLElement, tasks: IndexedTask[]): void {
    const heading=root.createDiv({cls:"fjg-section-heading"});
    heading.createEl("h2",{text:"All"});
    heading.createEl("p",{text:"Scan status, browse objectives, and open a workspace. Shift-click a card to browse its folder."});
    const scope=root.createDiv({cls:"fjg-home-scopes"});
    for(const [key,label] of [["open","All Open"],["completed","Completed"],["all","All objectives"]] as const){
      const button=scope.createEl("button",{text:`${label} ${tasks.filter(task=>matchesHomeScope(task.record,key)).length}`,attr:{"aria-pressed":String(this.homeScope===key)}});
      button.toggleClass("is-active",this.homeScope===key);button.addEventListener("click",()=>{this.homeScope=key;this.render();});
    }
    const filters=root.createDiv({cls:"fjg-home-filters"});
    const search=filters.createEl("input",{type:"search",placeholder:"Search every objective in this scope",attr:{"aria-label":"Search All objectives","data-focus-key":"home-search", autocapitalize: "none"}});search.value=this.homeQuery;search.addEventListener("input",()=>{this.homeQuery=search.value;this.queueSearchRender(renderResults);});
    const select=(label:string,choices:[string,string][],value:string,changed:(value:string)=>void)=>{const el=filters.createEl("select",{attr:{"aria-label":label}});for(const [key,name] of choices)el.createEl("option",{value:key,text:name});el.value=value;el.addEventListener("change",()=>{changed(el.value);this.render();});};
    select("Filter All by People",[["","All People"],["__none__","No People"],...this.taskPlugin.workspaceService.peopleNames().map(value=>[value,value] as [string,string])],this.person,value=>this.person=value);
    select("Filter All by status",[["","All statuses"],...OBJECTIVE_STATUS_CHOICES.map(value=>[value,statusLabel(value)] as [string,string])],this.homeStatus,value=>this.homeStatus=value);
    select("Sort All objectives",[["updated","Updated newest"],["due","Due first"]],this.homeSort,value=>this.homeSort=value as HomeSort);
    const clear=filters.createEl("button",{text:"Clear filters"});clear.addEventListener("click",()=>{this.homeQuery="";this.homeProject="";this.person="";this.homeStatus="";this.render();});
    const view=filters.createEl("button",{text:this.homeList?"Status rows":"All results list",attr:{"aria-pressed":String(this.homeList)}});view.addEventListener("click",()=>{this.homeList=!this.homeList;this.render();});
    const results = root.createDiv({ cls: "fjg-all-search-results" });
    const renderResults = () => {
      results.empty();
      const visible=filterHomeTasks(tasks,this.homeScope,this.homeQuery,this.homeProject,this.homeStatus,this.homeSort,this.person);
      results.createEl("p",{text:`${visible.length} matching / ${tasks.filter(task=>matchesHomeScope(task.record,this.homeScope)).length} in scope`,cls:"fjg-home-count",attr:{"aria-live":"polite"}});
      if(!visible.length){results.createDiv({cls:"fjg-empty",text:tasks.length?"No objectives match. Clear filters or choose another scope.":"No objectives yet. Capture an objective to get started."});return;}
      if(this.homeList){const list=results.createDiv({cls:"fjg-home-results"});for(const task of visible)this.renderTask(list,task,true);return;}
      const rows=results.createDiv({cls:"fjg-home-rows"});
      for(const status of homeRowStatuses(this.homeScope)){
        const matches=visible.filter(task=>homeDisplayStatus(task.record.status)===status);
        const total=tasks.filter(task=>matchesHomeScope(task.record,this.homeScope)&&homeDisplayStatus(task.record.status)===status).length;
        const section=rows.createEl("section",{cls:"fjg-home-status-row",attr:{"aria-label":`${statusLabel(status)} objectives`}});
        const label=section.createDiv({cls:"fjg-home-row-label"});label.createEl("h3",{text:statusLabel(status)});label.createEl("p",{text:`${matches.length} / ${total} objectives`});
        const strip=section.createDiv({cls:"fjg-home-row-cards",attr:{"data-home-row":status,"aria-label":`Browse ${statusLabel(status)} objectives`,tabindex:"0"}});
        const navigation=label.createDiv({cls:"fjg-home-row-navigation"});
        for(const [caption,direction] of [["Previous",-1],["Next",1]] as const){const button=navigation.createEl("button",{text:caption,attr:{"aria-label":`${caption} ${statusLabel(status)} objectives`}});button.disabled=!matches.length;button.addEventListener("click",()=>strip.scrollBy({left:direction*Math.max(330,strip.clientWidth-48),behavior:"smooth"}));}
        const all=label.createEl("button",{text:"View all"});all.addEventListener("click",()=>{this.homeStatus=status;this.homeList=true;this.render();});
        for(const task of matches)this.renderTask(strip,task,true);
        if(!matches.length)strip.createEl("p",{text:"No matches in this status.",cls:"fjg-empty"});
        strip.scrollLeft=this.rowPositions.get(status)||0;
        strip.addEventListener("scroll",()=>this.rowPositions.set(status,strip.scrollLeft));
      }
    };
    renderResults();
  }

  private moveRoots(): string[] { const settings=this.taskPlugin.settings;return [...new Set([settings.activeRoot,settings.inboxRoot,settings.projectRoot].filter(Boolean))]; }

  private renderPeople(root: HTMLElement, tasks: IndexedTask[]): void {
    root.createEl("h2",{text:"People"});
    root.createEl("p",{text:"Open objectives grouped by associated employee. Use People on an objective to choose staff and whether it appears on their agendas."});
    const open=tasks.filter(task=>!task.archived && !["completed","archived"].includes(task.record.status));
    for(const name of [...this.taskPlugin.workspaceService.peopleNames(),"__none__"]) {
      const matches=open.filter(task=>matchesPerson(task.record,name));
      const key = personKey(name);
      const label = name === "__none__" ? "No People" : name;
      const section = root.createEl("details", { cls: "fjg-people-group" });
      const summary = section.createEl("summary", {
        attr: { "aria-label": `${label}: ${matches.length} open objectives` }
      });
      summary.createSpan({ text: label, cls: "fjg-people-name" });
      summary.createSpan({ text: String(matches.length), cls: "fjg-people-count" });
      const content = section.createDiv({ cls: "fjg-people-objectives" });
      const renderContent = () => {
        content.empty();
        if (!section.open) return;
        for (const task of matches) this.renderTask(content, task);
        if (!matches.length) content.createEl("p", { text: "No open objectives." });
      };
      section.open = this.expandedPeople.has(key);
      renderContent();
      section.addEventListener("toggle", () => {
        if (!section.isConnected) return;
        if (section.open) this.expandedPeople.add(key);
        else this.expandedPeople.delete(key);
        renderContent();
      });
    }
  }

  private renderMove(root: HTMLElement, tasks: IndexedTask[]): void {
    const roots=this.moveRoots();
    const eligible=tasks.filter(task=>eligibleForMove(task,roots));
    const heading=root.createDiv({cls:"fjg-section-heading"});heading.createEl("h2",{text:"Move"});heading.createEl("p",{text:"File objectives from their original task roots. Choose a Program or Area destination, then move one objective and its owned contents."});
    const filters=root.createDiv({cls:"fjg-home-filters"});
    const search=filters.createEl("input",{type:"search",placeholder:"Search objective titles or source paths",attr:{"aria-label":"Search Move queue","data-focus-key":"move-search", autocapitalize: "none"}});search.value=this.moveQuery;search.addEventListener("input",()=>{this.moveQuery=search.value;this.queueSearchRender(renderResults);});
    const filter=filters.createEl("select",{attr:{"aria-label":"Filter Move queue by original root"}});filter.createEl("option",{value:"",text:"All original roots"});for(const path of roots)filter.createEl("option",{value:path,text:path});filter.value=this.moveRoot;filter.addEventListener("change",()=>{this.moveRoot=filter.value;this.render();});
    const refresh=filters.createEl("button",{text:"Refresh"});refresh.addEventListener("click",()=>{refresh.disabled=true;void this.taskPlugin.workspaceService.refresh().then(()=>this.render()).catch(error=>{new Notice(String(error));refresh.disabled=false;});});
    const results = root.createDiv({ cls: "fjg-move-search-results" });
    const renderResults = () => {
      results.empty();
      const matches=eligible.filter(task=>(!this.moveRoot||task.taskFile.path.startsWith(`${this.moveRoot}/`))&&`${task.record.title} ${task.taskFile.path}`.toLocaleLowerCase().includes(this.moveQuery.trim().toLocaleLowerCase()));
      results.createEl("p",{text:`${matches.length} matching / ${eligible.length} awaiting filing`,attr:{"aria-live":"polite"}});
      if(!matches.length){results.createDiv({cls:"fjg-empty",text:eligible.length?"No objectives match. Clear the search or choose another root.":"The Move queue is empty. New objectives in original task roots will appear here."});return;}
      const list=results.createDiv({cls:"fjg-move-list"});
      for(const task of matches){
        const id=task.record.task_id,busy=this.movingTasks.has(id);
        const row=list.createEl("article",{cls:"fjg-move-row",attr:{"data-task-id":id}});
        row.createEl("h3",{text:task.record.title});row.createEl("p",{text:statusLabel(task.record.status)});row.createEl("code",{text:task.taskFile.path,cls:"fjg-workspace-path"});
        const actions=row.createDiv({cls:"fjg-move-controls"});
        const picker=actions.createEl("button",{text:this.moveDestinations.get(id)||"Choose destination",attr:{"aria-label":`Choose destination for ${task.record.title}`}});picker.disabled=busy;
        picker.addEventListener("click",()=>new DashboardProjectPickerModal(this.app,this.moveDestinations.get(id)||"",this.taskPlugin.workspaceService.listRelocationDestinations().map(path=>({key:path,name:path})),destination=>{this.moveDestinations.set(id,destination);this.moveErrors.delete(id);this.render();}).open());
        const move=actions.createEl("button",{text:busy?"Moving…":"Move",cls:"mod-cta",attr:{"aria-label":`Move ${task.record.title}`}});move.disabled=busy||!this.moveDestinations.get(id);
        move.addEventListener("click",()=>void this.moveQueuedObjective(id,task.taskFile.path));
        if(this.moveErrors.has(id))row.createEl("p",{text:this.moveErrors.get(id),cls:"fjg-workspace-error",attr:{role:"alert"}});
      }
    };
    renderResults();
  }

  private async moveQueuedObjective(taskId: string, expectedPath: string): Promise<void> {
    if(this.movingTasks.has(taskId))return;
    const destination=this.moveDestinations.get(taskId);if(!destination)return;
    this.movingTasks.add(taskId);this.moveErrors.delete(taskId);this.render();
    try {
      const task=this.taskPlugin.workspaceService.getById(taskId);
      if(task.taskFile.path!==expectedPath||!eligibleForMove(task,this.moveRoots()))throw new Error("This objective changed location. Refresh the queue before moving it.");
      await this.taskPlugin.relocateTask(taskId,destination);
      this.moveDestinations.delete(taskId);
    } catch(error) { this.moveErrors.set(taskId,error instanceof Error?error.message:String(error)); }
    finally { this.movingTasks.delete(taskId);this.render(); }
  }

  private renderTasks(root: HTMLElement, tasks: IndexedTask[], projects: ProjectSummary[]): void {
    projects = projects.map((project) => project.key === NO_PROJECT ? { ...project, name: "No objective tag" } : project);
    const activeProject = projects.find((project) => project.key === this.project);
    const selectedRecords = tasks
      .filter((task) => matchesPerson(task.record, this.person))
      .filter((task) => this.view === "archived" || task.record.status !== "archived");
    const selectedName = this.project === NO_PROJECT ? "No objective tag" : this.project;
    if (this.project !== ALL_PROJECTS) this.renderActiveProject(root);

    const heading = root.createDiv({ cls: "fjg-section-heading" });
    const headingCopy = heading.createDiv();
    headingCopy.createEl("h2", {
      text: this.project === ALL_PROJECTS ? "Objective Views" : (activeProject?.name || selectedName)
    });
    headingCopy.createEl("p", {
      text: this.project !== ALL_PROJECTS
        ? `${selectedRecords.filter((task) => task.record.status !== "completed" && task.record.status !== "archived").length} open · ${selectedRecords.length} total`
        : "Choose a focus and keep the rest of the dashboard quiet."
    });

    const viewNav = root.createDiv({
      cls: "fjg-view-grid",
      attr: { "aria-label": "Objective views" }
    });
    const scopedTasks = tasks.filter((task) => matchesPerson(task.record, this.person));
    for (const definition of TASK_VIEWS) {
      const button = viewNav.createEl("button", {
        cls: `fjg-view-card${this.view === definition.key ? " is-active" : ""}`,
        attr: {
          "aria-pressed": String(this.view === definition.key),
          "data-view": definition.key
        }
      });
      const iconEl = button.createSpan({ cls: "fjg-view-icon" });
      setIcon(iconEl, definition.icon);
      const copy = button.createSpan({ cls: "fjg-view-copy" });
      copy.createSpan({ text: definition.label, cls: "fjg-view-label" });
      const viewTasks = definition.key === "recent"
        ? mostRecentlyModifiedTasks(scopedTasks
          .filter((task) => taskMatchesView(task.record, definition.key, undefined, task.statusAssigned, task.taskFile.path))
          .map((task) => ({
          ...task,
          modifiedAt: task.taskFile.stat.mtime
        })))
        : scopedTasks.filter((task) => taskMatchesView(task.record, definition.key, undefined, task.statusAssigned, task.taskFile.path));
      copy.createSpan({
        text: taskCountLabel(viewTasks.length),
        cls: "fjg-view-count"
      });
      button.addEventListener("click", () => {
        this.view = definition.key;
        this.render();
      });
    }

    const filters = root.createDiv({ cls: "fjg-task-filters" });
    const search = filters.createEl("input", {
      type: "search",
      placeholder: "Search the current view",
      attr: { "aria-label": "Search objectives in the current view", "data-focus-key": "task-search", autocapitalize: "none" }
    });
    search.value = this.query;
    search.addEventListener("input", () => {
      this.query = search.value;
      this.queueSearchRender(() => this.renderRows(root));
    });

    const peopleFilter=filters.createEl("select",{attr:{"aria-label":"Filter objectives by People"}});
    for(const [value,text] of [["","All People"],["__none__","No People"],...this.taskPlugin.workspaceService.peopleNames().map(name=>[name,name])])peopleFilter.createEl("option",{value,text});
    peopleFilter.value=this.person;peopleFilter.addEventListener("change",()=>{this.person=peopleFilter.value;this.render();});

    root.createDiv({
      cls: "fjg-task-rows",
      attr: {
        "data-fjg-task-rows": "true",
        "aria-live": "polite"
      }
    });
    this.renderRows(root);
  }

  private revealOverviewObjective(id: string): void {
    const task = this.taskPlugin.workspaceService.list({ includeArchived: true })
      .find(candidate => candidate.record.task_id === id);
    if (!task) { new Notice("This objective is no longer available. Refresh Overview and try again."); return; }
    this.mode = "tasks";
    this.project = ALL_PROJECTS;
    this.person = "";
    this.query = "";
    this.view = task.record.status === "inbox" && !task.statusAssigned ? "all-open" : task.record.status;
    this.render();
    const root = this.containerEl.children[1] as HTMLElement;
    const row = Array.from(root.querySelectorAll<HTMLElement>(".fjg-task-row"))
      .find(candidate => candidate.dataset.taskId === id);
    row?.scrollIntoView({ block: "center" });
    row?.querySelector<HTMLButtonElement>(".fjg-task-title")?.focus({ preventScroll: true });
  }

  private renderArea(root: HTMLElement, tasks: IndexedTask[]): void {
    const folders = this.app.vault.getAllLoadedFiles().filter(file => file instanceof TFolder).map(file => file.path);
    const areas = objectiveAreas(folders, tasks);
    if (this.areaPath && this.areaPath !== NO_AREA && !areas.some(area => area.path === this.areaPath)) this.areaPath = "";
    const heading = root.createDiv({ cls: "fjg-section-heading" });
    heading.createEl("h2", { text: "Area" });
    heading.createEl("p", { text: "Browse objectives by folders ending in Task or Tasks under Programs and Areas. New folders appear automatically. Objectives in 08 Tasks are Uncategorized." });
    const filters = root.createDiv({ cls: "fjg-home-filters" });
    const select = filters.createEl("select", { attr: { "aria-label": "Filter objectives by Area" } });
    const total = filterAreaObjectives(tasks, areas, "", "").length;
    select.createEl("option", { value: "", text: `All areas (${total})` });
    for (const area of areas) select.createEl("option", { value: area.path, text: `${area.label} (${area.count})` });
    select.createEl("option", { value: NO_AREA, text: `Uncategorized (${filterAreaObjectives(tasks, areas, NO_AREA, "").length})` });
    select.value = this.areaPath;
    select.addEventListener("change", () => { this.areaPath = select.value; this.render(); });
    const search = filters.createEl("input", { attr: { type: "search", placeholder: "Search objective names…", "aria-label": "Search Area objectives", "data-focus-key": "area-search", autocapitalize: "none" } });
    search.value = this.areaQuery;
    search.addEventListener("input", () => { this.areaQuery = search.value; this.queueSearchRender(renderResults); });
    const results = root.createDiv({ cls: "fjg-area-search-results" });
    const renderResults = () => {
      results.empty();
      const matches = filterAreaObjectives(tasks, areas, this.areaPath, this.areaQuery);
      results.createEl("p", { cls: "fjg-overview-summary", text: `${matches.length} objectives · ${areas.length} task folders`, attr: { "aria-live": "polite" } });
      if (!matches.length) {
        results.createDiv({ cls: "fjg-empty", text: "No objectives match this area and search. Choose another folder or clear the search." });
        return;
      }
      renderOverviewGroups(results, matches, {
        open: id => this.revealOverviewObjective(id),
        copyPath: id => void this.taskPlugin.copyTaskFolderPath(id),
        people: id => this.taskPlugin.openPeoplePicker(id),
        move: (id, status) => void this.moveKanbanTask(id, status)
      });
    };
    renderResults();
  }

  private renderOverview(root: HTMLElement, tasks: IndexedTask[]): void {
    const selected = tasks.find(task => task.record.task_id === this.overviewSelected);
    if (!selected) this.overviewSelected = "";
    const heading = root.createDiv({ cls: "fjg-section-heading" });
    heading.createEl("h2", { text: "Overview" });
    const search = root.createEl("input", { cls: "fjg-overview-search", attr: {
      type: "search", placeholder: "Search objective names…", "aria-label": "Search Overview objectives", "data-focus-key": "overview-search", autocapitalize: "none"
    } });
    search.value = this.overviewQuery;
    const summary = root.createEl("p", { cls: "fjg-overview-summary", attr: { "aria-live": "polite" } });
    const layout = root.createDiv({ cls: `fjg-overview-layout${selected ? " has-details" : ""}` });
    const board = layout.createDiv({ cls: "fjg-overview-board" });
    const renderResults = () => {
      const query = this.overviewQuery.trim().toLocaleLowerCase();
      const matches = tasks.filter(task => task.record.title.toLocaleLowerCase().includes(query));
      summary.textContent = `${matches.length} of ${tasks.length} objectives · Drag to change status, or use each objective’s menu.`;
      board.empty();
      renderOverviewGroups(board, matches, {
        open: id => this.toggleOverviewObjective(id),
        copyPath: id => void this.taskPlugin.copyTaskFolderPath(id),
        people: id => this.taskPlugin.openPeoplePicker(id),
        move: (id, status) => void this.moveKanbanTask(id, status)
      }, this.overviewSelected, query ? undefined : this.collapsedOverviewStatuses);
    };
    search.addEventListener("input", () => { this.overviewQuery = search.value; this.queueSearchRender(renderResults); });
    renderResults();
    if (selected) this.renderOverviewDetails(layout, selected, false);
    else {
      this.overviewWorkspace?.dispose(); this.overviewWorkspace = undefined; this.overviewWorkspaceId = "";
    }
  }

  private renderOverviewDetails(parent: HTMLElement, selected: IndexedTask, mobile: boolean): void {
    const panel = parent.createEl("aside", {
      cls: mobile ? "fjg-overview-mobile-details" : "fjg-overview-details",
      attr: { "aria-label": "Objective details", id: "fjg-overview-details" }
    });
    if (mobile) {
      const back = panel.createEl("button", {
        text: "Back to Overview", cls: "fjg-overview-back", attr: { type: "button" }
      });
      back.addEventListener("click", () => this.toggleOverviewObjective(selected.record.task_id));
    }
    const top = panel.createDiv({ cls: "fjg-overview-details-heading" });
    this.overviewPanelTitle = mobile ? top.createEl("h2", { text: selected.record.title }) : top.createEl("h3", { text: selected.record.title });
    if (!mobile) {
      const close = top.createEl("button", { text: "Close", attr: { type: "button", "aria-label": "Close objective details" } });
      close.addEventListener("click", () => this.toggleOverviewObjective(selected.record.task_id));
    }
    if (this.overviewWorkspaceId !== selected.record.task_id) {
      this.overviewWorkspace?.dispose();
      const content = createDiv({ cls: "fjg-overview-details-content" });
      this.overviewWorkspace = new ObjectiveWorkspaceContent(this.app, this.taskPlugin, selected.record.task_id, content,
        title => { if (this.overviewPanelTitle) this.overviewPanelTitle.textContent = title; }, false, false, mobile);
      this.overviewWorkspaceId = selected.record.task_id;
    }
    panel.appendChild(this.overviewWorkspace!.contentEl);
    this.overviewWorkspace!.refresh();
  }

  private renderKanban(root: HTMLElement, tasks: IndexedTask[]): void {
    const heading = root.createDiv({ cls: "fjg-section-heading fjg-kanban-heading" });
    const headingCopy = heading.createDiv();
    headingCopy.createEl("h2", { text: "Kanban" });
    headingCopy.createEl("p", {
      text: "Scan every objective by status. Drag cards between columns or use the status menu on a card."
    });
    heading.createSpan({
      text: taskCountLabel(tasks.filter(task => task.record.status !== "archived").length),
      cls: "fjg-kanban-total"
    });

    const board = root.createDiv({
      cls: "fjg-kanban-board",
      attr: { "aria-label": "Objectives grouped by status" }
    });
    for (const column of groupTasksForKanban(tasks)) {
      const section = board.createEl("section", {
        cls: `fjg-kanban-column is-${column.status}`,
        attr: {
          "aria-labelledby": `fjg-kanban-${column.status}`,
          "data-kanban-status": column.status
        }
      });
      const columnHeading = section.createDiv({ cls: "fjg-kanban-column-heading" });
      columnHeading.createEl("h3", {
        text: statusLabel(column.status),
        attr: { id: `fjg-kanban-${column.status}` }
      });
      columnHeading.createSpan({
        text: String(column.tasks.length),
        cls: "fjg-kanban-count",
        attr: { "aria-label": taskCountLabel(column.tasks.length) }
      });
      const cards = section.createDiv({ cls: "fjg-kanban-cards" });
      section.addEventListener("dragover", (event) => {
        event.preventDefault();
        if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
        section.addClass("is-drag-over");
      });
      section.addEventListener("dragleave", (event) => {
        if (!event.relatedTarget || !section.contains(event.relatedTarget as Node)) {
          section.removeClass("is-drag-over");
        }
      });
      section.addEventListener("drop", (event) => {
        event.preventDefault();
        section.removeClass("is-drag-over");
        const taskId = event.dataTransfer?.getData("application/x-fjg-task-id")
          || event.dataTransfer?.getData("text/plain")
          || "";
        void this.moveKanbanTask(taskId, column.status);
      });
      if (!column.tasks.length) {
        cards.createDiv({ text: "Drop objectives here", cls: "fjg-kanban-empty" });
        continue;
      }
      for (const task of column.tasks) this.renderKanbanCard(cards, task);
    }
  }

  private renderKanbanCard(parent: HTMLElement, task: IndexedTask): void {
    const card = parent.createEl("article", {
      cls: "fjg-kanban-card",
      attr: {
        draggable: "true",
        "data-task-id": task.record.task_id,
        "data-status": task.record.status
      }
    });
    card.addEventListener("dragstart", (event) => {
      if (!event.dataTransfer) return;
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("application/x-fjg-task-id", task.record.task_id);
      event.dataTransfer.setData("text/plain", task.record.task_id);
      card.addClass("is-dragging");
    });
    card.addEventListener("dragend", () => {
      card.removeClass("is-dragging");
      this.containerEl.querySelectorAll(".fjg-kanban-column.is-drag-over")
        .forEach((column) => column.removeClass("is-drag-over"));
    });

    const title = card.createEl("button", {
      text: task.record.title,
      cls: "fjg-kanban-card-title",
      attr: { type: "button" }
    });
    title.addEventListener("click", () => void this.taskPlugin.openTask(task.record.task_id));
    const meta = card.createDiv({ cls: "fjg-kanban-card-meta" });
    const peopleNames = task.record.people?.join(", ") || "Unassigned";
    const people = meta.createEl("button", {
      text: task.record.people?.length ? `People: ${peopleNames}` : "+ People",
      cls: "fjg-kanban-people",
      attr: {
        type: "button",
        "aria-label": `Assign People for ${task.record.title}. Current: ${peopleNames}`,
        "aria-haspopup": "dialog",
        title: `People: ${peopleNames}`
      }
    });
    people.addEventListener("click", () => this.taskPlugin.openPeoplePicker(task.record.task_id));
    if (task.record.due) {
      meta.createSpan({
        text: `Due ${task.record.due}`,
        cls: isDueOrOverdue(task.record) ? "is-overdue" : ""
      });
    }
    if (task.record.delegated_to) meta.createSpan({ text: task.record.delegated_to, cls: "is-delegated" });
    const latestUpdate = task.updates.find((update) => update.type !== "created");
    if (latestUpdate) card.createEl("p", { text: latestUpdate.text, cls: "fjg-kanban-card-update" });
    this.renderSubtasks(card, task);

    const fallback = card.createEl("label", { cls: "fjg-kanban-status-control" });
    fallback.createSpan({ text: "Status" });
    const status = fallback.createEl("select", {
      attr: { "aria-label": `Change status for ${task.record.title}` }
    });
    for (const value of OBJECTIVE_STATUS_CHOICES) {
      status.createEl("option", { text: statusLabel(value), value });
    }
    status.value = task.record.status;
    status.addEventListener("change", () => void this.moveKanbanTask(task.record.task_id, status.value));
  }

  private async moveKanbanTask(taskId: string, target: unknown): Promise<void> {
    const task = this.taskPlugin.workspaceService
      .list({ includeArchived: true })
      .find((candidate) => candidate.record.task_id === taskId);
    if (!task) return;
    const status = kanbanMoveTarget(task.record.status, target);
    if (!status) return;
    try {
      await this.taskPlugin.changeStatus(taskId, status);
      this.render();
    } catch (error) {
      new Notice(error instanceof Error ? error.message : String(error));
      this.render();
    }
  }

  private renderActiveProject(root: HTMLElement): void {
    const banner = root.createDiv({ cls: "fjg-active-project" });
    const back = banner.createEl("button", {
      cls: "fjg-back-button",
      attr: { "aria-label": "Back to all projects" }
    });
    const iconEl = back.createSpan();
    setIcon(iconEl, "arrow-left");
    back.createSpan({ text: "All objective tags" });
    back.addEventListener("click", () => {
      this.mode = "projects";
      this.render();
    });
  }

  private renderProjects(root: HTMLElement, projects: ProjectSummary[], _tasks: IndexedTask[]): void {
    const heading = root.createDiv({ cls: "fjg-section-heading fjg-project-heading" });
    const copy = heading.createDiv();
    copy.createEl("h2", { text: "Projects" });
    copy.createEl("p", {
      text: "Projects are gathered by tag across every Program and Area folder."
    });
    const namedProjectCount = projects.filter((project) => project.key !== NO_PROJECT).length;
    const totalOpen = projects.reduce((total, project) => total + project.openCount, 0);
    heading.createSpan({
      text: `${countLabel(namedProjectCount, "project")} · ${totalOpen} open ${totalOpen === 1 ? "task" : "tasks"}`,
      cls: "fjg-project-rollup"
    });

    const tools = root.createDiv({ cls: "fjg-project-tools" });
    const search = tools.createEl("input", {
      type: "search",
      placeholder: "Search objective tags",
      attr: { "aria-label": "Search objective tags", autocapitalize: "none" }
    });
    search.value = this.projectQuery;
    const listHeader = root.createDiv({
      cls: "fjg-project-list-header",
      attr: { "aria-hidden": "true" }
    });
    listHeader.createSpan({ text: "Project" });
    listHeader.createSpan({ text: "Open" });
    listHeader.createSpan({ text: "Total" });
    listHeader.createSpan({ text: "Actions" });
    const cards = root.createDiv({
      cls: "fjg-project-grid",
      attr: { "data-fjg-project-grid": "true", "aria-live": "polite" }
    });
    search.addEventListener("input", () => {
      this.projectQuery = search.value;
      this.renderProjectCards(cards, projects);
    });
    this.renderProjectCards(cards, projects);
  }

  private renderProjectCards(parent: HTMLElement, projects: ProjectSummary[]): void {
    parent.empty();
    const query = normalize(this.projectQuery);
    const visible = projects.filter((project) => !query || normalize(project.name).includes(query));
    if (!visible.length) {
      parent.createDiv({
        cls: "fjg-empty",
        text: projects.length ? "No objective tags match this search." : "Assign an objective tag to an objective to get started."
      });
      return;
    }
    for (const project of visible) {
      const card = parent.createEl("article", { cls: "fjg-project-card" });
      const button = card.createEl("button", {
        cls: "fjg-project-card-main",
        attr: {
          "aria-label": `${project.name}, ${project.openCount} open ${project.openCount === 1 ? "task" : "tasks"}, ${project.totalCount} total ${project.totalCount === 1 ? "task" : "tasks"}`
        }
      });
      const iconEl = button.createSpan({ cls: "fjg-project-icon" });
      setIcon(iconEl, project.key === NO_PROJECT ? "inbox" : "tag");
      const copy = button.createSpan({ cls: "fjg-project-copy" });
      copy.createSpan({ text: project.name, cls: "fjg-project-name" });
      const openCount = card.createSpan({
        text: String(project.openCount),
        cls: "fjg-project-open",
        attr: { "aria-label": `${project.openCount} open ${project.openCount === 1 ? "task" : "tasks"}` }
      });
      openCount.setAttribute("title", `${project.openCount} open ${project.openCount === 1 ? "task" : "tasks"}`);
      const total = card.createSpan({
        text: String(project.totalCount),
        cls: "fjg-project-total",
        attr: { "aria-label": `${project.totalCount} total ${project.totalCount === 1 ? "task" : "tasks"}` }
      });
      total.setAttribute("title", `${project.totalCount} total ${project.totalCount === 1 ? "task" : "tasks"}`);
      const actions = card.createDiv({ cls: "fjg-project-card-actions" });
      const openProject = (): void => {
        this.mode = "tasks";
        this.project = project.key;
        this.view = "all-open";
        this.query = "";
        this.render();
      };
      button.addEventListener("click", openProject);
      const open = actions.createEl("button", {
        cls: "fjg-project-open-button",
        attr: { type: "button", "aria-label": `Open project ${project.name}` }
      });
      open.createSpan({ text: "Open" });
      const chevron = open.createSpan({ cls: "fjg-project-chevron" });
      setIcon(chevron, "chevron-right");
      open.addEventListener("click", openProject);
    }
  }

  private renderRows(root: HTMLElement): void {
    const rows = root.querySelector<HTMLElement>("[data-fjg-task-rows]");
    if (!rows) return;
    rows.empty();
    const query = normalize(this.query);
    const scopedTasks = this.taskPlugin.workspaceService
      .list({ includeArchived: true })
      .filter((task) => matchesPerson(task.record, this.person));
    const viewTasks = this.view === "recent"
      ? mostRecentlyModifiedTasks(scopedTasks
        .filter((task) => taskMatchesView(task.record, this.view, undefined, task.statusAssigned, task.taskFile.path))
        .map((task) => ({
        ...task,
        modifiedAt: task.taskFile.stat.mtime
      })))
      : scopedTasks.filter((task) => taskMatchesView(task.record, this.view, undefined, task.statusAssigned, task.taskFile.path));
    const tasks = viewTasks.filter((task) => taskMatchesSearch(task, query));
    if(isSelectionView(this.view)) renderSelectionSummary(rows,tasks,this.taskPlugin.workspaceService.list({includeArchived:true}),this.view,this.taskPlugin.objectiveSelection,()=>this.taskPlugin.refreshDashboard(),undefined,()=>this.taskPlugin.createDeletePrompt(),this.bulkActionsDisclosure);
    if (!tasks.length) {
      rows.createDiv({ cls: "fjg-empty", text: "No objectives match this view." });
      return;
    }
    for (const task of tasks) this.renderTask(rows, task);
  }

  private renderTask(parent: HTMLElement, task: IndexedTask, compact = false): void {
    const row = parent.createDiv({
      cls: `fjg-task-row${compact ? " fjg-home-card" : ""}`,
      attr: { "data-status": task.record.status, "data-task-id": task.record.task_id }
    });
    const overview = row.createDiv({ cls: "fjg-task-overview" });
    if(this.mode==="tasks" && isSelectionView(this.view))renderSelectionCheckbox(overview,task,this.view,this.taskPlugin.objectiveSelection,()=>this.taskPlugin.refreshDashboard());
    const main = overview.createDiv({ cls: "fjg-task-main" });
    const title = main.createEl("button", { text: task.record.title, cls: "fjg-task-title" });
    title.addEventListener("click", event => {
      if (compact || event.shiftKey) this.taskPlugin.openObjectiveWorkspace(task.record.task_id, event.shiftKey);
      else void this.taskPlugin.openTask(task.record.task_id);
    });
    if (compact) row.addEventListener("click", event => {
      if ((event.target as HTMLElement).closest("button,input,select,details,summary,a")) return;
      this.taskPlugin.openObjectiveWorkspace(task.record.task_id, event.shiftKey);
    });
    const converted = isConvertedOriginal(task.record);
    renderConversion(main, task, this.taskPlugin);
    const meta = main.createDiv({ cls: "fjg-task-meta" });
    if (converted || task.record.status === "completed" || task.record.status === "archived") {
      meta.createSpan({
        text: converted ? "Converted" : statusLabel(task.record.status),
        cls: `fjg-status-badge is-${task.record.status}`
      });
      if (task.record.people?.length) meta.createSpan({ text: task.record.people.join(", "), cls: "fjg-task-static-meta" });
      if (task.record.due) {
        meta.createSpan({
          text: `Due ${task.record.due}`,
          cls: `fjg-task-static-meta${isDueOrOverdue(task.record) ? " is-overdue" : ""}`
        });
      }
      if (task.record.scheduled_for) {
        meta.createSpan({ text: `When ${task.record.scheduled_for}`, cls: "fjg-task-static-meta" });
      }
    } else {
      const status = meta.createEl("select", {
        cls: "fjg-task-meta-control fjg-task-status-select",
        attr: { "aria-label": `Status for ${task.record.title}` }
      });
      for (const value of OBJECTIVE_STATUS_CHOICES) {
        status.createEl("option", { text: statusLabel(value), value });
      }
      status.value = task.record.status;
      status.addEventListener("change", async () => {
        try {
          await this.taskPlugin.changeStatus(task.record.task_id, status.value);
          this.render();
        } catch (error) {
          new Notice(error instanceof Error ? error.message : String(error));
        }
      });
      {
      const project = meta.createEl("button", {
        cls: "fjg-task-meta-control fjg-task-project-picker-button",
        text: `People: ${(task.record.people||[]).join(", ")||"None"}${task.record.agenda_selected?" · On agendas":""}`,
        attr: { type: "button", "aria-label": `Choose People for ${task.record.title}` }
      });
      project.addEventListener("click", () => this.taskPlugin.openPeoplePicker(task.record.task_id));
      }
      const dueDate = meta.createEl("button", {
        cls: `fjg-task-meta-control fjg-task-due-date-button${task.record.due ? "" : " is-empty"}${isDueOrOverdue(task.record) ? " is-overdue" : ""}`,
        text: task.record.due ? `Due ${task.record.due}` : "Add due date",
        attr: {
          type: "button",
          "aria-label": task.record.due
            ? `Change due date for ${task.record.title}, currently ${task.record.due}`
            : `Add a due date to ${task.record.title}`
        }
      });
      dueDate.addEventListener("click", () => this.taskPlugin.openTaskDueDateModal(task.record.task_id));
      const when = task.record.scheduled_for;
      const whenDate = meta.createEl("button", {
        cls: `fjg-task-meta-control fjg-task-when-date-button${when ? "" : " is-empty"}`,
        text: when ? `When ${when}` : "Set When",
        attr: {
          type: "button",
          "aria-label": when
            ? `Change When date for ${task.record.title}, currently ${when}`
            : `Set When date for ${task.record.title}`
        }
      });
      whenDate.addEventListener("click", () => this.taskPlugin.openTaskWhenDateModal(task.record.task_id));
    }
    if (task.record.delegated_to) {
      meta.createSpan({ text: `Delegated to ${task.record.delegated_to}`, cls: "fjg-task-static-meta" });
    }

    if (converted) main.createEl("p", { text: "Work continues in the linked action", cls: "fjg-task-conversion-note" });
    this.renderObjectiveControls(overview, task);
    if (compact) {
      const summary = row.createEl("button", { cls: "fjg-home-action-summary", text: task.record.subtasks.length
        ? `Actions · ${task.record.subtasks.filter(sub => sub.completed).length} of ${task.record.subtasks.length} complete` : "Actions · Add your first step" });
      summary.addEventListener("click", () => this.taskPlugin.openObjectiveWorkspace(task.record.task_id, false, true));
      row.createEl("p", { cls: "fjg-home-next-action", text: nextObjectiveAction(task.record) });
      if (!task.archived) { const add = row.createEl("button", { text: "Add action", attr: { "aria-label": `Add action to ${task.record.title}` } }); add.addEventListener("click", () => this.taskPlugin.openObjectiveActionModal(task.record.task_id)); }
      return;
    }
    this.renderObjectiveFiles(row, task);
    this.renderSubtasks(row, task);
    const id = task.record.task_id, path = task.taskFile.path;
    renderRelatedCaptures(row, this.app, path, {
      initiallyOpen: this.expandedCaptureTasks.has(id),
      onToggle: (open) => { if (open) this.expandedCaptureTasks.add(id); else this.expandedCaptureTasks.delete(id); },
      onCreateAction: task.archived || task.record.status === "completed" ? undefined : (source) => this.taskPlugin.createActionFromCaptureV1(path, source),
      verifyObjective: () => { try { return this.taskPlugin.workspaceService.getById(id).taskFile.path === path; } catch { return false; } },
    });
    this.renderRecentUpdates(row, task);
  }

  private renderObjectiveControls(parent: HTMLElement, task: IndexedTask, home?: { guard: () => void; reopen: () => void }): void {
    const id = task.record.task_id;
    const converted = isConvertedOriginal(task.record);
    const controls = parent.createDiv({ cls: "fjg-task-controls" });
    const invoke = (action: () => void | Promise<void>) => () => {
      try {
        home?.guard();
        void Promise.resolve(action()).catch(error => new Notice(error instanceof Error ? error.message : String(error)));
      } catch (error) {
        new Notice(error instanceof Error ? error.message : String(error));
      }
    };
    // Finder remains available on desktop, but isn't an actionable shortcut on iOS.
    if (!home || Platform.isDesktopApp) {
      const folder = controls.createEl("button", {
        cls: "fjg-task-folder-button",
        attr: { type: "button", "aria-label": `Open objective Files folder in Finder for ${task.record.title}` }
      });
      const folderIcon = folder.createSpan();
      setIcon(folderIcon, "folder-open");
      folder.createSpan({ text: "Folder" });
      folder.addEventListener("click", invoke(() => this.taskPlugin.openTaskFileLocation(id)));
    }
    const fileFocusLocation = controls.createEl("button", {
      text: "Show in file",
      cls: "fjg-task-file-focus-button",
      attr: {
        type: "button",
        "aria-label": `Browse the objective Files folder for ${task.record.title}`,
        title: objectiveFileShortcutHint
      }
    });
    fileFocusLocation.addEventListener("click", (event) =>
      invoke(() => openObjectiveFilesFromGesture(this.taskPlugin, id, event))());
    const copyPath = controls.createEl("button", {
      cls: "fjg-task-copy-path-button",
      attr: { type: "button", "aria-label": `Copy the objective attachment folder path for ${task.record.title}` }
    });
    const copyPathIcon = copyPath.createSpan();
    setIcon(copyPathIcon, "copy");
    copyPath.createSpan({ text: "Copy" });
    copyPath.addEventListener("click", invoke(() => this.taskPlugin.copyTaskFolderPath(id)));
    if (!converted && (task.record.status === "completed" || task.record.status === "archived")) {
      const reopen = controls.createEl("button", {
        text: "Reopen",
        cls: "mod-cta",
        attr: { type: "button", "aria-label": `Reopen ${task.record.title} to its previous status` }
      });
      reopen.addEventListener("click", invoke(home?.reopen ?? (async () => {
        await this.taskPlugin.changeStatus(id, "restore");
        this.render();
      })));
    } else if (!converted) {
      const update = controls.createEl("button", {
        text: "Update",
        cls: "mod-cta fjg-task-update-button",
        attr: { type: "button", "aria-label": `Add an update to ${task.record.title}` }
      });
      update.addEventListener("click", invoke(() => this.taskPlugin.openUpdateModal(id, home ? { appView: true } : undefined)));
    }
    renderObjectiveMoreMenu(controls, task.record.title, {
      rename: invoke(() => this.taskPlugin.openRenameTaskModal(id)),
      move: invoke(() => this.taskPlugin.openTaskRelocationModal(id)),
      addFile: invoke(() => this.taskPlugin.openTaskFileModal(id)),
      convert: invoke(() => new ConvertSubtasksModal(this.app, this.taskPlugin.workspaceService, () => this.render(), id).open()),
      complete: converted || task.record.status === "completed" || task.record.status === "archived" ? undefined : invoke(() => this.taskPlugin.openArchiveTaskModal(id)),
      remove: invoke(() => this.taskPlugin.openDeleteObjectiveModal(id)),
      openNote: home && invoke(() => this.taskPlugin.openTask(id)),
      openFiles: home && invoke(() => this.taskPlugin.openObjectiveWorkspace(id, true)),
    });
  }

  private renderObjectiveFiles(parent: HTMLElement, task: IndexedTask, disclosure?: { initiallyOpen: boolean; onToggle: (open: boolean) => void }): void {
    const files = this.taskPlugin.workspaceService.objectiveFiles(task.record.task_id);
    const taskId = task.record.task_id;
    const observedPath = task.taskFile.path;
    renderObjectiveFilesDisclosure(parent, {
      ...disclosure,
      count: files.length,
      openChat: () => this.taskPlugin.openObjectiveChat(taskId, observedPath),
      openReview: (mode) => this.taskPlugin.openObjectiveFileReview(taskId, observedPath, mode),
    }, (section) => {
      if (!files.length) {
        section.createEl("p", { cls: "fjg-objective-files-empty", text: "No related files yet." });
        return;
      }
      const list = section.createDiv({ cls: "fjg-objective-file-list" });
      for (const related of files) {
        const open = list.createEl("button", {
          cls: "fjg-objective-file-button",
          attr: { type: "button", title: related.file.path, "aria-label": `Open ${related.file.name}` }
        });
        const icon = open.createSpan({ cls: "fjg-objective-file-icon" });
        setIcon(icon, related.kind === "image" ? "image" : "file");
        open.createSpan({ text: related.file.name });
        open.addEventListener("click", () => void this.app.workspace.getLeaf("tab").openFile(related.file));
      }
    });
  }

  private renderSubtasks(parent: HTMLElement, task: IndexedTask, inHome = false): void {
    const service = this.taskPlugin.workspaceService;
    const taskId = task.record.task_id;
    const subs = task.record.subtasks;
    const section = parent.createEl("details", { cls: inHome ? "fjg-subtasks fjg-focus-subtasks" : "fjg-subtasks" });
    const expansionKey = inHome ? "home:" + taskId : taskId;
    section.open = this.expandedSubtasks.has(expansionKey);
    section.addEventListener("toggle", () => {
      if (!section.isConnected && inHome) return;
      if (section.open) this.expandedSubtasks.add(expansionKey);
      else this.expandedSubtasks.delete(expansionKey);
    });
    const completed = subs.filter(sub => sub.completed).length;
    const summary = section.createEl("summary", { text: inHome ? "Manage actions" : subs.length ? actionProgressLabel(completed, subs.length) : "Actions · Add your first step" });
    if (subs.length && !inHome) renderActionProgress(summary, completed, subs.length);
    mountExpandedContent(section, () => {
      const canEdit = !task.archived && (!inHome || task.record.status !== "completed");
      const run = async (action: () => Promise<unknown>) => { try { await action(); this.render(); } catch (error) { new Notice(String(error), 8000); } };
      if (subs.length) renderChecklistVisibilityToggles(section, this.taskPlugin);
      const visible = visibleChecklistActions(subs, this.taskPlugin.settings);
      renderChecklistOrderButton(section, task, visible.filter(action => action.status !== "archived"), this.taskPlugin);
      if (subs.length && !visible.length) section.createEl("p", { text: hiddenChecklistMessage(subs), cls: "fjg-checklist-empty" });
      for (const sub of visible) {
        const index = subs.indexOf(sub);
        const item = section.createDiv({ cls: "fjg-subtask-item" });
        const line = item.createDiv({ cls: "fjg-subtask-line" });
        const check = line.createEl("input", { type: "checkbox", attr: { "aria-label": `Complete action ${sub.title}` } });
        check.checked = sub.completed; check.disabled = !canEdit;
        check.addEventListener("change", () => void run(() => service.updateSubtask(taskId, sub.id, { status: check.checked ? "completed" : "do-soon" })));
        line.createSpan({ text: sub.title, cls: sub.completed ? "fjg-subtask-done" : "fjg-subtask-title" });
        line.createSpan({ text: statusLabel(sub.status), cls: "fjg-task-static-meta" });
        renderActionPeopleButton(line,task,sub,this.taskPlugin,()=>this.render());
        if (sub.due) line.createSpan({ text: `Due ${sub.due}`, cls: "fjg-task-static-meta" });
        const copy = line.createEl("button", { text: "Copy path", attr: { "aria-label": `Copy action folder path for ${sub.title}` } });
        copy.addEventListener("click", () => void run(async () => { await navigator.clipboard.writeText(taskFolderClipboardPath(await service.ensureSubtaskFolder(taskId, sub.id))); new Notice("Action folder path copied."); }));
        renderActionWorkspaceButton(line, task, sub, this.taskPlugin);
        if (canEdit) {
          for (const direction of ["up", "down"] as const) {
            const move = line.createEl("button", { text: direction === "up" ? "↑ Move up" : "↓ Move down", cls: "fjg-action-move",
              attr: { "aria-label": `Move action ${sub.title} ${direction}` } });
            move.disabled = direction === "up" ? index === 0 : index === subs.length - 1;
            move.addEventListener("click", () => {
              section.querySelectorAll<HTMLButtonElement>(".fjg-action-move").forEach((button) => { button.disabled = true; });
              this.expandedSubtasks.add(expansionKey);
              void run(() => service.moveSubtask(taskId, sub.id, direction)).finally(() => this.render());
            });
          }
          const edit = line.createEl("button", { text: "Edit" });
          edit.addEventListener("click", () => new SubtaskEditModal(this.app, sub, async (title, due, notes, status) => { await service.updateSubtask(taskId, sub.id, { title, due, notes, status }); this.render(); }).open());
          const attach = line.createEl("button", { text: "Attach file", attr: { "aria-label": `Attach file to action ${sub.title}` } });
          attach.addEventListener("click", () => new TaskFileModal(this.app, sub.title,
            async (title, body) => { const file = await service.addSubtaskNote(taskId, sub.id, title, body); this.render(); await this.app.workspace.getLeaf("tab").openFile(file); },
            async (files) => { await service.importSubtaskFiles(taskId, sub.id, files); this.render(); }, "action").open());
          const existing = line.createEl("button", { text: "From vault" });
          existing.addEventListener("click", () => new SubtaskVaultFileModal(this.app, async (file) => { await service.copyVaultFileToSubtask(taskId, sub.id, file); this.render(); }).open());
          const promote = line.createEl("button", { text: "Promote" });
          promote.addEventListener("click", () => new PromoteSubtaskModal(this.app, sub.title, async () => { await service.promoteSubtask(taskId, sub.id); this.render(); }).open());
        }
        // Keep preserved notes in Edit/promotion, not in the compact Action display.
        let files;
        try { files = service.subtaskFiles(taskId, sub.id); } catch (error) { item.createEl("p", { text: String(error) }); continue; }
        const attachments = item.createEl("details");
        attachments.createEl("summary", { text: `Files · ${files.length}` });
        mountExpandedContent(attachments, () => { for (const file of files) {
          const link = attachments.createEl("button", { text: file.name, attr: { title: file.path } });
          link.addEventListener("click", () => void this.app.workspace.getLeaf("tab").openFile(file));
        } });
        if (sub.history) {
          const history = item.createEl("details"); history.createEl("summary", { text: "Preserved update history" });
          history.createEl("pre", { text: sub.history, cls: "fjg-subtask-notes" });
        }
      }
      if (canEdit && !inHome) {
        const add = section.createEl("button", { text: "+ Add action" });
        add.addEventListener("click", () => new SubtaskEditModal(this.app, null, async (title, due, notes, status) => {
          await service.addSubtask(taskId, title, { due, notes, status });
          this.expandedSubtasks.add(taskId); this.render();
        }).open());
      }
    });
  }

  private renderRecentUpdates(parent: HTMLElement, task: IndexedTask): void {
    const updates = task.updates
      .filter((update) => update.type !== "created");
    if (!updates.length) return;
    const expanded = this.expandedUpdateTasks.has(task.record.task_id);
    const section = parent.createDiv({
      cls: `fjg-recent-updates${expanded ? " is-expanded" : ""}`,
      attr: { "aria-live": "polite" }
    });
    const heading = section.createDiv({ cls: "fjg-recent-updates-heading" });
    const headingTitle = heading.createDiv({ cls: "fjg-recent-updates-title" });
    headingTitle.createEl("h3", { text: "Recent updates" });
    headingTitle.createSpan({
      text: String(updates.length),
      cls: "fjg-recent-updates-count",
      attr: { "aria-label": `${updates.length} objective ${updates.length === 1 ? "update" : "updates"}` }
    });
    const actions = heading.createDiv({ cls: "fjg-recent-updates-actions" });
    if (updates.length > 1) {
      const toggle = actions.createEl("button", {
        text: expanded ? "Collapse" : "Expand",
        attr: {
          type: "button",
          "aria-expanded": String(expanded),
          "aria-label": `${expanded ? "Collapse" : "Expand"} update history for ${task.record.title}`
        }
      });
      toggle.addEventListener("click", () => {
        if (expanded) this.expandedUpdateTasks.delete(task.record.task_id);
        else this.expandedUpdateTasks.add(task.record.task_id);
        this.render();
      });
    }
    const openLog = actions.createEl("button", {
      text: task.updatesFile ? "View all" : "No update log",
      attr: {
        type: "button",
        "aria-label": `Open all updates for ${task.record.title}`
      }
    });
    openLog.disabled = !task.updatesFile;
    openLog.addEventListener("click", () => this.taskPlugin.openTaskUpdates(task.record.task_id));

    const list = section.createDiv({ cls: "fjg-update-preview-list" });
    for (const update of expanded ? updates : updates.slice(0, 1)) {
      const card = list.createEl("button", {
        cls: "fjg-update-preview",
        attr: {
          type: "button",
          "aria-label": `Open objective ${task.record.title}`
        }
      });
      card.createSpan({
        text: updateMeta(update.timestamp, update.actor),
        cls: "fjg-update-preview-meta"
      });
      card.createSpan({
        text: update.text,
        cls: "fjg-update-preview-text"
      });
      card.addEventListener("click", () => void this.taskPlugin.openTask(task.record.task_id));
    }
  }
}

function taskMatchesSearch(task: IndexedTask, query: string): boolean {
  if (!query) return true;
  return normalize([
    task.record.title,
    task.record.task_id,
    task.record.project,
    task.record.delegated_to,
    task.record.status,
    ...task.record.subtasks.map((sub) => `${sub.title} ${sub.notes}`)
  ].join(" ")).includes(query);
}

function normalize(value: string): string {
  return value.toLowerCase().replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim();
}

function taskCountLabel(count: number): string {
  return countLabel(count, "objective");
}

function countLabel(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

function updateMeta(timestamp: string, actor: string): string {
  const dateMatch = timestamp.match(/^(\d{4})-(\d{2})-(\d{2})/);
  const date = dateMatch
    ? new Date(Number(dateMatch[1]), Number(dateMatch[2]) - 1, Number(dateMatch[3]))
    : null;
  const formatted = date && !Number.isNaN(date.getTime())
    ? new Intl.DateTimeFormat("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric"
    }).format(date)
    : timestamp;
  return actor ? `${formatted} · ${actor}` : formatted;
}
