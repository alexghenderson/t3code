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

/** The index of the quote that closes the string opening at `open`. */
function stringEnd(text: string, open: number): number {
  let index = open + 1;
  while (index < text.length && text[index] !== text[open]) index += text[index] === "\\" ? 2 : 1;
  return index;
}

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
      index = stringEnd(source, index);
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
      index = stringEnd(text, index);
      result += text.slice(start, index + 1);
      continue;
    }
    result += char;
  }
  return result;
}

/** The index of the innermost bracket still open at `position` in comment-free `code`, or -1. */
function enclosingOpen(code: string, position: number): number {
  const open: number[] = [];
  for (let index = 0; index < position; index++) {
    const char = code[index]!;
    if (char === '"' || char === "'" || char === "`") index = stringEnd(code, index);
    else if (char === "(" || char === "{" || char === "[") open.push(index);
    else if (char === ")" || char === "}" || char === "]") open.pop();
  }
  return open.at(-1) ?? -1;
}

/** `text` split on commas outside any bracket or string. */
function splitTopLevel(text: string): string[] {
  const parts: string[] = [];
  let start = 0;
  for (let index = 0; index < text.length; index++) {
    const char = text[index]!;
    if (char === "(" || char === "{" || char === "[") {
      const end = closingIndex(text, index);
      if (end !== null) index = end - 1;
    } else if (char === '"' || char === "'" || char === "`") {
      index = stringEnd(text, index);
    } else if (char === ",") {
      parts.push(text.slice(start, index));
      start = index + 1;
    }
  }
  parts.push(text.slice(start));
  return parts.map((part) => part.trim()).filter((part) => part.length > 0);
}

