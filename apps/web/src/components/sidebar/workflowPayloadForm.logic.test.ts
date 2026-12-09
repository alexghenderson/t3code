import { describe, expect, it } from "vite-plus/test";

import {
  readWorkflowPayloadShape,
  readWorkflowStartOutput,
  workflowInputJson,
} from "./workflowPayloadForm.logic";

const definition = (options: string) => `
const { workflow } = T3;
// A comment with a brace { and a "quote
export default T3.workflow(
  "release",
  ${options},
  ({ name }) => Effect.succeed({ shipped: name, note: "}" }),
);
`;

describe("readWorkflowPayloadShape", () => {
  it("reads plain fields, optional ones included", () => {
    const source = definition(`{
      version: 2,
      payload: Schema.Struct({
        request: Schema.String,
        thread: Schema.optional(Schema.String),
        "retry count": Schema.Number,
        dryRun: Schema.optionalKey(Schema.Boolean),
      }),
      asks: { ship: "Ship this feature?" },
      onEnd: (_, end) => Effect.log(end, "}"),
    }`);
    expect(readWorkflowPayloadShape(source, "release")).toEqual({
      kind: "fields",
      fields: [
        { name: "request", type: "string", optional: false },
        { name: "thread", type: "string", optional: true },
        { name: "retry count", type: "number", optional: false },
        { name: "dryRun", type: "boolean", optional: true },
      ],
    });
  });

  it("starts a workflow without a payload with nothing to fill in", () => {
    expect(readWorkflowPayloadShape(definition(`{ version: 1 }`), "release")).toEqual({
      kind: "none",
    });
  });

  it("falls back to JSON for anything it cannot read", () => {
    const nested = definition(`{
      version: 1,
      payload: Schema.Struct({ items: Schema.Array(Schema.String) }),
    }`);
    expect(readWorkflowPayloadShape(nested, "release")).toEqual({ kind: "json" });
    const named = definition(`{ version: 1, payload: Payload }`);
    expect(readWorkflowPayloadShape(named, "release")).toEqual({ kind: "json" });
    expect(readWorkflowPayloadShape(definition(`{ version: 1 }`), "other")).toEqual({
      kind: "json",
    });
  });
});

describe("workflowInputJson", () => {
  const shape = {
    kind: "fields" as const,
    fields: [
      { name: "request", type: "string" as const, optional: false },
      { name: "thread", type: "string" as const, optional: true },
      { name: "count", type: "number" as const, optional: true },
      { name: "force", type: "boolean" as const, optional: false },
    ],
  };

  it("leaves blank optional fields out and types the rest", () => {
    expect(
      workflowInputJson(shape, { request: "Add a picker", thread: " ", count: "3" }, ""),
    ).toEqual({
      ok: true,
      input: '{"request":"Add a picker","count":3,"force":false}',
    });
  });

  it("names the field that cannot be sent", () => {
    expect(workflowInputJson(shape, { request: "" }, "")).toEqual({ ok: false, field: "request" });
    expect(workflowInputJson(shape, { request: "x", count: "three" }, "")).toEqual({
      ok: false,
      field: "count",
    });
  });

  it("checks raw JSON and treats blank as no input", () => {
    expect(workflowInputJson({ kind: "json" }, {}, " ")).toEqual({ ok: true, input: "{}" });
    expect(workflowInputJson({ kind: "json" }, {}, '{ "a": 1 }')).toEqual({
      ok: true,
      input: '{"a":1}',
    });
    expect(workflowInputJson({ kind: "json" }, {}, "{a: 1}")).toEqual({ ok: false, field: null });
  });
});

describe("readWorkflowStartOutput", () => {
  const echoed = `$ sh -c 'printf "__T3WF_%s__\\n" BEGIN; t3 workflow start ...; printf "__T3WF_EXIT_%s__\\n" $?'; exit\r\n`;

  it("waits until the command prints both markers", () => {
    expect(readWorkflowStartOutput(echoed)).toEqual({ status: "pending" });
    expect(readWorkflowStartOutput(`${echoed}__T3WF_BEGIN__\r\n{"run":`)).toEqual({
      status: "pending",
    });
  });

  it("reads the run id from the printed JSON", () => {
    const output = `${echoed}\u001b[0m__T3WF_BEGIN__\r\n{\r\n  "run": { "runId": "run_42" },\r\n  "steps": []\r\n}\r\n__T3WF_EXIT_0__\r\n`;
    expect(readWorkflowStartOutput(output)).toEqual({ status: "started", runId: "run_42" });
  });

  it("reports the last line printed on failure", () => {
    const output = `${echoed}__T3WF_BEGIN__\r\nNo workflow named nope is registered.\r\n__T3WF_EXIT_1__\r\n`;
    expect(readWorkflowStartOutput(output)).toEqual({
      status: "failed",
      message: "No workflow named nope is registered.",
    });
  });
});
