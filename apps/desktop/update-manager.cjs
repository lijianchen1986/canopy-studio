"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { autoUpdater } = require("electron-updater");
const {
  compareVersions,
  normalizeUpdateBaseUrl,
  normalizeUpdateProgress,
  readPublicKey,
  resolveUpdateUrl,
  sha256File,
  validateManifest,
  verifyManifestSignature,
} = require("./update-utils.cjs");

const DEFAULT_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1_000;
const SAFE_RESTART_POLL_MS = 60_000;
const PROGRESS_UPDATE_INTERVAL_MS = 250;

function baseStatus(currentVersion, enabled) {
  return {
    state: enabled ? "idle" : "disabled",
    currentVersion,
    availableVersion: null,
    progress: null,
    transferredBytes: null,
    totalBytes: null,
    bytesPerSecond: null,
    etaSeconds: null,
    notes: "",
    message: enabled ? "" : "Update server is not configured.",
  };
}

class UpdateManager {
  constructor(options) {
    this.options = options;
    this.status = baseStatus(options.currentVersion, Boolean(options.baseUrl));
    this.manifest = null;
    this.readyDialogShown = false;
    this.checking = false;
    this.installPreparing = false;
    this.timer = null;
    this.safeRestartTimer = null;
    this.progressTimer = null;
    this.pendingProgress = null;
    this.lastProgressBroadcastAt = 0;
    this.configureUpdater();
  }

  getStatus() {
    return { ...this.status };
  }

