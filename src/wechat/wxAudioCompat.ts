/**
 * WeChat Mini Game Native WebAudio Compatibility Wrapper.
 *
 * Wraps `wx.createWebAudioContext()` so every AudioNode factory, AudioParam ramp,
 * BufferSource start/stop, and lifecycle resume/suspend call is strictly guarded
 * against base-library quirks across iOS, Android, HarmonyOS, and WeChat DevTools.
 * Unsupported nodes degrade gracefully (never throwing into the game or touch loop).
 */

function clampFinite(val: number, fallback: number): number {
  return Number.isFinite(val) ? val : fallback;
}

function wrapSafeAudioParam(param: AudioParam | null | undefined, minExpValue = 0.0001): void {
  if (!param || typeof param !== 'object') return;
  const anyParam = param as unknown as Record<string, unknown>;
  if (anyParam.__wxSafeWrapped) return;
  try {
    anyParam.__wxSafeWrapped = true;
  } catch {
    return;
  }

  const origSetVal =
    typeof param.setValueAtTime === 'function' ? param.setValueAtTime.bind(param) : null;
  const origLinRamp =
    typeof param.linearRampToValueAtTime === 'function'
      ? param.linearRampToValueAtTime.bind(param)
      : null;
  const origExpRamp =
    typeof param.exponentialRampToValueAtTime === 'function'
      ? param.exponentialRampToValueAtTime.bind(param)
      : null;
  const origSetTarget =
    typeof param.setTargetAtTime === 'function' ? param.setTargetAtTime.bind(param) : null;

  try {
    anyParam.setValueAtTime = (value: number, startTime: number) => {
      const safeVal = clampFinite(value, 0);
      const safeTime = Math.max(0, clampFinite(startTime, 0));
      if (origSetVal) {
        try {
          return origSetVal(safeVal, safeTime);
        } catch {
          // Fallback to direct assignment
        }
      }
      try {
        param.value = safeVal;
      } catch {
        // Ignore read-only param errors
      }
      return param;
    };

    anyParam.linearRampToValueAtTime = (value: number, endTime: number) => {
      const safeVal = clampFinite(value, 0);
      const safeTime = Math.max(0, clampFinite(endTime, 0));
      if (origLinRamp) {
        try {
          return origLinRamp(safeVal, safeTime);
        } catch {
          // Fallback
        }
      }
      if (origSetVal) {
        try {
          return origSetVal(safeVal, safeTime);
        } catch {
          // Fallback
        }
      }
      try {
        param.value = safeVal;
      } catch {
        // Ignore
      }
      return param;
    };

    anyParam.exponentialRampToValueAtTime = (value: number, endTime: number) => {
      // Strictly positive target prevents RangeError on WeChat iOS/Android native WebAudio
      const safeVal = Math.max(minExpValue, clampFinite(value, minExpValue));
      const safeTime = Math.max(0, clampFinite(endTime, 0));
      if (origExpRamp) {
        try {
          return origExpRamp(safeVal, safeTime);
        } catch {
          // Fall back to linear ramp if exponential ramp fails on this base library
        }
      }
      if (origLinRamp) {
        try {
          return origLinRamp(safeVal, safeTime);
        } catch {
          // Fallback
        }
      }
      try {
        param.value = safeVal;
      } catch {
        // Ignore
      }
      return param;
    };

    anyParam.setTargetAtTime = (target: number, startTime: number, timeConstant: number) => {
      const safeTarget = clampFinite(target, 0);
      const safeTime = Math.max(0, clampFinite(startTime, 0));
      const safeTc = Math.max(0.005, clampFinite(timeConstant, 0.05));
      if (origSetTarget) {
        try {
          return origSetTarget(safeTarget, safeTime, safeTc);
        } catch {
          // Fallback
        }
      }
      if (origLinRamp) {
        try {
          return origLinRamp(safeTarget, safeTime + Math.max(0.04, safeTc * 2));
        } catch {
          // Fallback
        }
      }
      try {
        param.value = safeTarget;
      } catch {
        // Ignore
      }
      return param;
    };
  } catch {
    // Ignore non-configurable AudioParam objects
  }
}

function wrapSafeNodeConnect<T extends AudioNode>(node: T): T {
  const anyNode = node as unknown as Record<string, unknown>;
  if (anyNode.__wxConnectWrapped) return node;
  try {
    anyNode.__wxConnectWrapped = true;
    const origConnect = typeof node.connect === 'function' ? node.connect.bind(node) : null;
    if (origConnect) {
      anyNode.connect = (dest: AudioNode | AudioParam, ...rest: unknown[]) => {
        if (!dest) return dest;
        try {
          return (origConnect as (...args: unknown[]) => unknown)(dest, ...rest);
        } catch {
          return dest;
        }
      };
    }
  } catch {
    // Ignore non-configurable node
  }
  return node;
}

