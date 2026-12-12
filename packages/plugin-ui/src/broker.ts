export { createElement } from './jsx-runtime.ts';

export const BROKER_API_VERSION = 1;

/** Host-emitted event topics: subscribe to be notified when the host
 * frontend locale or theme changes. The event data is the new value. */
export const HOST_LOCALE_TOPIC = 'host.locale';
export const HOST_THEME_TOPIC = 'host.theme';
/** Host-emitted topic carrying a tour id the host catalog asked the plugin
 * to run. Subscribe before announcing guides so no start is ever lost. */
export const HOST_TOUR_START_TOPIC = 'host.tour-start';

export interface PluginGuideInfo {
  /** Stable slug matching the tour the frame runs, lowercase letters/digits/dashes. */
  id: string;
  /** Short title in the host's current locale (re-announce on locale changes). */
  title: string;
  description: string;
  steps: number;
}

export interface ActionOptionItem {
  value: string;
  label: string;
  disabled?: boolean;
}

export type BrokerMethod =
  | 'settings.get'
  | 'settings.set'
  | 'actions.execute'
  | 'options.get'
  | 'events.subscribe'
  | 'events.unsubscribe'
  | 'media.pick'
  | 'host.locale'
  | 'host.theme'
  | 'guides.announce';

export interface BrokerRequest {
  apiVersion: number;
  id: string;
  method: BrokerMethod;
  params: Record<string, unknown>;
}

export type BrokerResponse =
  | { apiVersion: number; id: string; ok: true; result: unknown }
  | { apiVersion: number; id: string; ok: false; error: string };

export interface BrokerEvent {
  apiVersion: number;
  event: string;
  data: unknown;
}

export interface ActionOutcome {
  actionType: string;
  ok: boolean;
  summary: string;
  logs: string[];
  durationMs: number;
  error?: string | null;
}

export interface OptionsResult {
  options: ActionOptionItem[];
  selected: string | null;
}

export type Unsubscribe = () => void;
export interface MediaPickOptions {
  mode?: 'file' | 'directory';
  kind?: 'audio' | 'video' | 'image' | 'other';
  title?: string;
  initialDirectory?: string;
  extensions?: string[];
}

export interface MediaFileResult {
  referenceVersion: number;
  path: string;
  directory: string;
  name: string;
  extension: string;
  kind?: string;
  sizeBytes: number;
  modifiedAt?: number;
  mimeType?: string;
}

export type MediaPickResult =
  | { type: 'file'; file: MediaFileResult }
  | { type: 'directory'; directory: { referenceVersion: number; path: string; name: string } };

export interface NativeTikTools {
  settings: {
    get(): Promise<Record<string, unknown>>;
    set(values: Record<string, unknown>): Promise<Record<string, unknown>>;
  };
  actions: {
    execute(action: string, config: Record<string, unknown>): Promise<ActionOutcome>;
  };
  options: {
    get(source: string, refresh?: boolean, context?: Record<string, unknown>): Promise<OptionsResult>;
  };
  events: {
    subscribe(topics: string[], listener: (event: string, data: unknown) => void): Unsubscribe;
  };
  media?: {
    pick(options?: MediaPickOptions): Promise<unknown>;
  };
  host: {
    locale(): Promise<string>;
    theme(): Promise<string>;
  };
}

declare global {
  interface Window {
    /** Injected by the TikTools host into plugin pages; absent in iframes. */
    tiktools?: NativeTikTools;
  }
}

function nativeApi(): NativeTikTools | undefined {
  const candidate = window.tiktools;
  if (!candidate || typeof candidate !== 'object') return undefined;
  if (
    !candidate.settings ||
    !candidate.actions ||
    !candidate.options ||
    !candidate.events ||
    !candidate.host
  ) {
    return undefined;
  }
  return candidate;
}

const PACKAGED_HOST_ORIGINS = new Set([
  'tiktools://app',
  'http://tiktools.app',
  'http://tiktools.localhost',
]);

function isLoopbackHostOrigin(origin: string): boolean {
  try {
    const url = new URL(origin);
    return url.protocol === 'http:' && (url.hostname === '127.0.0.1' || url.hostname === 'localhost');
  } catch {
    return false;
  }
}

function isFirstPartyHostOrigin(origin: string): boolean {
  return PACKAGED_HOST_ORIGINS.has(origin) || isLoopbackHostOrigin(origin);
}