  setStatus(patch) {
    const nextState = patch.state ?? this.status.state;
    if (nextState !== "downloading") {
      this.clearQueuedProgress();
    }
    this.status = {
      ...this.status,
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    this.options.onStatus?.(this.getStatus());
  }

  clearQueuedProgress() {
    if (this.progressTimer) clearTimeout(this.progressTimer);
    this.progressTimer = null;
    this.pendingProgress = null;
  }

  queueProgress(progress) {
    if (this.status.state !== "downloading") return;
    this.pendingProgress = normalizeUpdateProgress(
      progress,
      this.status.bytesPerSecond,
    );
    const elapsed = Date.now() - this.lastProgressBroadcastAt;
    const delay = Math.max(0, PROGRESS_UPDATE_INTERVAL_MS - elapsed);
    if (delay === 0 || this.pendingProgress.progress >= 100) {
      this.flushQueuedProgress();
      return;
    }
    if (this.progressTimer) return;
    this.progressTimer = setTimeout(() => {
      this.progressTimer = null;
      this.flushQueuedProgress();
    }, delay);
    this.progressTimer.unref?.();
  }

  flushQueuedProgress() {
    const progress = this.pendingProgress;
    this.clearQueuedProgress();
    if (!progress || this.status.state !== "downloading") return;
    this.lastProgressBroadcastAt = Date.now();
    this.setStatus({
      state: "downloading",
      ...progress,
      message: "Downloading update.",
    });
  }

  configureUpdater() {
    if (!this.options.baseUrl) return;
    const baseUrl = normalizeUpdateBaseUrl(this.options.baseUrl);
    this.baseUrl = baseUrl;
    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = false;
    autoUpdater.autoRunAppAfterInstall = true;
    autoUpdater.disableDifferentialDownload = true;
    autoUpdater.disableWebInstaller = true;
    autoUpdater.setFeedURL({ provider: "generic", url: baseUrl });
    autoUpdater.verifyUpdateCodeSignature = async (_publishers, installerPath) => {
      if (!this.manifest) return "No verified update manifest is available.";
      const actual = await sha256File(installerPath);
      return actual === this.manifest.sha256
        ? null
        : "The downloaded update does not match the signed manifest.";
    };

    autoUpdater.on("checking-for-update", () => {
      if (["idle", "up-to-date", "error"].includes(this.status.state)) {
        this.setStatus({
          state: "checking",
          message: "Checking for updates.",
        });
      }
    });
    autoUpdater.on("update-available", (info) => {
      this.setStatus({
        state: "downloading",
        availableVersion: info.version,
        progress: 0,
        transferredBytes: 0,
        totalBytes: null,
        bytesPerSecond: null,
        etaSeconds: null,
        notes: this.manifest?.notes ?? "",
        message: "Downloading update.",
      });
    });
    autoUpdater.on("update-not-available", () => {
      if (this.status.state !== "downloaded") {
        this.setStatus({
          state: "up-to-date",
          availableVersion: null,
          progress: null,
          transferredBytes: null,
          totalBytes: null,
          bytesPerSecond: null,
          etaSeconds: null,
          notes: "",
          message: "Canopy Studio is up to date.",
        });
      }
    });
    autoUpdater.on("download-progress", (progress) => {
      this.queueProgress(progress);
    });
    autoUpdater.on("update-downloaded", (event) => {
      void this.handleDownloaded(event);
    });
    autoUpdater.on("error", (error) => {
      this.setStatus({
        state: "error",
        progress: null,
        message: error instanceof Error ? error.message : String(error),
      });
    });
  }

  start() {
    if (!this.baseUrl) return;
    this.timer = setTimeout(() => {
      void this.check(false);
    }, this.options.initialDelayMs ?? 20_000);
    this.timer.unref?.();
    this.interval = setInterval(
      () => void this.check(false),
      this.options.checkIntervalMs ?? DEFAULT_CHECK_INTERVAL_MS,
    );
    this.interval.unref?.();
  }

  async fetchVerifiedManifest() {
    const manifestUrl = resolveUpdateUrl(this.baseUrl, "latest.json");
    const signatureUrl = `${manifestUrl}.sig`;
    const fetchImpl = this.options.fetch ?? fetch;
    const [manifestResponse, signatureResponse] = await Promise.all([
      fetchImpl(manifestUrl),
      fetchImpl(signatureUrl),
    ]);
    if (!manifestResponse.ok || !signatureResponse.ok) {
      throw new Error(
        `Unable to read update metadata (${manifestResponse.status}/${signatureResponse.status}).`,
      );
    }
    const manifestBytes = Buffer.from(await manifestResponse.arrayBuffer());
    const signatureText = await signatureResponse.text();
    const publicKey = readPublicKey(this.options.publicKeyPath);
    if (!verifyManifestSignature(manifestBytes, signatureText, publicKey)) {
      throw new Error("The update manifest signature is invalid.");
    }
    return validateManifest(JSON.parse(manifestBytes.toString("utf8")));
  }

  async check(manual = false) {
    if (!this.baseUrl || this.checking) return this.getStatus();
    if (this.status.state === "downloaded") return this.getStatus();
    this.checking = true;
    this.setStatus({
      state: "checking",
      progress: null,
      transferredBytes: null,
      totalBytes: null,
      bytesPerSecond: null,
      etaSeconds: null,
      notes: "",
      message: manual ? "Checking for updates." : "",
    });
    try {
      const manifest = await this.fetchVerifiedManifest();
      if (
        manifest.minimumVersion &&
        compareVersions(this.options.currentVersion, manifest.minimumVersion) < 0
      ) {
        throw new Error(
          `This installation is too old to upgrade directly. Install Canopy Studio ${manifest.minimumVersion} first.`,
        );
      }
      if (
        compareVersions(manifest.version, this.options.currentVersion) <= 0
      ) {
        this.setStatus({
          state: "up-to-date",
          availableVersion: null,
          progress: null,
          transferredBytes: null,
          totalBytes: null,
          bytesPerSecond: null,
          etaSeconds: null,
          notes: "",
          message: "Canopy Studio is up to date.",
        });
        return this.getStatus();
      }
      this.manifest = manifest;
      this.setStatus({
        state: "downloading",
        availableVersion: manifest.version,
        progress: 0,
        transferredBytes: 0,
        totalBytes: null,
        bytesPerSecond: null,
        etaSeconds: null,
        notes: manifest.notes,
        message: "Downloading update.",
      });
      await autoUpdater.checkForUpdates();
      return this.getStatus();
    } catch (error) {
      this.setStatus({
        state: "error",
        progress: null,
        message: error instanceof Error ? error.message : String(error),
      });
      return this.getStatus();
    } finally {
      this.checking = false;
    }
  }

  async handleDownloaded(event) {
    try {
      if (!this.manifest) {
        throw new Error("Update metadata is unavailable.");
      }
      if (event.version !== this.manifest.version) {
        throw new Error("The downloaded update version does not match the manifest.");
      }
      this.setStatus({
        state: "verifying",
        availableVersion: this.manifest.version,
        progress: 100,
        bytesPerSecond: null,
        etaSeconds: 0,
        notes: this.manifest.notes,
        message: "Verifying the downloaded update.",
      });
      const actual = await sha256File(event.downloadedFile);
      if (actual !== this.manifest.sha256) {
        try {
          fs.rmSync(event.downloadedFile, { force: true });
        } catch {
          // The updater will clean its cache later.
        }
        throw new Error("The downloaded update failed integrity verification.");
      }
      this.downloadedFile = event.downloadedFile;
      await this.offerInstall();
    } catch (error) {
      this.setStatus({
        state: "error",
        progress: null,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  async offerInstall() {
    let safe = false;
    try {
      safe = await this.options.isSafeToRestart();
    } catch (error) {
      this.options.onLog?.(
        "warn",
        `Unable to confirm restart safety: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
    if (!safe) {
      this.setStatus({
        state: "deferred",
        availableVersion: this.manifest.version,
        progress: 100,
        bytesPerSecond: null,
        etaSeconds: 0,
        notes: this.manifest.notes,
        message: "Waiting for active tasks to finish.",
      });
      if (!this.safeRestartTimer) {
        this.safeRestartTimer = setInterval(() => {
          void this.offerInstall();
        }, SAFE_RESTART_POLL_MS);
        this.safeRestartTimer.unref?.();
      }
      return;
    }
    if (this.safeRestartTimer) clearInterval(this.safeRestartTimer);
    this.safeRestartTimer = null;
    this.setStatus({
      state: "downloaded",
      availableVersion: this.manifest.version,
      progress: 100,
      bytesPerSecond: null,
      etaSeconds: 0,
      notes: this.manifest.notes,
      message: "Ready to restart and install.",
    });
    if (!this.readyDialogShown) {
      this.readyDialogShown = true;
      this.options.onReady?.(this.getStatus());
    }
  }

  async install() {
    if (this.status.state !== "downloaded" || !this.manifest) {
      throw new Error("No verified update is ready to install.");
    }
    if (!(await this.options.isSafeToRestart())) {
      await this.offerInstall();
      throw new Error("Finish or stop active tasks before installing the update.");
    }
    if (this.installPreparing) return this.getStatus();
    this.installPreparing = true;
    this.setStatus({
      state: "installing",
      progress: 100,
      bytesPerSecond: null,
      etaSeconds: 0,
      message: "Preparing to restart and install.",
    });
    try {
      await this.options.prepareForInstall();
      autoUpdater.quitAndInstall(false, true);
      return this.getStatus();
    } catch (error) {
      this.installPreparing = false;
      this.setStatus({
        state: "downloaded",
        message: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
  }
}

module.exports = { UpdateManager };