function createSilentFallbackParam(initial = 0): AudioParam {
  const fake = {
    value: initial,
    setValueAtTime(v: number) {
      this.value = v;
      return this;
    },
    linearRampToValueAtTime(v: number) {
      this.value = v;
      return this;
    },
    exponentialRampToValueAtTime(v: number) {
      this.value = v;
      return this;
    },
    setTargetAtTime(v: number) {
      this.value = v;
      return this;
    },
    cancelScheduledValues() {
      return this;
    },
  };
  return fake as unknown as AudioParam;
}

function createNoopGainNode(): GainNode {
  return {
    gain: createSilentFallbackParam(1),
    connect: (dest: AudioNode) => dest,
    disconnect: () => {},
  } as unknown as GainNode;
}

function createNoopFilterNode(passthrough?: GainNode): BiquadFilterNode {
  return {
    type: 'lowpass',
    frequency: createSilentFallbackParam(1000),
    Q: createSilentFallbackParam(1),
    gain: createSilentFallbackParam(0),
    detune: createSilentFallbackParam(0),
    connect: (dest: AudioNode) => (passthrough ? passthrough.connect(dest) : dest),
    disconnect: () => passthrough?.disconnect?.(),
  } as unknown as BiquadFilterNode;
}

function createNoopOscillatorNode(): OscillatorNode {
  return {
    type: 'sine',
    frequency: createSilentFallbackParam(440),
    detune: createSilentFallbackParam(0),
    connect: (dest: AudioNode) => dest,
    disconnect: () => {},
    start: () => {},
    stop: () => {},
  } as unknown as OscillatorNode;
}

function createNoopBufferSourceNode(): AudioBufferSourceNode {
  return {
    buffer: null,
    loop: false,
    playbackRate: createSilentFallbackParam(1),
    connect: (dest: AudioNode) => dest,
    disconnect: () => {},
    start: () => {},
    stop: () => {},
  } as unknown as AudioBufferSourceNode;
}

/**
 * Wraps a native WeChat `wx.createWebAudioContext()` instance in a defensive compatibility adapter.
 */
