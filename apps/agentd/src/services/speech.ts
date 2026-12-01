import RPCClient from "@alicloud/pop-core";
import type { SpeechCredentials } from "@canopy-studio/contracts";
import type { CanopyStudioConfig } from "@canopy-studio/config";

interface CreateTokenResponse {
  Token?: {
    Id?: string;
    ExpireTime?: number;
  };
  token?: {
    id?: string;
    expireTime?: number;
  };
}

export class AliyunSpeechService {
  private cached:
    | { token: string; expiresAt: number }
    | null = null;
  private refreshing: Promise<{ token: string; expiresAt: number }> | null =
    null;

  constructor(private readonly config: CanopyStudioConfig["aliyunSpeech"]) {}

  isConfigured(): boolean {
    return Boolean(
      this.config.appKey &&
        this.config.accessKeyId &&
        this.config.accessKeySecret,
    );
  }

  async credentials(): Promise<SpeechCredentials> {
    if (!this.isConfigured()) {
      throw new Error(
        "Aliyun speech recognition is not configured. Set CANOPY_STUDIO_ALIYUN_APP_KEY, CANOPY_STUDIO_ALIYUN_ACCESS_KEY_ID, and CANOPY_STUDIO_ALIYUN_ACCESS_KEY_SECRET.",
      );
    }
    if (this.cached && this.cached.expiresAt - Date.now() > 5 * 60_000) {
      return this.toCredentials(this.cached);
    }
    if (!this.refreshing) {
      this.refreshing = this.createToken().finally(() => {
        this.refreshing = null;
      });
    }
    this.cached = await this.refreshing;
    return this.toCredentials(this.cached);
  }

  private async createToken() {
    const client = new RPCClient({
      accessKeyId: this.config.accessKeyId!,
      accessKeySecret: this.config.accessKeySecret!,
      endpoint: `https://nls-meta.${this.config.region}.aliyuncs.com`,
      apiVersion: "2019-02-28",
    });
    const response = await client.request<CreateTokenResponse>(
      "CreateToken",
      { RegionId: this.config.region },
      { method: "POST", timeout: 15_000 },
    );
    const token = response.Token?.Id ?? response.token?.id;
    const expireTime =
      response.Token?.ExpireTime ?? response.token?.expireTime;
    if (!token || !expireTime) {
      throw new Error("Aliyun returned an invalid speech token.");
    }
    return {
      token,
      expiresAt:
        expireTime < 10_000_000_000 ? expireTime * 1_000 : expireTime,
    };
  }

  private toCredentials(input: {
    token: string;
    expiresAt: number;
  }): SpeechCredentials {
    return {
      provider: "aliyun",
      appKey: this.config.appKey!,
      websocketUrl: this.config.gatewayUrl,
      token: input.token,
      expiresAt: new Date(input.expiresAt).toISOString(),
      format: "pcm",
      sampleRate: 16_000,
    };
  }
}
