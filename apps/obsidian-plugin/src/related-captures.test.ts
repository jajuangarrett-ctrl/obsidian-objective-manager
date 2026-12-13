import { beforeEach, expect, it, vi } from "vitest";
import type { App } from "obsidian";
import { captureActionLink, hasCaptureActionLink, renderRelatedCaptures } from "./related-captures";

const notices = vi.hoisted(() => vi.fn());
vi.mock("obsidian", () => ({ Notice: class { constructor(text: string) { notices(text); } } }));
class Node {
  open = false;
  disabled = false;
  isConnected = true;
  children: Node[] = [];
  actions: Record<string, () => unknown> = {};
  constructor(readonly text = "") {}
  createEl(_tag: string, opts?: { text?: string }) { const c = new Node(opts?.text); this.children.push(c); return c; }
  createDiv() { return this.createEl("div"); }
  createSpan(opts?: { text?: string }) { return this.createEl("span", opts); }
  addEventListener(event: string, listener: () => unknown) { this.actions[event] = listener; }
  empty() { this.children = []; }
  find(text: string): Node | undefined { return this.text === text ? this : this.children.map(child => child.find(text)).find(Boolean); }
}
const path = "Program/Example - Objective.md";
function fixture() {
  const parent = new Node(), open = vi.fn().mockResolvedValue(undefined);
  const query = vi.fn(() => ({ total: 1, entries: [{ sourcePath: "Source.md", line: 8, preview: "Capture preview", anchored: true, open }] }));
  const bridge = { objectiveCapturesV1: query };
  const registry = { getPlugin: vi.fn((): unknown => bridge) };
  return { parent, open, query, registry, app: { plugins: registry } as unknown as App };
}
beforeEach(() => notices.mockClear());
it("keeps reversed scope optional and does not query the index while collapsed", () => {
  const f = fixture();
  const d = renderRelatedCaptures(f.parent as unknown as HTMLElement, f.app, path) as unknown as Node;
  expect(d.open).toBe(false);
  expect(d.find("Related captures")).toBeDefined();
  expect(d.find("Capture preview")).toBeUndefined();
  expect(f.query).not.toHaveBeenCalled();
  d.open = true; d.actions.toggle();
  expect(f.query).toHaveBeenCalledWith(path);
  expect(d.find("Capture preview")).toBeDefined();
  d.open = false; d.actions.toggle();
  expect(d.find("Capture preview")).toBeUndefined();
  d.open = true; d.actions.toggle();
  expect(f.query).toHaveBeenCalledTimes(2);
});
it("opens an exact capture through its provider and blocks stale cards", async () => {
  const f = fixture(), opened = vi.fn(), verifyObjective = vi.fn(() => true);
  const d = renderRelatedCaptures(f.parent as unknown as HTMLElement, f.app, path, { initiallyOpen: true, verifyObjective, onOpenSource: opened }) as unknown as Node;
  await d.find("Open original bullet")!.actions.click();
  expect(f.open).toHaveBeenCalledTimes(1); expect(opened).toHaveBeenCalledTimes(1);
  verifyObjective.mockReturnValue(false);
  await d.find("Open original bullet")!.actions.click();
  expect(f.open).toHaveBeenCalledTimes(1);
  expect(notices).toHaveBeenCalledWith(expect.stringContaining("changed"));
});
it("shows no extra controls when the provider is missing or outdated", () => {
  const f = fixture();
  f.registry.getPlugin.mockReturnValue({});
  expect(renderRelatedCaptures(f.parent as unknown as HTMLElement, f.app, path)).toBeUndefined();
  expect(f.parent.children).toHaveLength(0);
});

it("only starts a draft on explicit request and rejects a stale objective", async () => {
  const f = fixture(), create = vi.fn(), valid = vi.fn(() => true);
  const source = { sourcePath: "Source.md", blockId: "original", title: "Pilot the form", validate: async () => true };
  f.query.mockImplementation(() => ({total:1,entries:[{sourcePath:"Source.md",line:8,preview:"Capture preview",anchored:true,open:f.open,actionSource:source}]}));
  const details = renderRelatedCaptures(f.parent as unknown as HTMLElement, f.app, path, { initiallyOpen:true, verifyObjective:valid, onCreateAction:create }) as unknown as Node;
  expect(create).not.toHaveBeenCalled();
  await details.find("Create action from capture")!.actions.click();
  expect(create).toHaveBeenCalledExactlyOnceWith(source);
  valid.mockReturnValue(false);
  await details.find("Create action from capture")!.actions.click();
  expect(create).toHaveBeenCalledTimes(1);
});

it("keeps the exact source and detects an existing link after note rename", () => {
  const source = { sourcePath: "A/Source.md", blockId:"fjg-stable-id", title:"Pilot the form", validate:async()=>true };
  expect(captureActionLink(source)).toBe("[[A/Source.md#^fjg-stable-id]]");
  expect(() => captureActionLink({...source, sourcePath:"A#new.md"})).toThrow();
  expect(hasCaptureActionLink("Notes\n[[B/Renamed#^fjg-stable-id|Original]]",source.blockId)).toBe(true);
  expect(hasCaptureActionLink("[[B/Renamed#^fjg-stable-id2]]",source.blockId)).toBe(false);
});
