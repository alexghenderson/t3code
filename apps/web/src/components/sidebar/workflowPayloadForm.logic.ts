/**
 * A best-effort reading of a workflow's `payload` from its definition source, so starting a run
 * can ask for each field. The server sends no schema, only the file, so anything this does not
 * recognize falls back to raw JSON.
 */

export type WorkflowPayloadFieldType = "string" | "number" | "boolean";

export interface WorkflowPayloadField {
  readonly name: string;
  readonly type: WorkflowPayloadFieldType;
  readonly optional: boolean;
  /** `Schema.NullOr`: a blank value is sent as null. */
  readonly nullable?: true;
  /** From `.annotate({ description })`. */
  readonly description?: string;
}

export type WorkflowPayloadShape =
  /** The workflow declares no payload: it starts with `{}`. */
  | { readonly kind: "none" }
  | { readonly kind: "fields"; readonly fields: ReadonlyArray<WorkflowPayloadField> }
  /** A payload this cannot read: the run's input is typed as JSON. */
  | { readonly kind: "json" };

const escapeRegExp = (value: string) => value.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The index just past the bracket that closes the one at `open`, skipping strings and comments. */
function closingIndex(source: string, open: number): number | null {
  const pairs: Record<string, string> = { "(": ")", "{": "}", "[": "]" };
  const stack: string[] = [];
  for (let index = open; index < source.length; index++) {
    const char = source[index]!;
    if (char === "/" && source[index + 1] === "/") {
      const end = source.indexOf("\n", index);
      if (end === -1) return null;
      index = end;
      continue;
    }
    if (char === "/" && source[index + 1] === "*") {
      const end = source.indexOf("*/", index + 2);
      if (end === -1) return null;
      index = end + 1;
      continue;
    }
    if (char === '"' || char === "'" || char === "`") {
      for (index++; index < source.length && source[index] !== char; index++) {
        if (source[index] === "\\") index++;
      }
      continue;
    }
    if (char in pairs) stack.push(pairs[char]!);
    else if (char === ")" || char === "}" || char === "]") {
      if (stack.pop() !== char) return null;
      if (stack.length === 0) return index + 1;
    }
  }
  return null;
}

/** `text` without its comments, strings kept as written. */
function withoutComments(text: string): string {
  let result = "";
  for (let index = 0; index < text.length; index++) {
    const char = text[index]!;
    if (char === "/" && text[index + 1] === "/") {
      const end = text.indexOf("\n", index);
      if (end === -1) break;
      index = end - 1;
      continue;
    }
    if (char === "/" && text[index + 1] === "*") {
      const end = text.indexOf("*/", index + 2);
      if (end === -1) break;
      index = end + 1;
      result += " ";
      continue;
    }
    if (char === '"' || char === "'" || char === "`") {
      const start = index;
      for (index++; index < text.length && text[index] !== char; index++) {
        if (text[index] === "\\") index++;
      }
      result += text.slice(start, index + 1);
      continue;
    }
    result += char;
  }
  return result;
}

/** `expression` without the `.annotate(...)` and `.pipe(...)` calls chained after it. */
function withoutChainedCalls(expression: string): string {
  for (let index = 0; index < expression.length; index++) {
    const char = expression[index]!;
    if (char === "(" || char === "{" || char === "[") {
      const end = closingIndex(expression, index);
      if (end === null) return expression;
      index = end - 1;
    } else if (
      expression.startsWith(".annotate(", index) ||
      expression.startsWith(".pipe(", index)
    ) {
      return expression.slice(0, index).trim();
    }
  }
  return expression.trim();
}

/** `text` split on commas outside any bracket or string. */
function splitTopLevel(text: string): string[] {
  const parts: string[] = [];
  let start = 0;
  for (let index = 0; index < text.length; index++) {
    const char = text[index]!;
    if ("({[\"'`".includes(char)) {
      const end = char === "(" || char === "{" || char === "[" ? closingIndex(text, index) : null;
      if (end !== null) {
        index = end - 1;
        continue;
      }
      // A string: step past its closing quote.
      if ("\"'`".includes(char)) {
        for (index++; index < text.length && text[index] !== char; index++) {
          if (text[index] === "\\") index++;
        }
        continue;
      }
    }
    if (char === ",") {
      parts.push(text.slice(start, index));
      start = index + 1;
    }
  }
  parts.push(text.slice(start));
  return parts.map((part) => part.trim()).filter((part) => part.length > 0);
}

