import { useAtomValue } from "@effect/atom-react";
import { terminalOutputText } from "@t3tools/client-runtime/state/terminal";
import {
  AuthTerminalOperateScope,
  type EnvironmentId,
  type WorkflowSummary,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { T, useGT, Var } from "gt-react";
import { useEffect, useEffectEvent, useId, useState } from "react";

import { randomUUID } from "../../lib/utils";
import { useServerConfigs } from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { readEnvironmentScope } from "../../state/session";
import { terminalEnvironment } from "../../state/terminal";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Label } from "../ui/label";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";
import {
  readWorkflowPayloadShape,
  readWorkflowStartOutput,
  WORKFLOW_START_COMMAND,
  workflowInputJson,
  type WorkflowPayloadShape,
  type WorkflowPayloadValues,
  type WorkflowStartOutput,
} from "./workflowPayloadForm.logic";

/** Terminals belong to a thread id; this one is never a real thread. */
const START_THREAD_ID = "sidebar-workflow-start";
const START_TIMEOUT_MS = 60_000;
// The server caps each terminal environment value.
const MAX_INPUT_LENGTH = 8_192;

export interface StartWorkflowTarget {
  readonly environmentId: EnvironmentId;
  readonly workflow: WorkflowSummary;
}

interface Session {
  readonly terminalId: string;
}

/** The payload as the definition file declares it, or null while the file loads. */
function usePayloadShape(target: StartWorkflowTarget): WorkflowPayloadShape | null {
  const files = useEnvironmentQuery(
    serverEnvironment.workflowDefinition({ environmentId: target.environmentId, input: {} }),
  );
  if (files.data === null) return files.error === null ? null : { kind: "json" };
  const { name, version } = target.workflow;
  const file =
    files.data.files.find((candidate) => candidate.workflows.includes(`${name}@${version}`)) ??
    files.data.files.find((candidate) =>
      candidate.workflows.some((entry) => entry.startsWith(`${name}@`)),
    );
  return file === undefined ? { kind: "json" } : readWorkflowPayloadShape(file.source, name);
}

/** Reads the hidden shell until the start command reports back. */
function StartWatcher(props: {
  environmentId: EnvironmentId;
  session: Session;
  onSettled: (output: Exclude<WorkflowStartOutput, { status: "pending" }>) => void;
}) {
  const buffer = useAtomValue(
    terminalEnvironment.observe({
      environmentId: props.environmentId,
      input: { threadId: START_THREAD_ID, terminalId: props.session.terminalId },
    }),
  );
  const state = Option.getOrNull(AsyncResult.value(buffer));
  const output = state === null ? null : readWorkflowStartOutput(terminalOutputText(state.output));
  const exited = state?.status === "exited" || state?.status === "error";
  // Compared as text, so a new buffer with the same outcome does not settle twice.
  const outcome =
    output === null
      ? null
      : output.status !== "pending"
        ? JSON.stringify(output)
        : exited
          ? JSON.stringify({ status: "failed", message: "" })
          : null;
  const settle = useEffectEvent(props.onSettled);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the shell's output is the only word on whether the run started
  useEffect(() => {
    if (outcome !== null) settle(JSON.parse(outcome));
  }, [outcome]);
  return null;
}

