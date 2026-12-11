import { describe, expect, it } from "@effect/vitest";

import { EnvironmentId } from "@t3tools/contracts";
import { workflowRunContextRecord } from "@t3tools/shared/composerContextReferences";

import {
  COMPOSER_MENTION_DRAG_TYPE,
  COMPOSER_WORKFLOW_RUN_DRAG_TYPE,
  type ComposerMentionDropHost,
  encodeWorkflowRunDragPayload,
  makeComposerMentionDragHandlers,
} from "./composerMentionDrag.ts";

const makeDragEvent = (options?: {
  mention?: string;
  types?: ReadonlyArray<string>;
  format?: string;
}) => {
  const mention = options?.mention ?? "[index.md](docs/index.md)";
  const format = options?.format ?? COMPOSER_MENTION_DRAG_TYPE;
  const calls: Array<string> = [];
  const event = {
    dataTransfer: {
      types: options?.types ?? [format, "text/plain"],
      getData: (requested: string) => (requested === format ? mention : ""),
      dropEffect: "none",
    },
    nativeEvent: {
      stopPropagation: () => void calls.push("nativeStopPropagation"),
    },
    preventDefault: () => void calls.push("preventDefault"),
    stopPropagation: () => void calls.push("stopPropagation"),
  };
  return { event, calls };
};

const makeHost = (insertResult = true) => {
  const log: Array<string> = [];
  const host: ComposerMentionDropHost = {
    insertMentionAtEnd: (text) => {
      log.push(`insert:${text}`);
      return insertResult;
    },
    insertPullRequestAtEnd: (pullRequest) => {
      log.push(`pr:${pullRequest.number}`);
      return insertResult;
    },
    attachWorkflowRun: (record) => void log.push(`run:${record.runId}`),
    setDragActive: (active) => void log.push(`active:${active}`),
    onInsertRejected: () => void log.push("rejected"),
  };
  return { host, log };
};

describe("makeComposerMentionDragHandlers", () => {
  it("leaves drags without the mention payload alone", () => {
    const { host, log } = makeHost();
    const handlers = makeComposerMentionDragHandlers(host);
    const { event, calls } = makeDragEvent({ types: ["Files"] });
    handlers.onDragEnter(event);
    handlers.onDragOver(event);
    handlers.onDrop(event);
    expect(calls).toEqual([]);
    expect(log).toEqual([]);
  });

  it("attaches a dropped workflow run", () => {
    const { host, log } = makeHost();
    const record = workflowRunContextRecord(EnvironmentId.make("environment-1"), {
      runId: "run_42",
      workflow: "triage",
      version: 3,
      title: "Nightly triage",
    });
    const { event } = makeDragEvent({
      format: COMPOSER_WORKFLOW_RUN_DRAG_TYPE,
      mention: encodeWorkflowRunDragPayload(record),
    });
    makeComposerMentionDragHandlers(host).onDrop(event);
    expect(log).toEqual(["active:false", "run:run_42"]);
  });

  it("claims but ignores a malformed workflow run", () => {
    const { host, log } = makeHost();
    const { event, calls } = makeDragEvent({
      format: COMPOSER_WORKFLOW_RUN_DRAG_TYPE,
      mention: JSON.stringify({ kind: "workflow-run", runId: "run_42" }),
    });
    makeComposerMentionDragHandlers(host).onDrop(event);
    expect(calls).toContain("preventDefault");
    expect(log).toEqual(["active:false"]);
  });
});