/** `Schema.<name>(args)` spanning all of `expression`, or null. */
function schemaCall(expression: string): { readonly name: string; readonly args: string } | null {
  const match = /^Schema\.(\w+)\s*\(/.exec(expression);
  if (match === null) return null;
  const open = match[0].length - 1;
  if (closingIndex(expression, open) !== expression.length) return null;
  return { name: match[1]!, args: expression.slice(open + 1, -1).trim() };
}

interface ChainedCall {
  readonly method: string;
  readonly args: string;
}

const CHAIN_START = /\.\s*(?:annotate|annotations|check|pipe)\s*\(/y;

/** `expression` split into its schema and the calls chained after it; null calls when unreadable. */
function splitChain(expression: string): {
  readonly base: string;
  readonly calls: ReadonlyArray<ChainedCall> | null;
} {
  for (let index = 0; index < expression.length; index++) {
    const char = expression[index]!;
    if (char === "(" || char === "{" || char === "[") {
      const end = closingIndex(expression, index);
      if (end === null) break;
      index = end - 1;
    } else if (char === '"' || char === "'" || char === "`") {
      index = stringEnd(expression, index);
    } else if (char === ".") {
      CHAIN_START.lastIndex = index;
      if (CHAIN_START.test(expression)) {
        return {
          base: expression.slice(0, index).trim(),
          calls: readCalls(expression.slice(index)),
        };
      }
    }
  }
  return { base: expression.trim(), calls: [] };
}

function readCalls(chain: string): ChainedCall[] | null {
  const calls: ChainedCall[] = [];
  let rest = chain.trim();
  while (rest !== "") {
    const match = /^\.\s*([A-Za-z_$][\w$]*)\s*\(/.exec(rest);
    if (match === null) return null;
    const end = closingIndex(rest, match[0].length - 1);
    if (end === null) return null;
    calls.push({ method: match[1]!, args: rest.slice(match[0].length, end - 1).trim() });
    rest = rest.slice(end).trim();
  }
  return calls;
}

const ESCAPES: Record<string, string> = {
  n: "\n",
  t: "\t",
  r: "\r",
  b: "\b",
  f: "\f",
  v: "\v",
  "0": "\0",
};

/** A string literal's body with its escapes resolved. */
function unescapeString(body: string): string {
  return body.replaceAll(
    /\\(?:u\{([0-9a-fA-F]+)\}|u([0-9a-fA-F]{4})|x([0-9a-fA-F]{2})|(\r\n|[\s\S]))/g,
    (escape: string, braced?: string, unicode?: string, hex?: string, char?: string) => {
      const code = braced ?? unicode ?? hex;
      if (code !== undefined) {
        const point = Number.parseInt(code, 16);
        return point <= 0x10ffff ? String.fromCodePoint(point) : escape;
      }
      // A backslash before a line break continues the line.
      if (char === undefined || /^(?:\r\n|[\n\r\u2028\u2029])$/.test(char)) return "";
      return ESCAPES[char] ?? char;
    },
  );
}

/** The `description` of an annotations object, when it is a plain string. */
function annotatedDescription(annotations: string): string | undefined {
  if (!annotations.startsWith("{") || closingIndex(annotations, 0) !== annotations.length) {
    return undefined;
  }
  const value = splitTopLevel(annotations.slice(1, -1))
    .map((entry) => /^(?:description|"description"|'description')\s*:\s*([\s\S]+)$/.exec(entry))
    .findLast((match) => match !== null)?.[1];
  const quote = value?.[0];
  if (value === undefined || (quote !== '"' && quote !== "'" && quote !== "`")) return undefined;
  if (stringEnd(value, 0) !== value.length - 1) return undefined;
  if (quote === "`" && value.includes("${")) return undefined;
  return unescapeString(value.slice(1, -1));
}

const SCALAR = new Map<string, WorkflowPayloadFieldType>([
  ["Schema.String", "string"],
  ["Schema.NonEmptyString", "string"],
  ["Schema.Number", "number"],
  ["Schema.Int", "number"],
  ["Schema.Finite", "number"],
  ["Schema.Boolean", "boolean"],
]);

/** A field's schema as read; `type` is null when it is not a plain scalar. */
interface SchemaRead {
  readonly type: WorkflowPayloadFieldType | null;
  readonly optional: boolean;
  readonly nullable: boolean;
  readonly description?: string;
}

const nullOr = (read: SchemaRead): SchemaRead =>
  read.optional ? { ...read, type: null, optional: false } : { ...read, nullable: true };

/** An annotation or check leaves the type as it is; any other step is not read. */
function applyStep(read: SchemaRead, method: string, args: string): SchemaRead {
  if (method === "check") return read;
  if (method !== "annotate" && method !== "annotations") return { ...read, type: null };
  const description = annotatedDescription(args);
  return description === undefined ? read : { ...read, description };
}

function applyCall(read: SchemaRead, call: ChainedCall): SchemaRead {
  if (call.method !== "pipe") return applyStep(read, call.method, call.args);
  let piped = read;
  for (const step of splitTopLevel(call.args)) {
    const stepCall = schemaCall(step);
    if (stepCall !== null) piped = applyStep(piped, stepCall.name, stepCall.args);
    else if (step === "Schema.optional" || step === "Schema.optionalKey") {
      piped = { ...piped, optional: true };
    } else if (step === "Schema.NullOr") piped = nullOr(piped);
    else piped = { ...piped, type: null };
  }
  return piped;
}

function readSchema(expression: string): SchemaRead {
  const { base, calls } = splitChain(expression);
  if (calls === null) return { type: null, optional: false, nullable: false };
  const wrapped = schemaCall(base);
  const read: SchemaRead =
    wrapped?.name === "optional" || wrapped?.name === "optionalKey"
      ? { ...readSchema(wrapped.args), optional: true }
      : wrapped?.name === "NullOr"
        ? nullOr(readSchema(wrapped.args))
        : {
            type: SCALAR.get(base.replaceAll(/\s+/g, "")) ?? null,
            optional: false,
            nullable: false,
          };
  return calls.reduce(applyCall, read);
}

/** A field as declared; `type` is null when its schema is not a plain scalar. */
type DeclaredField = Omit<WorkflowPayloadField, "type"> & {
  readonly type: WorkflowPayloadFieldType | null;
};

function readField(entry: string): DeclaredField | null {
  const match = /^(?:([A-Za-z_$][\w$]*)|"([^"]+)"|'([^']+)')\s*:\s*([\s\S]+)$/.exec(entry);
  if (match === null) return null;
  const { type, optional, nullable, description } = readSchema(match[4]!);
  return {
    name: match[1] ?? match[2] ?? match[3]!,
    type,
    optional,
    ...(nullable ? { nullable: true } : {}),
    ...(description === undefined ? {} : { description }),
  };
}

/** The fields of a `Schema.Struct({ ... })` expression, or JSON for anything else. */
function readStruct(expression: string): WorkflowPayloadShape {
  const { base, calls } = splitChain(expression);
  const struct = schemaCall(base);
  if (calls === null || struct?.name !== "Struct") return { kind: "json" };
  if (!struct.args.startsWith("{") || closingIndex(struct.args, 0) !== struct.args.length) {
    return { kind: "json" };
  }
  // Only annotations and checks may follow the struct itself.
  const after = calls.reduce(applyCall, { type: "string", optional: false, nullable: false });
  if (after.type === null || after.optional || after.nullable) return { kind: "json" };
  const fields: WorkflowPayloadField[] = [];
  for (const entry of splitTopLevel(struct.args.slice(1, -1))) {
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

/**
 * The `Schema.Struct` that `name` is declared as in scope at `use` in comment-free `code`: the
 * nearest declaration before it, else the first after it (a function can run after the module
 * has loaded).
 */
function namedStruct(code: string, name: string, use: number): string | null {
  const declarations = [
    ...code.matchAll(
      new RegExp(
        `\\b(?:const|let|var)\\s+${escapeRegExp(name)}\\s*=\\s*(?=Schema\\.Struct\\s*\\()`,
        "g",
      ),
    ),
  ].filter((declaration) => {
    const open = enclosingOpen(code, declaration.index);
    return open === -1 || (open < use && (closingIndex(code, open) ?? code.length) > use);
  });
  const declaration =
    declarations.findLast((candidate) => candidate.index < use) ?? declarations[0];
  if (declaration === undefined) return null;
  const start = declaration.index + declaration[0].length;
  const end = closingIndex(code, code.indexOf("(", start));
  return end === null ? null : code.slice(start, end);
}

/** The payload `workflow` declares in `source`, read as far as plain fields go. */
export function readWorkflowPayloadShape(source: string, workflow: string): WorkflowPayloadShape {
  const code = withoutComments(source);
  const quoted = `(?:"${escapeRegExp(workflow)}"|'${escapeRegExp(workflow)}'|\`${escapeRegExp(workflow)}\`)`;
  const call = new RegExp(`\\bworkflow\\(\\s*${quoted}\\s*,\\s*\\{`).exec(code);
  if (call === null) return { kind: "json" };
  const optionsOpen = call.index + call[0].length - 1;
  const optionsEnd = closingIndex(code, optionsOpen);
  if (optionsEnd === null) return { kind: "json" };
  const options = splitTopLevel(code.slice(optionsOpen + 1, optionsEnd - 1));
  const payload = options.find((entry) => /^payload\s*(?::|$)/.test(entry));
  if (payload === undefined) return { kind: "none" };
  // `{ payload }` is shorthand for `{ payload: payload }`.
  const value = payload === "payload" ? payload : payload.replace(/^payload\s*:\s*/, "");
  if (!/^[A-Za-z_$][\w$]*$/.test(value)) return readStruct(value);
  const struct = namedStruct(code, value, call.index);
  return struct === null ? { kind: "json" } : readStruct(struct);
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
