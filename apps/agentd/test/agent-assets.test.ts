import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  normalizeAgentMessage,
  normalizeFunctionOutput,
  normalizeUserMessage,
} from "../src/services/agent-assets";
import { AssetRegistry } from "../src/services/assets";

const temporaryDirectories: string[] = [];

function workspace(): string {
  const directory = fs.mkdtempSync(
    path.join(os.tmpdir(), "canopy-agent-assets-"),
  );
  temporaryDirectories.push(directory);
  return directory;
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

describe("agent message assets", () => {
  it("rewrites local Markdown images to same-origin asset URLs", () => {
    const cwd = workspace();
    const imagePath = path.join(cwd, "outputs", "topology.png");
    fs.mkdirSync(path.dirname(imagePath), { recursive: true });
    fs.writeFileSync(imagePath, Buffer.from("png"));
    const registry = new AssetRegistry();

    const result = normalizeAgentMessage(
      `![拓扑](${imagePath.replaceAll("\\", "/")})`,
      {
        conversationId: "thread-1",
        itemId: "message-1",
        cwd,
        registry,
      },
    );

    const destination = result.text.match(/\]\((\/api\/assets\/[a-f0-9]+)\)/)?.[1];
    expect(destination).toBeTruthy();
    expect(registry.get(destination!.split("/").at(-1)!)).toMatchObject({
      asset: {
        kind: "image",
        name: "topology.png",
        presentation: "image",
      },
    });
  });

  it("renders output file citations as asset cards", () => {
    const cwd = workspace();
    const reportPath = path.join(cwd, "outputs", "合同对比.xlsx");
    fs.mkdirSync(path.dirname(reportPath), { recursive: true });
    fs.writeFileSync(reportPath, Buffer.from("xlsx"));
    const registry = new AssetRegistry();

    const result = normalizeAgentMessage(
      `:codex-file-citation{path="${reportPath.replaceAll("\\", "/")}" artifact_kind="workbook" purpose="output"}`,
      {
        conversationId: "thread-1",
        itemId: "message-2",
        cwd,
        registry,
      },
    );

    expect(result.text).toContain("[合同对比.xlsx](/api/assets/");
    expect(result.assets).toHaveLength(1);
    expect(result.assets[0]).toMatchObject({
      kind: "spreadsheet",
      presentation: "file",
      purpose: "output",
    });
  });

  it("leaves directives inside code spans literal", () => {
    const cwd = workspace();
    const registry = new AssetRegistry();
    const directive =
      ':codex-file-citation{path="/tmp/report.xlsx" purpose="output"}';

    const result = normalizeAgentMessage(`\`${directive}\``, {
      conversationId: "thread-1",
      itemId: "message-3",
      cwd,
      registry,
    });

    expect(result.text).toBe(`\`${directive}\``);
    expect(result.assets).toEqual([]);
  });

  it("converts inline visualization markers into interactive assets", () => {
    const cwd = workspace();
    const visualizationPath = path.join(cwd, "outputs", "chart.html");
    fs.mkdirSync(path.dirname(visualizationPath), { recursive: true });
    fs.writeFileSync(visualizationPath, "<html>chart</html>");
    const registry = new AssetRegistry();
    const marker = `\uE200visualize\uE202${JSON.stringify({
      path: visualizationPath.replaceAll("\\", "/"),
      title: "拓扑交互图",
    })}\uE201`;

    const result = normalizeAgentMessage(`结果如下\n${marker}`, {
      conversationId: "thread-1",
      itemId: "message-4",
      cwd,
      registry,
    });

    expect(result.text.trim()).toBe("结果如下");
    expect(result.assets[0]).toMatchObject({
      kind: "html",
      name: "拓扑交互图",
      presentation: "interactive",
    });
  });

  it("does not expose files outside the conversation workspace", () => {
    const cwd = workspace();
    const outside = workspace();
    const secretPath = path.join(outside, "secret.png");
    fs.writeFileSync(secretPath, Buffer.from("secret"));
    const registry = new AssetRegistry();

    const result = normalizeAgentMessage(
      `![secret](${secretPath.replaceAll("\\", "/")})`,
      {
        conversationId: "thread-1",
        itemId: "message-5",
        cwd,
        registry,
      },
    );

    expect(result.text).toContain(secretPath.replaceAll("\\", "/"));
    expect(result.text).not.toContain("/api/assets/");
    expect(result.assets).toEqual([]);
  });
});

describe("structured message assets", () => {
  it("keeps local image inputs and inline tool images", () => {
    const cwd = workspace();
    const imagePath = path.join(cwd, "input.png");
    fs.writeFileSync(imagePath, Buffer.from("png"));
    const registry = new AssetRegistry();
    const context = {
      conversationId: "thread-1",
      itemId: "message-6",
      cwd,
      registry,
    };
    const user = normalizeUserMessage(
      [
        { type: "text", text: "看看这张图", text_elements: [] },
        { type: "localImage", path: imagePath },
      ],
      context,
    );
    const tool = normalizeFunctionOutput(
      [
        { type: "input_text", text: "done" },
        {
          type: "input_image",
          image_url:
            "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB",
        },
      ],
      context,
    );

    expect(user.text).toBe("看看这张图");
    expect(user.assets[0].kind).toBe("image");
    expect(tool.text).toBe("done");
    expect(tool.assets[0]).toMatchObject({
      kind: "image",
      presentation: "image",
    });
  });
});
