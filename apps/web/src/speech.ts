import type { SpeechSession } from "@canopy-studio/contracts";

interface ServerSpeechEvent {
  type?: "ready" | "final" | "error";
  text?: string;
  message?: string;
}

export interface SpeechCallbacks {
  onFinal: (text: string) => void;
  onRecording?: () => void;
  onError?: (error: Error) => void;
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

export class DoubaoSpeechClient {
  private socket: WebSocket | null = null;
  private stream: MediaStream | null = null;
  private context: AudioContext | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private worklet: AudioWorkletNode | null = null;
  private processor: ScriptProcessorNode | null = null;
  private gain: GainNode | null = null;
  private started = false;
  private stopping = false;
  private completed = false;
  private cancelled = false;
  private finalText = "";
  private pendingAudio: ArrayBuffer[] = [];
  private startedResolve: (() => void) | null = null;
  private startedReject: ((error: Error) => void) | null = null;
  private startedTimer: number | null = null;
  private stopResolve: ((text: string) => void) | null = null;
  private stopReject: ((error: Error) => void) | null = null;
  private stopTimer: number | null = null;

  constructor(
    private readonly session: SpeechSession,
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
      this.callbacks.onRecording?.();
      await this.connect();
      await this.waitForStarted();
    } catch (error) {
      this.stopAudio();
      this.socket?.close();
      this.socket = null;
      throw error;
    }
  }

  async stop(): Promise<string> {
    if (this.completed) return this.finalText;
    this.stopping = true;
    this.stopAudio();
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      this.completed = true;
      return this.finalText;
    }
    this.socket.send(JSON.stringify({ type: "stop" }));
    return new Promise<string>((resolve, reject) => {
      this.stopResolve = resolve;
      this.stopReject = reject;
      this.stopTimer = window.setTimeout(() => {
        this.fail(new Error("SPEECH_STOP_TIMEOUT"));
      }, 35_000);
    });
  }

  cancel(): void {
    this.cancelled = true;
    this.stopping = true;
    this.completed = true;
    this.stopAudio();
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify({ type: "cancel" }));
    }
    this.socket?.close();
    this.socket = null;
    this.clearTimers();
  }

  private async connect(): Promise<void> {
    const url = new URL(this.session.websocketUrl, window.location.href);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    const socket = new WebSocket(url);
    this.socket = socket;
    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(
        () => reject(new Error("SPEECH_CONNECT_TIMEOUT")),
        15_000,
      );
      socket.onopen = () => {
        window.clearTimeout(timer);
        resolve();
      };
      socket.onerror = () => {
        window.clearTimeout(timer);
        reject(new Error("SPEECH_CONNECT_FAILED"));
      };
      socket.onmessage = (event) => {
        if (typeof event.data !== "string") return;
        this.handleServerEvent(JSON.parse(event.data) as ServerSpeechEvent);
      };
      socket.onclose = (event) => {
        if (!this.completed && !this.cancelled) {
          const error = new Error(
            event.reason
              ? `SPEECH_CONNECTION_CLOSED: ${event.reason}`
              : "SPEECH_CONNECTION_CLOSED",
          );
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
      }, 20_000);
    });
  }

  private handleServerEvent(event: ServerSpeechEvent): void {
    if (event.type === "ready") {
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
    if (event.type === "final") {
      this.completed = true;
      this.finalText = event.text?.trim() ?? "";
      this.clearTimers();
      this.callbacks.onFinal(this.finalText);
      this.finishStop(null);
      return;
    }
    if (event.type === "error") {
      this.fail(new Error(event.message || "SPEECH_RECOGNITION_FAILED"));
    }
  }

  private fail(error: Error): void {
    if (this.completed) return;
    this.completed = true;
    this.clearTimers();
    this.rejectStart(error);
    this.callbacks.onError?.(error);
    this.finishStop(error);
    this.socket?.close();
    this.socket = null;
  }

  private finishStop(error: Error | null): void {
    if (this.stopTimer !== null) window.clearTimeout(this.stopTimer);
    this.stopTimer = null;
    const resolve = this.stopResolve;
    const reject = this.stopReject;
    this.stopResolve = null;
    this.stopReject = null;
    if (error) reject?.(error);
    else resolve?.(this.finalText);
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

  private clearTimers(): void {
    if (this.startedTimer !== null) window.clearTimeout(this.startedTimer);
    if (this.stopTimer !== null) window.clearTimeout(this.stopTimer);
    this.startedTimer = null;
    this.stopTimer = null;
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
        "/speech-pcm-worklet.js",
        window.location.origin,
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