const SCALAR: Record<string, WorkflowPayloadFieldType> = {
  "Schema.String": "string",
  "Schema.NonEmptyString": "string",
  "Schema.Number": "number",
  "Schema.Int": "number",
  "Schema.Finite": "number",
  "Schema.Boolean": "boolean",
};

const DESCRIPTION = /\bdescription\s*:\s*(["'`])((?:\\.|(?!\1)[^\\])*)\1/;

/** A field as declared; `type` is null when its schema is not a plain scalar. */
type DeclaredField = Omit<WorkflowPayloadField, "type"> & {
  readonly type: WorkflowPayloadFieldType | null;
};

function readField(entry: string): DeclaredField | null {
  const match = /^(?:([A-Za-z_$][\w$]*)|"([^"]+)"|'([^']+)')\s*:\s*([\s\S]+)$/.exec(entry);
  if (match === null) return null;
  const name = match[1] ?? match[2] ?? match[3]!;
  const description = DESCRIPTION.exec(match[4]!)?.[2]?.replaceAll(/\\(.)/g, "$1");
  let expression = withoutChainedCalls(match[4]!.replaceAll(/\s+/g, ""));
  const optional = /^Schema\.optional(?:Key)?\((.+)\)$/.exec(expression);
  if (optional !== null) expression = withoutChainedCalls(optional[1]!);
  const nullable = /^Schema\.NullOr\((.+)\)$/.exec(expression);
  if (nullable !== null) expression = withoutChainedCalls(nullable[1]!);
  return {
    name,
    type: SCALAR[expression] ?? null,
    optional: optional !== null,
    ...(nullable === null ? {} : { nullable: true }),
    ...(description === undefined ? {} : { description }),
  };
}

/** The fields of a `Schema.Struct({ ... })` expression, or JSON for anything else. */
function readStruct(expression: string): WorkflowPayloadShape {
  const struct = /^Schema\.Struct\(\s*\{([\s\S]*)\}\s*\)$/.exec(withoutChainedCalls(expression));
  if (struct === null) return { kind: "json" };
  const fields: WorkflowPayloadField[] = [];
  for (const entry of splitTopLevel(withoutComments(struct[1]!))) {
    const field = readField(entry);
    if (field === null) return { kind: "json" };
    if (field.type === null) {
      // An optional field can be left out, so the rest can still be asked for.
      if (field.optional) continue;
      return { kind: "json" };
    }
    fields.push({ ...field, type: field.type });
  }
  return fields.length === 0 ? { kind: "none" } : { kind: "fields", fields };
}

/** The payload `workflow` declares in `source`, read as far as plain fields go. */
export function readWorkflowPayloadShape(source: string, workflow: string): WorkflowPayloadShape {
  const quoted = `(?:"${escapeRegExp(workflow)}"|'${escapeRegExp(workflow)}'|\`${escapeRegExp(workflow)}\`)`;
  const call = new RegExp(`\\bworkflow\\(\\s*${quoted}\\s*,\\s*\\{`).exec(source);
  if (call === null) return { kind: "json" };
  const optionsOpen = call.index + call[0].length - 1;
  const optionsEnd = closingIndex(source, optionsOpen);
  if (optionsEnd === null) return { kind: "json" };
  const options = splitTopLevel(withoutComments(source.slice(optionsOpen + 1, optionsEnd - 1)));
  const payload = options.find((entry) => /^payload\s*:/.test(entry));
  if (payload === undefined) return { kind: "none" };
  const value = payload.replace(/^payload\s*:\s*/, "");
  if (!/^[A-Za-z_$][\w$]*$/.test(value)) return readStruct(value);
  // A named schema: read the `Schema.Struct` it is declared as in the same file.
  const declaration = new RegExp(
    `\\b(?:const|let|var)\\s+${escapeRegExp(value)}\\s*=\\s*(?=Schema\\.Struct\\()`,
  ).exec(source);
  if (declaration === null) return { kind: "json" };
  const start = declaration.index + declaration[0].length;
  const end = closingIndex(source, start + "Schema.Struct".length);
  return end === null ? { kind: "json" } : readStruct(source.slice(start, end));
}

export type WorkflowPayloadValues = Readonly<Record<string, string | boolean>>;

export type WorkflowInputResult =
  | { readonly ok: true; readonly input: string }
  | { readonly ok: false; readonly field: string | null };

/**
 * The run's input as JSON. Blank optional fields are left out and blank nullable ones are null.
 * `field` names the first field that cannot be sent, or is null when the JSON itself does not
 * parse.
 */
export function workflowInputJson(
  shape: WorkflowPayloadShape,
  values: WorkflowPayloadValues,
  json: string,
): WorkflowInputResult {
  if (shape.kind === "none") return { ok: true, input: "{}" };
  if (shape.kind === "json") {
    const text = json.trim();
    if (text === "") return { ok: true, input: "{}" };
    try {
      return { ok: true, input: JSON.stringify(JSON.parse(text)) };
    } catch {
      return { ok: false, field: null };
    }
  }
  const input: Record<string, string | number | boolean | null> = {};
  for (const field of shape.fields) {
    const value = values[field.name];
    if (field.type === "boolean") {
      if (value === true || !field.optional) input[field.name] = value === true;
      continue;
    }
    const text = typeof value === "string" ? value : "";
    if (text.trim() === "") {
      if (field.optional) continue;
      if (field.nullable) {
        input[field.name] = null;
        continue;
      }
      return { ok: false, field: field.name };
    }
    if (field.type === "number") {
      const number = Number(text);
      if (!Number.isFinite(number)) return { ok: false, field: field.name };
      input[field.name] = number;
    } else {
      input[field.name] = text;
    }
  }
  return { ok: true, input: JSON.stringify(input) };
}

const ANSI = /\u001b\[[0-?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\u001b[@-_]/g;

export type WorkflowStartOutput =
  | { readonly status: "pending" }
  | { readonly status: "started"; readonly runId: string | null }
  | { readonly status: "failed"; readonly message: string };

/**
 * What the start command printed, between the markers it prints itself. The markers are built
 * by `printf`, so the typed command echoed back by the shell never matches them.
 */
export function readWorkflowStartOutput(text: string): WorkflowStartOutput {
  const clean = text.replaceAll(ANSI, "").replaceAll("\r", "");
  const begin = clean.lastIndexOf("__T3WF_BEGIN__");
  if (begin === -1) return { status: "pending" };
  const after = clean.slice(begin + "__T3WF_BEGIN__".length);
  const exit = /__T3WF_EXIT_(\d+)__/.exec(after);
  if (exit === null) return { status: "pending" };
  const printed = after.slice(0, exit.index).trim();
  if (exit[1] !== "0") {
    return { status: "failed", message: printed.split("\n").at(-1)?.trim() ?? "" };
  }
  const json = printed.slice(printed.indexOf("{"));
  try {
    const parsed = JSON.parse(json) as { readonly runId?: unknown; readonly run?: unknown };
    const run = (parsed.run ?? parsed) as { readonly runId?: unknown };
    return { status: "started", runId: typeof run.runId === "string" ? run.runId : null };
  } catch {
    return { status: "started", runId: null };
  }
}

/** Typed into the hidden shell. It reads its values from the environment, so nothing is quoted. */
export const WORKFLOW_START_COMMAND = `sh -c 'printf "__T3WF_%s__\\n" BEGIN; t3 workflow start "$T3_WF_NAME" --input "$T3_WF_INPUT" --key "$T3_WF_KEY" --json; printf "__T3WF_EXIT_%s__\\n" $?'; exit\r`;
