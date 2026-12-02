import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  CodexAppServerClient,
  resolveCodexLaunch,
  type CodexNotification,
} from "../src/index";

const fixture = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "fixtures",
  "fake-app-server.cjs",
);

let client: CodexAppServerClient | undefined;

afterEach(async () => {
  await client?.stop();
  client = undefined;
});

describe("CodexAppServerClient", () => {
  it("passes yolo mode before the app-server subcommand", () => {
    const launch = resolveCodexLaunch(process.execPath, true);
    expect(launch.args[0]).toBe(
      "--dangerously-bypass-approvals-and-sandbox",
    );
    expect(launch.args[1]).toBe("app-server");
  });

  it("initializes, starts a thread, and streams a turn", async () => {
    const notifications: CodexNotification[] = [];
    const completed = new Promise<void>((resolve) => {
      client = new CodexAppServerClient({
        codexBin: fixture,
        onNotification: (notification) => {
          notifications.push(notification);
          if (notification.method === "turn/completed") resolve();
        },
      });
    });

    await client!.ensureStarted();
    await expect(
      client!.listThreadTurns({
        threadId: "thread-1",
        limit: 1,
        sortDirection: "desc",
        itemsView: "full",
      }),
    ).resolves.toMatchObject({
      data: [{ id: "turn-1" }],
      nextCursor: "older-cursor",
    });
    const started = await client!.startThread({
      cwd: process.cwd(),
      approvalPolicy: "never",
      sandbox: "workspace-write",
    });
    expect(started.thread.id).toBe("thread-1");
    await expect(
      client!.archiveThread({ threadId: started.thread.id }),
    ).resolves.toEqual({});

    await client!.startTurn({
      threadId: started.thread.id,
      input: [{ type: "text", text: "hello", text_elements: [] }],
    });
    await completed;

    await expect(
      client!.steerTurn({
        threadId: started.thread.id,
        expectedTurnId: "turn-1",
        input: [
          {
            type: "text",
            text: "adjust the current task",
            text_elements: [],
          },
        ],
      }),
    ).resolves.toEqual({ turnId: "turn-1" });

    expect(notifications.map((notification) => notification.method)).toContain(
      "item/agentMessage/delta",
    );
    expect(notifications.map((notification) => notification.method)).toContain(
      "turn/completed",
    );
  });
});
