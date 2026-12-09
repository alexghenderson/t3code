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
    const undeclared = definition(`{ version: 1, payload: Payload }`);
    expect(readWorkflowPayloadShape(undeclared, "release")).toEqual({ kind: "json" });
    expect(readWorkflowPayloadShape(definition(`{ version: 1 }`), "other")).toEqual({
      kind: "json",
    });
  });

  it("reads a payload declared as a named struct", () => {
    const source = `const Payload = Schema.Struct({ request: Schema.String });
${definition(`{ version: 1, payload: Payload }`)}`;
    expect(readWorkflowPayloadShape(source, "release")).toEqual({
      kind: "fields",
      fields: [{ name: "request", type: "string", optional: false }],
    });
  });

  it("reads descriptions and skips annotations", () => {
    const source = definition(`{
      payload: Schema.Struct({
        url: Schema.String.annotate({ description: "PR URL, e.g. \\"https://x/1\\" (or #1)" }),
        count: Schema.optional(Schema.Number.pipe(Schema.check(Schema.isInt()))),
      }).annotate({ title: "Input" }),
    }`);
    expect(readWorkflowPayloadShape(source, "release")).toEqual({
      kind: "fields",
      fields: [
        {
          name: "url",
          type: "string",
          optional: false,
          description: 'PR URL, e.g. "https://x/1" (or #1)',
        },
        { name: "count", type: "number", optional: true },
      ],
    });
  });

  it("reads nullable fields as their underlying type", () => {
    const source = definition(`{
      payload: Schema.Struct({
        projectId: Schema.optional(Schema.NullOr(Schema.String)), // null = scratch
        limit: Schema.NullOr(Schema.Number),
      }),
    }`);
    expect(readWorkflowPayloadShape(source, "release")).toEqual({
      kind: "fields",
      fields: [
        { name: "projectId", type: "string", optional: true, nullable: true },
        { name: "limit", type: "number", optional: false, nullable: true },
      ],
    });
  });

  it("skips optional fields it cannot read, but not required ones", () => {
    const optional = definition(`{
      payload: Schema.Struct({
        request: Schema.String,
        tags: Schema.optional(Schema.Array(Schema.String)),
      }),
    }`);
    expect(readWorkflowPayloadShape(optional, "release")).toEqual({
      kind: "fields",
      fields: [{ name: "request", type: "string", optional: false }],
    });
    const required = definition(`{
      payload: Schema.Struct({
        request: Schema.String,
        tags: Schema.Array(Schema.String),
      }),
    }`);
    expect(readWorkflowPayloadShape(required, "release")).toEqual({ kind: "json" });
  });

  it("reads what a pipe does to a field", () => {
    const field = (schema: string) =>
      readWorkflowPayloadShape(
        definition(`{ payload: Schema.Struct({ a: ${schema}, b: Schema.String }) }`),
        "release",
      );
    const b = { name: "b", type: "string", optional: false };
    expect(field("Schema.String.pipe(Schema.optional)")).toEqual({
      kind: "fields",
      fields: [{ name: "a", type: "string", optional: true }, b],
    });
    expect(field("Schema.String.pipe(Schema.optionalKey)")).toEqual({
      kind: "fields",
      fields: [{ name: "a", type: "string", optional: true }, b],
    });
    expect(field("Schema.String.pipe(Schema.NullOr)")).toEqual({
      kind: "fields",
      fields: [{ name: "a", type: "string", optional: false, nullable: true }, b],
    });
    expect(
      field("Schema.Number.pipe(Schema.optional, Schema.annotate({ description: 'd' }))"),
    ).toEqual({
      kind: "fields",
      fields: [{ name: "a", type: "number", optional: true, description: "d" }, b],
    });
    expect(field("Schema.String.pipe(Schema.Array)")).toEqual({ kind: "json" });
    expect(field("Schema.optional(Schema.String.pipe(Schema.Array))")).toEqual({
      kind: "fields",
      fields: [b],
    });
  });

  it("reads the named struct in scope, not one commented out or in another function", () => {
    const commented = `// const P = Schema.Struct({ old: Schema.Number })
const P = Schema.Struct({ a: Schema.String });
workflow("w", { payload: P }, run);`;
    const shadowed = `function f() { const P = Schema.Struct({ z: Schema.Boolean }); }
const P = Schema.Struct({ a: Schema.String });
workflow("w", { payload: P }, run);`;
    const shorthand = `const payload = Schema.Struct({ a: Schema.String });
workflow("w", { payload }, run);`;
    for (const source of [commented, shadowed, shorthand]) {
      expect(readWorkflowPayloadShape(source, "w")).toEqual({
        kind: "fields",
        fields: [{ name: "a", type: "string", optional: false }],
      });
    }
  });

  it("reads only the description key and resolves its escapes", () => {
    const source = definition(`{
      payload: Schema.Struct({
        a: Schema.String.annotate({ examples: ["description: 'x'"], description: "real" }),
        b: Schema.String.annotate({ description: "a\\nb \\u00e9 \\\\ it\\'s" }),
      }),
    }`);
    expect(readWorkflowPayloadShape(source, "release")).toEqual({
      kind: "fields",
      fields: [
        { name: "a", type: "string", optional: false, description: "real" },
        { name: "b", type: "string", optional: false, description: "a\nb é \\ it's" },
      ],
    });
  });

  it("reads a named struct with annotated and commented fields", () => {
    const source = `
/** What a run is started with. */
const PullRequestInput = Schema.Struct({
  url: Schema.String.annotate({
    description: "PR URL or repo#number (e.g. https://github.com/o/r/pull/1, o/r#1, r#1)",
  }),
  number: Schema.optional(Schema.Number),
  title: Schema.optional(Schema.String),
  repo: Schema.optional(Schema.String),
  projectId: Schema.optional(Schema.NullOr(Schema.String)), // explicit null = scratch; absent = default
});

export const prReview = workflow(
  "pr-review",
  {
    version: 3,
    payload: PullRequestInput,
    asks: { "next-action": "What to do with a finished PR review" },
  },
  Effect.fn(function* (input) {}),
);
`;
    expect(readWorkflowPayloadShape(source, "pr-review")).toEqual({
      kind: "fields",
      fields: [
        {
          name: "url",
          type: "string",
          optional: false,
          description: "PR URL or repo#number (e.g. https://github.com/o/r/pull/1, o/r#1, r#1)",
        },
        { name: "number", type: "number", optional: true },
        { name: "title", type: "string", optional: true },
        { name: "repo", type: "string", optional: true },
        { name: "projectId", type: "string", optional: true, nullable: true },
      ],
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

  it("sends a blank required nullable field as null", () => {
    const nullable = {
      kind: "fields" as const,
      fields: [
        { name: "limit", type: "number" as const, optional: false, nullable: true as const },
      ],
    };
    expect(workflowInputJson(nullable, {}, "")).toEqual({ ok: true, input: '{"limit":null}' });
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
