import { describe, expect, it, vi } from "vitest";
import { ObjectiveAiUpdateService } from "./objective-ai-update";
import type { ReviewTarget, ReviewWorkspace } from "./objective-file-review";

const target: ReviewTarget = { id: "test_1", observedPath: "Test/task.md" };
function fixture() {
  const files = new Map([["Older.md", "Old message: requested a room."], ["New.md", "New message: room booked for Friday."],
    ["Sensitive.pdf", "%PDF-test"], ["Subtasks/Nested/Private.md", "Not objective evidence"]]);
  const encode = (text: string) => new TextEncoder().encode(text).buffer as ArrayBuffer;
  let state: string | null = null;
  const workspace: ReviewWorkspace = {
    snapshot: async () => ({ title: "Fixture", scopeKey: "fixture", files: Array.from(files, ([relativePath, text]) =>
      ({ relativePath, extension: relativePath.split(".").at(-1)!, size: encode(text).byteLength, revision: text })) }),
    readSource: async (_target, file) => encode(files.get(file.relativePath)!),
    load: async () => state,
    save: async (_target, expected, next) => { if (expected !== state) throw Error("stale"); state = next; },
  };
  const apiResponse = (items: unknown[]) => new Response(JSON.stringify({
    status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify({ items }) }] }],
  }));
  const transport = vi.fn(async (_url: string, _request: RequestInit) =>
    apiResponse([{ section: "Progress", text: "The room is booked for Friday.", sources: [1] }]));
  const service = () => new ObjectiveAiUpdateService(workspace, () => "fixture-only", transport);
  return { files, service, transport, apiResponse, workspace };
}

describe("incremental objective update", () => {
  it("sends only checked files, keeps a draft after reopen, and reviews only new or changed bytes next time", async () => {
    const { files, service, transport } = fixture();
    const first = service();
    const preview = await first.prepare(target);
    expect(preview.files.map(f => f.path).sort()).toEqual(["New.md", "Older.md"]);
    expect(preview.skipped).toEqual(["Sensitive.pdf (not supported)"]);
    expect(transport).not.toHaveBeenCalled();
    const draft = await first.run(preview, [preview.files.find(f => f.path === "New.md")!.digest]);
    expect(draft?.notes).toContain("The room is booked for Friday.");
    const request = JSON.parse(String(transport.mock.calls[0][1].body));
    expect(request.store).toBe(false);
    expect(JSON.parse(request.input)).toEqual([{ source: 1, file: "New.md", text: files.get("New.md") }]);
    const reopened = service();
    expect((await reopened.prepare(target)).draft).toEqual(draft);
    const save = vi.fn(async () => {});
    await reopened.finish(target, draft!.id, save);
    expect(save).toHaveBeenCalledWith(draft);
    files.set("Copy.md", files.get("New.md")!);
    files.set("Latest.md", "Friday invitation sent.");
    const next = await reopened.prepare(target);
    expect(next.files.map(f => f.path).sort()).toEqual(["Latest.md", "Older.md"]);
    expect(next.alreadyReviewed).toBe(2);
    files.set("New.md", "Correction: room changed.");
    expect((await reopened.prepare(target)).files.some(f => f.path === "New.md")).toBe(true);
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it("does not submit a stale selection or mark failed or uncited responses reviewed", async () => {
    const { files, service, transport, apiResponse } = fixture(), flow = service();
    const preview = await flow.prepare(target);
    files.set("New.md", "Changed after file approval.");
    await expect(flow.run(preview, [preview.files[0].digest])).rejects.toThrow(/changed/);
    expect(transport).not.toHaveBeenCalled();
    const next = await flow.prepare(target);
    transport.mockResolvedValueOnce(new Response("", { status: 429 }));
    await expect(flow.run(next, [next.files[0].digest])).rejects.toThrow(/quota/);
    const invalid = await flow.prepare(target);
    transport.mockResolvedValueOnce(apiResponse([{ section: "Progress", text: "Wrong citation", sources: [9] }]));
    await expect(flow.run(invalid, [invalid.files[0].digest])).rejects.toThrow(/source-backed/);
    expect((await flow.prepare(target)).alreadyReviewed).toBe(0);
  });

  it("remembers no-news sources, preserves a failed save's draft, and supports discarding without reupload", async () => {
    const { service, transport, apiResponse } = fixture(), flow = service();
    const preview = await flow.prepare(target);
    transport.mockResolvedValueOnce(apiResponse([]));
    expect(await flow.run(preview, [preview.files[0].digest])).toBeNull();
    const next = await flow.prepare(target);
    expect(next.alreadyReviewed).toBe(1);
    const draft = await flow.run(next, [next.files[0].digest]);
    await expect(flow.finish(target, draft!.id, async () => { throw Error("Not saved"); })).rejects.toThrow("Not saved");
    expect((await service().prepare(target)).draft).toEqual(draft);
    await flow.finish(target, draft!.id);
    expect((await flow.prepare(target)).files).toEqual([]);
    expect(transport).toHaveBeenCalledTimes(2);
  });
});