export function wrapSafeWeChatAudioContext(rawCtx: AudioContext | null | undefined): AudioContext | null {
  if (!rawCtx) return null;

  const wrapper: Record<string, unknown> = {
    get state() {
      try {
        return rawCtx.state ?? 'running';
      } catch {
        return 'running';
      }
    },
    get currentTime() {
      try {
        const t = rawCtx.currentTime;
        return Number.isFinite(t) && t >= 0 ? t : 0;
      } catch {
        return 0;
      }
    },
    get sampleRate() {
      try {
        const sr = rawCtx.sampleRate;
        return Number.isFinite(sr) && sr >= 8000 ? sr : 44100;
      } catch {
        return 44100;
      }
    },
    get destination() {
      try {
        return rawCtx.destination;
      } catch {
        return createNoopGainNode();
      }
    },

    resume() {
      try {
        if (typeof rawCtx.resume === 'function') {
          const res = rawCtx.resume();
          if (res && typeof (res as Promise<void>).catch === 'function') {
            return (res as Promise<void>).catch(() => {});
          }
        }
      } catch {
        // Ignore
      }
      return Promise.resolve();
    },

    suspend() {
      try {
        if (typeof rawCtx.suspend === 'function') {
          const res = rawCtx.suspend();
          if (res && typeof (res as Promise<void>).catch === 'function') {
            return (res as Promise<void>).catch(() => {});
          }
        }
      } catch {
        // Ignore
      }
      return Promise.resolve();
    },

    createGain(): GainNode {
      try {
        const node = rawCtx.createGain();
        wrapSafeAudioParam(node.gain);
        return wrapSafeNodeConnect(node);
      } catch {
        return createNoopGainNode();
      }
    },

    createOscillator(): OscillatorNode {
      try {
        const osc = rawCtx.createOscillator();
        wrapSafeAudioParam(osc.frequency, 1);
        wrapSafeAudioParam(osc.detune);
        wrapSafeNodeConnect(osc);
        const origStart = typeof osc.start === 'function' ? osc.start.bind(osc) : null;
        const origStop = typeof osc.stop === 'function' ? osc.stop.bind(osc) : null;
        const anyOsc = osc as unknown as Record<string, unknown>;
        anyOsc.start = (when?: number) => {
          if (!origStart) return;
          try {
            if (when === undefined) origStart();
            else origStart(Math.max(0, clampFinite(when, 0)));
          } catch {
            try {
              origStart();
            } catch {
              // Ignore
            }
          }
        };
        anyOsc.stop = (when?: number) => {
          if (!origStop) return;
          try {
            if (when === undefined) origStop();
            else origStop(Math.max(0, clampFinite(when, 0)));
          } catch {
            // Ignore
          }
        };
        return osc;
      } catch {
        return createNoopOscillatorNode();
      }
    },

    createBiquadFilter(): BiquadFilterNode {
      try {
        if (typeof rawCtx.createBiquadFilter === 'function') {
          const flt = rawCtx.createBiquadFilter();
          wrapSafeAudioParam(flt.frequency, 20);
          wrapSafeAudioParam(flt.Q, 0.001);
          wrapSafeAudioParam(flt.gain);
          return wrapSafeNodeConnect(flt);
        }
      } catch {
        // Degrade to transparent passthrough gain node
      }
      try {
        const pass = rawCtx.createGain();
        wrapSafeNodeConnect(pass);
        return createNoopFilterNode(pass);
      } catch {
        return createNoopFilterNode();
      }
    },

    createBuffer(channels: number, length: number, sampleRate: number): AudioBuffer {
      const safeLen = Math.max(128, Math.round(clampFinite(length, 44100)));
      const safeSr = Math.max(8000, Math.round(clampFinite(sampleRate, 44100)));
      const buf = rawCtx.createBuffer(Math.max(1, channels), safeLen, safeSr);
      return buf;
    },

    createBufferSource(): AudioBufferSourceNode {
      try {
        const src = rawCtx.createBufferSource();
        wrapSafeAudioParam(src.playbackRate, 0.01);
        wrapSafeNodeConnect(src);
        const origStart = typeof src.start === 'function' ? src.start.bind(src) : null;
        const origStop = typeof src.stop === 'function' ? src.stop.bind(src) : null;
        const anySrc = src as unknown as Record<string, unknown>;
        anySrc.start = (when?: number, offset?: number, duration?: number) => {
          if (!origStart) return;
          const safeWhen = when === undefined ? 0 : Math.max(0, clampFinite(when, 0));
          const bufDur =
            src.buffer && Number.isFinite(src.buffer.duration) && src.buffer.duration > 0.05
              ? src.buffer.duration
              : 0;
          const safeOffset =
            offset !== undefined && bufDur > 0
              ? Math.max(0, Math.min(bufDur - 0.02, clampFinite(offset, 0)))
              : undefined;
          try {
            if (duration !== undefined && safeOffset !== undefined) {
              origStart(safeWhen, safeOffset, Math.max(0.01, clampFinite(duration, 0.05)));
            } else if (safeOffset !== undefined) {
              origStart(safeWhen, safeOffset);
            } else if (when !== undefined) {
              origStart(safeWhen);
            } else {
              origStart();
            }
          } catch {
            // Fallback for WeChat base libraries that reject offset parameter
            try {
              origStart(safeWhen);
            } catch {
              try {
                origStart();
              } catch {
                // Ignore
              }
            }
          }
        };
        anySrc.stop = (when?: number) => {
          if (!origStop) return;
          try {
            if (when === undefined) origStop();
            else origStop(Math.max(0, clampFinite(when, 0)));
          } catch {
            // Ignore
          }
        };
        return src;
      } catch {
        return createNoopBufferSourceNode();
      }
    },
  };

  // Optional nodes: expose ONLY if supported and verified not to throw
  if (typeof rawCtx.createDelay === 'function') {
    wrapper.createDelay = (maxDelayTime?: number) => {
      const node = rawCtx.createDelay(maxDelayTime);
      wrapSafeAudioParam(node.delayTime, 0);
      return wrapSafeNodeConnect(node);
    };
  }
  if (typeof rawCtx.createStereoPanner === 'function') {
    wrapper.createStereoPanner = () => {
      const node = rawCtx.createStereoPanner();
      wrapSafeAudioParam(node.pan, -1);
      return wrapSafeNodeConnect(node);
    };
  }
  if (typeof rawCtx.createDynamicsCompressor === 'function') {
    wrapper.createDynamicsCompressor = () => {
      const node = rawCtx.createDynamicsCompressor();
      wrapSafeAudioParam(node.threshold);
      wrapSafeAudioParam(node.knee);
      wrapSafeAudioParam(node.ratio);
      wrapSafeAudioParam(node.attack);
      wrapSafeAudioParam(node.release);
      return wrapSafeNodeConnect(node);
    };
  }

  return wrapper as unknown as AudioContext;
}
