import { describe, expect, it } from "vitest";
import { normalizeFindBackend } from "./live-answer";

describe("Talk to Vault Find defaults migration", () => {
  it.each([{}, { liveBackendModel: "gpt-5.6-terra" }, { liveBackendModel: " gpt-5.6-terra ", liveFindReasoning: "" }])("uses Astra High for new settings and stock Terra settings (%j)", value => {
    expect(normalizeFindBackend(value)).toEqual({ liveBackendModel: "gpt-6.3-astra", liveFindReasoning: "high", liveFindAstraMigrated: true });
  });

  it("preserves custom models, explicit efforts and Terra chosen after migration", () => {
    expect(normalizeFindBackend({ liveBackendModel: "custom-other", liveFindReasoning: "medium" }))
      .toMatchObject({ liveBackendModel: "custom-other", liveFindReasoning: "medium" });
    expect(normalizeFindBackend({ liveBackendModel: "custom-other" }))
      .toMatchObject({ liveBackendModel: "custom-other", liveFindReasoning: "" });
    expect(normalizeFindBackend({ liveBackendModel: "gpt-5.6-terra", liveFindAstraMigrated: true, liveFindReasoning: "" }))
      .toMatchObject({ liveBackendModel: "gpt-5.6-terra", liveFindReasoning: "" });
    expect(normalizeFindBackend({ liveBackendModel: "gpt-6.3-astra", liveFindAstraMigrated: true, liveFindReasoning: "" }))
      .toMatchObject({ liveBackendModel: "gpt-6.3-astra", liveFindReasoning: "" });
  });
});
