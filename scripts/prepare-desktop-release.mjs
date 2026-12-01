import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  normalizeUpdateBaseUrl,
} = require("../apps/desktop/update-utils.cjs");

const configuredUrl = process.argv[2] || process.env.CANOPY_STUDIO_UPDATE_URL;
const updateUrl = configuredUrl ? normalizeUpdateBaseUrl(configuredUrl) : null;
const target = path.resolve("apps/desktop/update-config.json");
fs.writeFileSync(
  target,
  `${JSON.stringify(
    {
      updateUrl,
      generatedAt: new Date().toISOString(),
    },
    null,
    2,
  )}\n`,
  "utf8",
);
console.log(
  updateUrl
    ? `Desktop update feed: ${updateUrl}`
    : "Desktop update feed is not configured.",
);