// The host tracks topics per iframe. A versioned slot is shared by the
// legacy standalone broker and the package module loaded in the same frame.
const FRAME_TOPICS = Symbol.for('tiktools.broker.frame-topics.v1');
const FRAME_TOPIC_REPLY_TIMEOUT_MS = 31_000;
// Keep cleanup retries finite; never spin on a busy or unreachable host.
const FRAME_TOPIC_RELEASE_RETRY_DELAYS_MS = [100, 200, 400, 800] as const;
const instancePrefix = globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2);
let requestSequence = 0;

function nextRequestId(): string {
  return `broker-${instancePrefix}-${++requestSequence}`;
}

function isHostMessage(frame: Window, event: MessageEvent): boolean {
  // Packaged plugin frames have an opaque origin, so also accept the
  // first-party shell origins that may legitimately host the frame.
  if (event.source !== frame.parent) return false;
  const frameUrl = frame.location?.href;
  const frameOrigin = frameUrl ? new URL(frameUrl).origin : 'null';
  return event.origin === frameOrigin || isFirstPartyHostOrigin(event.origin);
}

type FrameTopicMethod = 'events.subscribe' | 'events.unsubscribe';
interface FrameTopic {
  listeners: number;
  subscribed: boolean;
  pending: FrameTopicMethod | null;
  retryOnFailure: boolean;
  waitingForRelease: boolean;
  releaseRetries: number;
  releaseTimer: ReturnType<typeof setTimeout> | null;
  readyCallbacks: Set<() => void>;
}

/** Host topic acknowledgments must outlive any individual broker client. */
class FrameTopicRegistry {
  private readonly topics = new Map<string, FrameTopic>();
  private readonly replies = new Map<string, (ok: boolean) => void>();
  private readonly onMessage = (event: MessageEvent): void => {
    if (!isHostMessage(this.frame, event)) return;
    const data = event.data;
    if (!data || data.apiVersion !== BROKER_API_VERSION || typeof data.id !== 'string') return;
    this.replies.get(data.id)?.(data.ok === true);
  };

  constructor(private readonly frame: Window) {}

  isReady(topic: string): boolean {
    const state = this.topics.get(topic);
    return Boolean(state && state.subscribed && state.pending !== 'events.unsubscribe');
  }

  acquire(topic: string, onReady?: () => void): Unsubscribe {
    let state = this.topics.get(topic);
    if (!state) {
      state = {
        listeners: 0,
        subscribed: false,
        pending: null,
        retryOnFailure: false,
        waitingForRelease: false,
        releaseRetries: 0,
        releaseTimer: null,
        readyCallbacks: new Set(),
      };
      this.topics.set(topic, state);
    }
    state.listeners += 1;
    if (onReady) state.readyCallbacks.add(onReady);
    if (state.releaseTimer !== null) {
      clearTimeout(state.releaseTimer);
      state.releaseTimer = null;
    }
    state.releaseRetries = 0;
    if (state.pending === 'events.subscribe') state.retryOnFailure = true;
    const wasReady = this.isReady(topic);
    this.reconcile(topic, state);
    if (wasReady) onReady?.();
    this.flushWaiting();
    return () => {
      state.listeners -= 1;
      if (onReady) state.readyCallbacks.delete(onReady);
      if (state.listeners === 0) {
        this.reconcile(topic, state);
        this.flushWaiting();
      }
    };
  }

  private hasReleaseInFlight(): boolean {
    for (const state of this.topics.values()) {
      if (
        state.pending === 'events.unsubscribe' ||
        (state.pending === 'events.subscribe' && state.listeners === 0) ||
        state.releaseTimer !== null
      ) return true;
    }
    return false;
  }

  private flushWaiting(): void {
    for (const [topic, state] of this.topics) {
      if (state.waitingForRelease) this.reconcile(topic, state);
    }
  }

  private reconcile(topic: string, state: FrameTopic): void {
    if (state.pending || state.releaseTimer !== null) return;
    state.waitingForRelease = false;
    if (state.listeners > 0 && !state.subscribed) {
      // A released topic may still occupy a host slot until both replies
      // arrive. Only queue while there is a real release to wait for.
      if (this.hasReleaseInFlight()) state.waitingForRelease = true;
      else this.send(topic, state, 'events.subscribe');
    } else if (state.listeners === 0) {
      if (state.subscribed) this.send(topic, state, 'events.unsubscribe');
      else this.topics.delete(topic);
    }
  }

