const readline = require("node:readline");

const input = readline.createInterface({ input: process.stdin });
const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);

input.on("line", (line) => {
  const message = JSON.parse(line);
  if (message.method === "initialize") {
    send({
      id: message.id,
      result: {
        userAgent: "fake-codex/0.0.0",
        codexHome: process.cwd(),
        platformFamily: "windows",
        platformOs: "windows",
      },
    });
    return;
  }
  if (message.method === "thread/start") {
    send({
      id: message.id,
      result: {
        thread: {
          id: "thread-1",
          preview: "",
          cwd: message.params.cwd,
        },
      },
    });
    return;
  }
  if (message.method === "thread/resume") {
    send({
      id: message.id,
      result: {
        thread: {
          id: message.params.threadId,
          preview: "",
          cwd: message.params.cwd,
        },
      },
    });
    return;
  }
  if (message.method === "thread/archive") {
    send({
      id: message.id,
      result: {},
    });
    return;
  }
  if (message.method === "thread/turns/list") {
    send({
      id: message.id,
      result: {
        data: [
          {
            id: "turn-1",
            rootTurnId: null,
            items: [
              {
                type: "userMessage",
                id: "user-1",
                clientId: null,
                content: [
                  { type: "text", text: "hello", text_elements: [] },
                ],
              },
            ],
            itemsView: "full",
            status: "completed",
            error: null,
            startedAt: 1,
            completedAt: 2,
            durationMs: 1_000,
          },
        ],
        nextCursor: message.params.cursor ? null : "older-cursor",
        backwardsCursor: "newer-cursor",
      },
    });
    return;
  }
  if (message.method === "turn/start") {
    send({
      id: message.id,
      result: {
        turn: {
          id: "turn-1",
          status: "inProgress",
          items: [],
          error: null,
        },
      },
    });
    send({
      method: "item/agentMessage/delta",
      params: {
        threadId: message.params.threadId,
        turnId: "turn-1",
        itemId: "item-1",
        delta: "hello",
      },
    });
    send({
      method: "turn/completed",
      params: {
        threadId: message.params.threadId,
        turn: {
          id: "turn-1",
          status: "completed",
          items: [],
          error: null,
        },
      },
    });
    return;
  }
  if (message.method === "turn/steer") {
    send({
      id: message.id,
      result: {
        turnId: message.params.expectedTurnId,
      },
    });
  }
});