export function StartWorkflowDialog(props: { target: StartWorkflowTarget; onClose: () => void }) {
  const { target } = props;
  const gt = useGT();
  const id = useId();
  const navigate = useNavigate();
  const shape = usePayloadShape(target);
  const serverConfigs = useServerConfigs();
  const openTerminal = useAtomCommand(terminalEnvironment.open, { reportFailure: false });
  const writeTerminal = useAtomCommand(terminalEnvironment.write, { reportFailure: false });
  const closeTerminal = useAtomCommand(terminalEnvironment.close, { reportFailure: false });
  const [values, setValues] = useState<WorkflowPayloadValues>({});
  const [json, setJson] = useState("");
  const [invalid, setInvalid] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [busy, setBusy] = useState(false);

  const close = (terminalId: string | undefined) => {
    if (terminalId !== undefined) {
      void closeTerminal({
        environmentId: target.environmentId,
        input: { threadId: START_THREAD_ID, terminalId },
      });
    }
  };

  const timedOut = useEffectEvent((terminalId: string) => {
    close(terminalId);
    setSession(null);
    setBusy(false);
    setError(gt`The workflow didn't start in time.`);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a start that never reports back must not leave the dialog waiting
  useEffect(() => {
    if (session === null) return;
    const timer = setTimeout(() => timedOut(session.terminalId), START_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [session]);

  const settled = (output: Exclude<WorkflowStartOutput, { status: "pending" }>) => {
    close(session?.terminalId);
    setSession(null);
    setBusy(false);
    if (output.status === "failed") {
      setError(output.message || gt`Couldn't start the workflow.`);
      return;
    }
    props.onClose();
    if (output.runId !== null) {
      void navigate({
        to: "/workflows",
        search: { env: target.environmentId, run: output.runId, solo: true },
      });
    }
  };

  const start = async () => {
    if (shape === null || busy) return;
    const result = workflowInputJson(shape, values, json);
    if (!result.ok) {
      setInvalid(result.field ?? "");
      return;
    }
    setInvalid(null);
    setError(null);
    if (result.input.length > MAX_INPUT_LENGTH) {
      setError(gt`The input is too long.`);
      return;
    }
    const cwd = serverConfigs.get(target.environmentId)?.cwd;
    if (
      cwd === undefined ||
      !readEnvironmentScope(target.environmentId, AuthTerminalOperateScope)
    ) {
      setError(gt`Needs terminal access on this server.`);
      return;
    }
    setBusy(true);
    const terminalId = `workflow-start-${randomUUID()}`;
    const opened = await openTerminal({
      environmentId: target.environmentId,
      input: {
        threadId: START_THREAD_ID,
        terminalId,
        cwd,
        env: {
          T3_WF_NAME: target.workflow.name,
          T3_WF_INPUT: result.input,
          T3_WF_KEY: `sidebar-${randomUUID()}`,
        },
      },
    });
    if (opened._tag !== "Success") {
      setBusy(false);
      setError(gt`Couldn't open a terminal on this server.`);
      return;
    }
    setSession({ terminalId });
    const wrote = await writeTerminal({
      environmentId: target.environmentId,
      input: { threadId: START_THREAD_ID, terminalId, data: WORKFLOW_START_COMMAND },
    });
    if (wrote._tag !== "Success") {
      close(terminalId);
      setSession(null);
      setBusy(false);
      setError(gt`Couldn't start the workflow.`);
    }
  };

  const fieldError = (name: string, type: string) =>
    invalid === name ? (type === "number" ? gt`Enter a number.` : gt`Required.`) : null;

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (open) return;
        close(session?.terminalId);
        props.onClose();
      }}
    >
      <DialogPopup className="sm:max-w-md">
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            void start();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              <T>
                Start <Var>{target.workflow.name}</Var>
              </T>
            </DialogTitle>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-4">
              {shape?.kind === "fields"
                ? shape.fields.map((field) => {
                    const inputId = `${id}-${field.name}`;
                    const message = fieldError(field.name, field.type);
                    const descriptionId = field.description ? `${inputId}-description` : undefined;
                    const description = field.description ? (
                      <p id={descriptionId} className="text-xs text-muted-foreground">
                        {field.description}
                      </p>
                    ) : null;
                    if (field.type === "boolean") {
                      return (
                        <div key={field.name} className="flex items-center justify-between gap-3">
                          <div className="flex flex-col gap-1">
                            <Label htmlFor={inputId}>{field.name}</Label>
                            {description}
                          </div>
                          <Switch
                            id={inputId}
                            aria-describedby={descriptionId}
                            checked={values[field.name] === true}
                            onCheckedChange={(checked) =>
                              setValues({ ...values, [field.name]: checked })
                            }
                          />
                        </div>
                      );
                    }
                    return (
                      <div key={field.name} className="flex flex-col gap-2">
                        <Label htmlFor={inputId}>
                          <span>{field.name}</span>
                          {field.optional || field.nullable ? (
                            <span className="text-muted-foreground">
                              <T context="form field label suffix">(optional)</T>
                            </span>
                          ) : null}
                        </Label>
                        {description}
                        <Textarea
                          id={inputId}
                          aria-describedby={descriptionId}
                          rows={field.type === "number" || field.optional ? 1 : 3}
                          inputMode={field.type === "number" ? "decimal" : undefined}
                          aria-invalid={message !== null || undefined}
                          value={
                            typeof values[field.name] === "string"
                              ? (values[field.name] as string)
                              : ""
                          }
                          onChange={(event) =>
                            setValues({ ...values, [field.name]: event.target.value })
                          }
                        />
                        {message ? (
                          <p className="text-xs text-destructive-foreground">{message}</p>
                        ) : null}
                      </div>
                    );
                  })
                : null}
              {shape?.kind === "json" ? (
                <div className="flex flex-col gap-2">
                  <Label htmlFor={`${id}-json`}>
                    <T>Input (JSON)</T>
                  </Label>
                  <Textarea
                    id={`${id}-json`}
                    rows={5}
                    placeholder="{}"
                    aria-invalid={invalid === "" || undefined}
                    value={json}
                    onChange={(event) => setJson(event.target.value)}
                  />
                  {invalid === "" ? (
                    <p className="text-xs text-destructive-foreground">
                      <T>Invalid JSON.</T>
                    </p>
                  ) : null}
                </div>
              ) : null}
              {error ? (
                <p role="alert" className="text-sm text-destructive-foreground">
                  {error}
                </p>
              ) : null}
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                close(session?.terminalId);
                props.onClose();
              }}
            >
              <T>Cancel</T>
            </Button>
            <Button type="submit" disabled={shape === null || busy}>
              {busy ? <T>Starting…</T> : <T>Start</T>}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
      {session !== null ? (
        <StartWatcher environmentId={target.environmentId} session={session} onSettled={settled} />
      ) : null}
    </Dialog>
  );
}