  private retryRelease(topic: string, state: FrameTopic): void {
    const delay = FRAME_TOPIC_RELEASE_RETRY_DELAYS_MS[state.releaseRetries];
    if (delay === undefined) return;
    state.releaseRetries += 1;
    state.releaseTimer = setTimeout(() => {
      state.releaseTimer = null;
      this.reconcile(topic, state);
      this.flushWaiting();
    }, delay);
  }

  private send(topic: string, state: FrameTopic, method: FrameTopicMethod): void {
    const id = nextRequestId();
    state.pending = method;
    state.retryOnFailure = false;
    const settle = (ok: boolean): void => {
      if (!this.replies.delete(id)) return;
      clearTimeout(timer);
      if (this.replies.size === 0) this.frame.removeEventListener('message', this.onMessage);
      state.pending = null;
      if (method === 'events.subscribe') {
        state.subscribed = ok;
        // A listener joining in flight earns one extra attempt.
        if (ok || state.listeners === 0 || state.retryOnFailure) this.reconcile(topic, state);
      } else if (ok) {
        state.subscribed = false;
        state.releaseRetries = 0;
        this.reconcile(topic, state);
      } else if (state.listeners === 0) {
        // A failed removal is not evidence the host freed its slot.
        this.retryRelease(topic, state);
      }
      if (state.listeners > 0 && this.isReady(topic)) {
        for (const callback of [...state.readyCallbacks]) callback();
      }
      this.flushWaiting();
    };
    const timer = setTimeout(() => settle(false), FRAME_TOPIC_REPLY_TIMEOUT_MS);
    if (this.replies.size === 0) this.frame.addEventListener('message', this.onMessage);
    this.replies.set(id, settle);
    try {
      const request: BrokerRequest = { apiVersion: BROKER_API_VERSION, id, method, params: { topics: [topic] } };
      this.frame.parent.postMessage(request, '*');
    } catch {
      settle(false);
    }
  }
}

function frameTopicRegistry(frame: Window): FrameTopicRegistry {
  const owner = frame as Window & { [FRAME_TOPICS]?: FrameTopicRegistry };
  return owner[FRAME_TOPICS] ??= new FrameTopicRegistry(frame);
}

export type BrokerTransport = 'native' | 'iframe' | 'unavailable';
export class PluginBroker {
  private readonly native: NativeTikTools | undefined;
  private readonly embedded: boolean;
  private disposed = false;
  private pendingGuides: PluginGuideInfo[] | null = null;
  private readonly subscriptions = new Set<Unsubscribe>();
  private readonly pending = new Map<
    string,
    { resolve: (value: unknown) => void; reject: (error: Error) => void }
  >();
  private readonly listeners = new Map<string, Set<(data: unknown) => void>>();
  private readonly onMessage = (event: MessageEvent): void => {
    if (!isHostMessage(window, event)) return;
    this.handleMessage(event.data);
  };

  constructor() {
    this.native = nativeApi();
    this.embedded = window.parent !== window;
    if (this.transport() === 'iframe') window.addEventListener('message', this.onMessage);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.pendingGuides = null;
    for (const cleanup of this.subscriptions) {
      try {
        cleanup();
      } catch {
        // A failing host cleanup must not prevent the remaining teardown.
      }
    }
    window.removeEventListener('message', this.onMessage);
    for (const entry of this.pending.values()) entry.reject(new Error('broker disposed'));
    this.pending.clear();
    this.listeners.clear();
  }

  usesNativeTransport(): boolean {
    return this.native !== undefined;
  }

  transport(): BrokerTransport {
    if (this.native) return 'native';
    if (this.embedded) return 'iframe';
    return 'unavailable';
  }

  private handleMessage(data: unknown): void {
    if (!data || typeof data !== 'object' || Array.isArray(data)) return;
    const envelope = data as Record<string, unknown>;
    if (envelope.apiVersion !== BROKER_API_VERSION) return;
    if (typeof envelope.event === 'string') {
      const watchers = this.listeners.get(envelope.event);
      if (watchers) {
        for (const listener of [...watchers]) listener(envelope.data);
      }
      return;
    }
    if (typeof envelope.id !== 'string') return;
    const entry = this.pending.get(envelope.id);
    if (!entry) return;
    this.pending.delete(envelope.id);
    if (envelope.ok === true) entry.resolve(envelope.result);
    else entry.reject(new Error(typeof envelope.error === 'string' ? envelope.error : 'broker error'));
  }

