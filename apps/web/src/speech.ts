import type { SpeechCredentials } from "@canopy-studio/contracts";

interface AliyunSpeechEvent {
  header?: {
    name?: string;
    status?: number;
    status_message?: string;
    status_text?: string;
  };
  payload?: {
    index?: number;
    result?: string;
    session_id?: string;
  };
}

export interface SpeechCallbacks {
  onPartial: (text: string) => void;
  onFinal: (text: string) => void;
  onError?: (error: Error) => void;
}

function messageId() {
  if (typeof crypto.randomUUID === "function") {
    return crypto.randomUUID().replace(/-/g, "");
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto.getRandomValues === "function") {
    crypto.getRandomValues(bytes);
  } else {
    for (let index = 0; index < bytes.length; index += 1) {
      bytes[index] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (value) =>
    value.toString(16).padStart(2, "0"),
  ).join("");
}

function downsample(
  input: Float32Array,
  inputRate: number,
  outputRate = 16_000,
): Float32Array {
  if (inputRate === outputRate) return input;
  const ratio = inputRate / outputRate;
  const length = Math.floor(input.length / ratio);
  const output = new Float32Array(length);
  for (let index = 0; index < length; index += 1) {
    const start = Math.floor(index * ratio);
    const end = Math.min(Math.floor((index + 1) * ratio), input.length);
    let sum = 0;
    for (let source = start; source < end; source += 1) {
      sum += input[source] ?? 0;
    }
    output[index] = sum / Math.max(1, end - start);
  }
  return output;
}

function pcm16(input: Float32Array): ArrayBuffer {
  const output = new Int16Array(input.length);
  for (let index = 0; index < input.length; index += 1) {
    const sample = Math.max(-1, Math.min(1, input[index] ?? 0));
    output[index] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
  }
  return output.buffer;
}

export class AliyunRealtimeSpeech {
  private socket: WebSocket | null = null;
  private stream: MediaStream | null = null;
  private context: AudioContext | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private worklet: AudioWorkletNode | null = null;
  private processor: ScriptProcessorNode | null = null;
  private gain: GainNode | null = null;
  private taskId = messageId();
  private started = false;
  private stopping = false;
  private completed = false;
  private cancelled = false;
  private pendingAudio: ArrayBuffer[] = [];
  private sentenceResults = new Map<number, string>();
  private partial = "";
  private stopResolve: ((text: string) => void) | null = null;
  private stopReject: ((error: Error) => void) | null = null;
  private stopTimer: number | null = null;
  private startedResolve: (() => void) | null = null;
  private startedReject: ((error: Error) => void) | null = null;
  private startedTimer: number | null = null;

  constructor(
    private readonly credentials: SpeechCredentials,
    private readonly callbacks: SpeechCallbacks,
  ) {}

  async start(): Promise<void> {
    if (!window.isSecureContext) {
      throw new Error("SECURE_CONTEXT_REQUIRED");
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error("MICROPHONE_UNAVAILABLE");
    }
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
    try {
      await this.setupAudio();
      await this.connect();
      await this.waitForStarted();
    } catch (error) {
      this.stopAudio();
      throw error;
    }
  }

  async stop(): Promise<string> {
    if (this.completed) return this.finalText();
    this.stopping = true;
    this.stopAudio();
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      this.completed = true;
      return this.finalText();
    }
    if (this.started) {
      this.sendControl("StopTranscription");
    }
    return new Promise<string>((resolve, reject) => {
      this.stopResolve = resolve;
      this.stopReject = reject;
      this.stopTimer = window.setTimeout(() => {
        this.finishStop(new Error("SPEECH_STOP_TIMEOUT"));
      }, 10_000);
    });
  }

  cancel(): void {
    this.cancelled = true;
    this.stopping = true;
    this.completed = true;
    this.stopAudio();
    this.socket?.close();
    this.socket = null;
    if (this.stopTimer !== null) window.clearTimeout(this.stopTimer);
    this.stopTimer = null;
  }

  private async connect(): Promise<void> {
    const separator = this.credentials.websocketUrl.includes("?") ? "&" : "?";
    const socket = new WebSocket(
      `${this.credentials.websocketUrl}${separator}token=${encodeURIComponent(this.credentials.token)}`,
    );
    this.socket = socket;
    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(
        () => reject(new Error("SPEECH_CONNECT_TIMEOUT")),
        10_000,
      );
      socket.onopen = () => {
        window.clearTimeout(timer);
        this.sendControl("StartTranscription");
        resolve();
      };
      socket.onerror = () => {
        window.clearTimeout(timer);
        reject(new Error("SPEECH_CONNECT_FAILED"));
      };
      socket.onmessage = (event) => {
        if (typeof event.data === "string") {
          this.handleServerEvent(JSON.parse(event.data) as AliyunSpeechEvent);
        }
      };
      socket.onclose = () => {
        if (!this.completed && !this.cancelled) {
          const error = new Error("SPEECH_CONNECTION_CLOSED");
          this.rejectStart(error);
          this.callbacks.onError?.(error);
          this.finishStop(error);
        }
      };
    });
  }

  private waitForStarted(): Promise<void> {
    if (this.started) return Promise.resolve();
    return new Promise<void>((resolve, reject) => {
      this.startedResolve = resolve;
      this.startedReject = reject;
      this.startedTimer = window.setTimeout(() => {
        this.rejectStart(new Error("SPEECH_START_TIMEOUT"));
      }, 10_000);
    });
  }

  private sendControl(
    name: "StartTranscription" | "StopTranscription",
  ): void {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) return;
    this.socket.send(
      JSON.stringify({
        header: {
          appkey: this.credentials.appKey,
          message_id: messageId(),
          task_id: this.taskId,
          namespace: "SpeechTranscriber",
          name,
        },
        payload:
          name === "StartTranscription"
            ? {
                format: "pcm",
                sample_rate: this.credentials.sampleRate,
                enable_intermediate_result: true,
                enable_punctuation_prediction: true,
                enable_inverse_text_normalization: true,
              }
            : {},
      }),
    );
  }

  private handleServerEvent(event: AliyunSpeechEvent): void {
    const name = event.header?.name;
    if (name === "TranscriptionStarted") {
      this.started = true;
      if (this.startedTimer !== null) {
        window.clearTimeout(this.startedTimer);
      }
      this.startedTimer = null;
      this.startedResolve?.();
      this.startedResolve = null;
      this.startedReject = null;
      for (const chunk of this.pendingAudio) this.socket?.send(chunk);
      this.pendingAudio = [];
      return;
    }
    if (name === "TranscriptionResultChanged") {
      this.partial = event.payload?.result?.trim() ?? "";
      this.callbacks.onPartial(this.displayText());
      return;
    }
    if (name === "SentenceEnd") {
      const index = event.payload?.index;
      const result = event.payload?.result?.trim();
      if (typeof index === "number" && result) {
        this.sentenceResults.set(index, result);
      }
      this.partial = "";
      this.callbacks.onPartial(this.displayText());
      return;
    }
    if (name === "TranscriptionCompleted") {
      this.completed = true;
      const text = this.finalText();
      this.callbacks.onFinal(text);
      this.finishStop(null);
      this.socket?.close();
      return;
    }
    if (name === "TaskFailed") {
      const message =
        event.header?.status_message ??
        event.header?.status_text ??
        "Aliyun speech recognition failed.";
      const error = new Error(message);
      this.rejectStart(error);
      this.callbacks.onError?.(error);
      this.finishStop(error);
    }
  }

  private finalText(): string {
    return [...this.sentenceResults.entries()]
      .sort(([left], [right]) => left - right)
      .map(([, value]) => value)
      .join("")
      .trim();
  }

  private displayText(): string {
    return `${this.finalText()}${this.partial}`.trim();
  }

  private finishStop(error: Error | null): void {
    if (this.stopTimer !== null) window.clearTimeout(this.stopTimer);
    this.stopTimer = null;
    const resolve = this.stopResolve;
    const reject = this.stopReject;
    this.stopResolve = null;
    this.stopReject = null;
    if (error) reject?.(error);
    else resolve?.(this.finalText());
  }

  private rejectStart(error: Error): void {
    if (this.startedTimer !== null) {
      window.clearTimeout(this.startedTimer);
    }
    this.startedTimer = null;
    this.startedReject?.(error);
    this.startedResolve = null;
    this.startedReject = null;
  }

  private async setupAudio(): Promise<void> {
    if (!this.stream) throw new Error("MICROPHONE_UNAVAILABLE");
    const AudioContextClass =
      window.AudioContext ??
      (window as typeof window & { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioContextClass) throw new Error("AUDIO_CONTEXT_UNAVAILABLE");
    const context = new AudioContextClass();
    this.context = context;
    await context.resume();
    this.source = context.createMediaStreamSource(this.stream);
    this.gain = context.createGain();
    this.gain.gain.value = 0;
    this.gain.connect(context.destination);

    if (context.audioWorklet) {
      const workletUrl = new URL(
        "speech-pcm-worklet.js",
        window.location.href,
      ).toString();
      await context.audioWorklet.addModule(workletUrl);
      this.worklet = new AudioWorkletNode(context, "canopy-studio-pcm-capture");
      this.worklet.port.onmessage = (event) => {
        this.sendAudio(event.data as Float32Array);
      };
      this.source.connect(this.worklet);
      this.worklet.connect(this.gain);
      return;
    }

    const bufferSize = Math.max(
      2048,
      Math.round(context.sampleRate * 0.1),
    );
    this.processor = context.createScriptProcessor(bufferSize, 1, 1);
    this.processor.onaudioprocess = (event) => {
      const input = event.inputBuffer.getChannelData(0);
      this.sendAudio(
        downsample(new Float32Array(input), context.sampleRate),
      );
    };
    this.source.connect(this.processor);
    this.processor.connect(this.gain);
  }

  private sendAudio(input: Float32Array): void {
    if (this.stopping || this.completed || !this.socket) return;
    const chunk = pcm16(input);
    if (this.started && this.socket.readyState === WebSocket.OPEN) {
      this.socket.send(chunk);
    } else {
      this.pendingAudio.push(chunk);
    }
  }

  private stopAudio(): void {
    if (this.worklet) {
      this.worklet.port.onmessage = null;
      this.worklet.disconnect();
    }
    if (this.processor) {
      this.processor.onaudioprocess = null;
      this.processor.disconnect();
    }
    this.source?.disconnect();
    this.gain?.disconnect();
    for (const track of this.stream?.getTracks() ?? []) track.stop();
    void this.context?.close();
    this.worklet = null;
    this.processor = null;
    this.source = null;
    this.gain = null;
    this.context = null;
    this.stream = null;
  }
}
