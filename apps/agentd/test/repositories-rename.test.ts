import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import Fastify from "fastify";
import { afterEach, describe, expect, it } from "vitest";
import { inspectRepository } from "@canopy-studio/git-service";
import { CanopyStudioStore } from "@canopy-studio/storage";
import { registerRepositoryRoutes } from "../src/routes/repositories";

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      fs.rm(directory, { recursive: true, force: true }),
    ),
  );
});

describe("repository routes", () => {
  it("renames a project without changing its path or worktrees", async () => {
    const dataDirectory = await fs.mkdtemp(
      path.join(os.tmpdir(), "canopy-rename-data-"),
    );
    const repositoryPath = await fs.mkdtemp(
      path.join(os.tmpdir(), "canopy-rename-repository-"),
    );
    temporaryDirectories.push(dataDirectory, repositoryPath);
    execFileSync("git", ["-C", repositoryPath, "init", "--quiet"]);
    execFileSync("git", [
      "-C",
      repositoryPath,
      "-c",
      "user.name=Canopy Studio",
      "-c",
      "user.email=canopy-studio@example.invalid",
      "commit",
      "--allow-empty",
      "-m",
      "init",
      "--quiet",
    ]);

    const store = new CanopyStudioStore(dataDirectory);
    const repository = store.saveRepository(
      await inspectRepository(repositoryPath),
    );
    const app = Fastify();
    registerRepositoryRoutes(app, { store });

    const response = await app.inject({
      method: "PUT",
      url: `/api/repositories/${repository.id}/rename`,
      payload: {
        name: "客户管理平台",
      },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      name: "客户管理平台",
      rootPath: path.resolve(repositoryPath),
      worktrees: [
        expect.objectContaining({ path: path.resolve(repositoryPath) }),
      ],
    });
    const listed = await app.inject({
      method: "GET",
      url: "/api/repositories",
    });
    expect(listed.json()).toEqual([
      expect.objectContaining({
        name: "客户管理平台",
        rootPath: path.resolve(repositoryPath),
      }),
    ]);

    await app.close();
    store.close();
  });
});