  private post(method: BrokerMethod, params: Record<string, unknown>): Promise<unknown> {
    if (this.disposed) return Promise.reject(new Error('broker disposed'));
    if (this.native) return this.callNative(method, params);
    if (!this.embedded) {
      return Promise.reject(new Error('native plugin broker is unavailable'));
    }
    const id = nextRequestId();
    const request: BrokerRequest = { apiVersion: BROKER_API_VERSION, id, method, params };
    return new Promise<unknown>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      let wire: BrokerRequest;
      try {
        wire = JSON.parse(JSON.stringify(request)) as BrokerRequest;
      } catch {
        this.pending.delete(id);
        reject(new Error('broker request is not serializable'));
        return;
      }
      try {
        window.parent.postMessage(wire, '*');
      } catch (error) {
        this.pending.delete(id);
        reject(error);
      }
    });
  }

  private callNative(method: BrokerMethod, params: Record<string, unknown>): Promise<unknown> {
    const native = this.native;
    if (!native) return Promise.reject(new Error('no native broker'));
    switch (method) {
      case 'settings.get':
        return native.settings.get() as Promise<unknown>;
      case 'settings.set':
        return native.settings.set((params.values ?? {}) as Record<string, unknown>) as Promise<unknown>;
      case 'actions.execute':
        return native.actions.execute(
          String(params.action ?? ''),
          (params.config ?? {}) as Record<string, unknown>,
        ) as Promise<unknown>;
      case 'options.get':
        return native.options.get(
          String(params.source ?? ''),
          params.refresh === true,
          params.context as Record<string, unknown> | undefined,
        ) as Promise<unknown>;
      case 'host.locale':
        return native.host.locale() as Promise<unknown>;
      case 'host.theme':
        return native.host.theme() as Promise<unknown>;
      case 'media.pick': {
        if (!native.media || typeof native.media.pick !== 'function') {
          return Promise.reject(new Error('native media picker is unavailable'));
        }
        return native.media.pick(params as MediaPickOptions) as Promise<unknown>;
      }
      case 'events.subscribe':
      case 'events.unsubscribe':
        return Promise.reject(new Error(`${method} uses subscribe(), not post()`));
      case 'guides.announce':
        return Promise.reject(new Error('native guide catalog is unavailable'));
    }
  }

  async getSettings(): Promise<Record<string, unknown>> {
    return (await this.post('settings.get', {})) as Record<string, unknown>;
  }

  async setSettings(values: Record<string, unknown>): Promise<Record<string, unknown>> {
    return (await this.post('settings.set', { values })) as Record<string, unknown>;
  }

  async executeAction(action: string, config: Record<string, unknown>): Promise<ActionOutcome> {
    return (await this.post('actions.execute', { action, config })) as ActionOutcome;
  }

  async getOptions(source: string, refresh = false, context?: Record<string, unknown>): Promise<OptionsResult> {
    const result = (await this.post('options.get', { source, refresh, context })) as Partial<OptionsResult> & { error?: string };
    if (result.error) throw new Error(result.error);
    return {
      options: Array.isArray(result.options) ? result.options : [],
      selected: typeof result.selected === 'string' ? result.selected : null,
    };
  }

  /// Opens the host-native media picker and resolves with the selection
  /// (`{ selection: MediaPickResult | null }` on the wire). Null means the
  /// user cancelled; desktop hosts without a picker reject with
  /// `capability_unavailable`. The dialog itself is the consent boundary:
  /// the plugin only ever receives the path the user explicitly chose.
  async pickMedia(options: MediaPickOptions = {}): Promise<MediaPickResult | null> {
    const result = (await this.post('media.pick', { ...options })) as { selection?: MediaPickResult | null } | MediaPickResult | null;
    if (result && typeof result === 'object' && 'selection' in result) {
      return (result as { selection?: MediaPickResult | null }).selection ?? null;
    }
    return (result as MediaPickResult | null) ?? null;
  }

  async getLocale(): Promise<string> {
    return String(await this.post('host.locale', {}));
  }

  async getTheme(): Promise<string> {
    return String(await this.post('host.theme', {}));
  }

  /// Delivers the current locale unless a newer host change arrives first,
  /// then forwards changes until unsubscribe or disposal.
  watchLocale(listener: (locale: string) => void): Unsubscribe {
    return this.watchHostValue(HOST_LOCALE_TOPIC, () => this.getLocale(), listener);
  }

  /// Registers this plugin's interactive tours with the host, so they appear
  /// in the host tutorial catalog. Copy should be in the host's current
  /// locale; call again when the locale changes (watchLocale makes this
  /// easy). Fire-and-forget: failures mean an older host without the catalog
  /// integration, which is fine.
  announceGuides(guides: PluginGuideInfo[]): void {
    if (this.disposed || this.transport() !== 'iframe') return;
    this.pendingGuides = guides.map((guide) => ({ ...guide }));
    this.flushGuideAnnouncement();
  }

  private flushGuideAnnouncement = (): void => {
    if (
      this.disposed ||
      this.pendingGuides === null ||
      !this.listeners.get(HOST_TOUR_START_TOPIC)?.size ||
      !frameTopicRegistry(window).isReady(HOST_TOUR_START_TOPIC)
    ) return;
    const guides = this.pendingGuides;
    this.pendingGuides = null;
    void this.post('guides.announce', { guides }).catch(() => undefined);
  };

  /// Subscribes to host tour-start requests. The listener receives the tour
  /// id to run; pair with announceGuides so the catalog can launch them.
  onTourStart(listener: (tourId: string) => void): Unsubscribe {
    try {
      return this.subscribe(HOST_TOUR_START_TOPIC, (data) => {
        if (typeof data === 'string') listener(data);
      });
    } catch {
      return () => undefined;
    }
  }

  /// Same contract as watchLocale for the host theme (`dark`/`light`).
  watchTheme(listener: (theme: string) => void): Unsubscribe {
    return this.watchHostValue(HOST_THEME_TOPIC, () => this.getTheme(), listener);
  }

  private watchHostValue(topic: string, read: () => Promise<string>, listener: (value: string) => void): Unsubscribe {
    let active = true;
    let receivedChange = false;
    let unsubscribe: Unsubscribe = () => undefined;
    try {
      unsubscribe = this.subscribe(topic, (data) => {
        if (typeof data !== 'string') return;
        receivedChange = true;
        listener(data);
      });
    } catch {
      // Transports without host-event support still deliver the initial value.
    }
    void read()
      .then((value) => {
        if (active && !this.disposed && !receivedChange) listener(value);
      })
      .catch(() => undefined);
    return () => {
      active = false;
      unsubscribe();
    };
  }

  subscribe(event: string, listener: (data: unknown) => void): Unsubscribe {
    if (this.disposed || this.transport() === 'unavailable') return () => undefined;
    let active = true;
    const notify = (data: unknown): void => {
      if (active) listener(data);
    };
    let unsubscribe: Unsubscribe;
    if (this.native) {
      unsubscribe = this.native.events.subscribe([event], (name, data) => {
        if (name === event) notify(data);
      });
    } else {
      unsubscribe = this.subscribeFrame(event, notify);
    }
    const cleanup = (): void => {
      if (!active) return;
      active = false;
      this.subscriptions.delete(cleanup);
      unsubscribe();
    };
    this.subscriptions.add(cleanup);
    // A synchronous host notification may have disposed this client.
    if (this.disposed) cleanup();
    return cleanup;
  }

  private subscribeFrame(event: string, listener: (data: unknown) => void): Unsubscribe {
    let watchers = this.listeners.get(event);
    if (!watchers) {
      watchers = new Set();
      this.listeners.set(event, watchers);
    }
    watchers.add(listener);
    const release = frameTopicRegistry(window).acquire(
      event,
      event === HOST_TOUR_START_TOPIC ? () => this.flushGuideAnnouncement() : undefined,
    );
    const frameWatchers = watchers;
    return () => {
      frameWatchers.delete(listener);
      if (frameWatchers.size === 0) this.listeners.delete(event);
      release();
    };
  }
}

export function createBrokerClient(): PluginBroker {
  return new PluginBroker();
}
