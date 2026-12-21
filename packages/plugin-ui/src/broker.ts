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

export type OverlayKind = 'follow' | 'gift' | 'chat' | 'share' | 'subscribe' | 'likes' | 'ranking' | 'reveal';

export interface OverlayStatus {
  state: 'missing' | 'disabled' | 'stopped' | 'starting' | 'credential-unavailable' | 'assets-missing' | 'unreachable' | 'ready';
  port: number;
  error: null;
}

export interface OverlayDocumentSummary {
  id: string;
  title: string;
  behaviorType: string;
  hasScript: boolean;
  updatedAt: number;
}

export interface OverlayDocument {
  id: string;
  title: string;
  template: string;
  behavior: Record<string, unknown>;
  css: string;
  updatedAt: number;
}

export interface OverlaySaveResult {
  id: string;
  diagnostics: { message: string; line?: number; column?: number }[];
  css: string;
  updatedAt: number;
}

type Source = Pick<OverlayDocument, 'title' | 'template' | 'behavior'>;
type DocumentId = { id: string };

/** Experimental native local documents only. Preview and backup are unsupported. */
export interface OverlaysV1 {
  status(): Promise<OverlayStatus>;
  documentsList(): Promise<OverlayDocumentSummary[]>;
  documentsGet(input: DocumentId): Promise<OverlayDocument>;
  documentsCreate(input: { kind: OverlayKind }): Promise<OverlayDocument>;
  documentsSave(input: Source & Partial<DocumentId>): Promise<OverlaySaveResult>;
  documentsDelete(input: DocumentId): Promise<{ ok: boolean }>;
  copyDocumentUrl(input: DocumentId): Promise<{ ok: boolean }>;
}

function nativeOverlays(api: OverlaysV1 | undefined, disposed: () => boolean): OverlaysV1 | undefined {
  if (!api || typeof api !== 'object' || Array.isArray(api)) return undefined;
  const methods = [
    'status', 'documentsList', 'documentsGet', 'documentsCreate',
    'documentsSave', 'documentsDelete', 'copyDocumentUrl',
  ] as const;
  if (!methods.every(name => typeof api[name] === 'function')) return undefined;

  const active = (): OverlaysV1 => {
    if (disposed()) throw new Error('broker disposed');
    return api;
  };

  // Never forward additional host methods, request fields or clipboard contents.
  return Object.freeze<OverlaysV1>({
    async status() {
      const { state, port } = await active().status();
      return { state, port, error: null };
    },
    async documentsList() { return active().documentsList(); },
    async documentsGet({ id }) { return active().documentsGet({ id }); },
    async documentsCreate({ kind }) { return active().documentsCreate({ kind }); },
    async documentsSave({ id, title, template, behavior }) {
      const source = { title, template, behavior };
      return active().documentsSave(id === undefined ? source : { id, ...source });
    },
    async documentsDelete({ id }) {
      const { ok } = await active().documentsDelete({ id });
      return { ok };
    },
    async copyDocumentUrl({ id }) {
      const { ok } = await active().copyDocumentUrl({ id });
      return { ok };
    },
  });
}

export interface NativeTikTools {
  readonly overlaysV1?: OverlaysV1;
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

const LOOPBACK_FRAME_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

// The host tracks topics per iframe. A versioned slot is shared by the
// legacy standalone broker and the package module loaded in the same frame.
const FRAME_TOPICS = Symbol.for('tiktools.broker.frame-topics.v1');
const FRAME_TOPIC_REPLY_TIMEOUT_MS = 31_000;
// Give ordinary requests time to receive the host's 30s operation result.
// A guide update is local and noninteractive; a picker or action may take longer.
const FRAME_RPC_REPLY_TIMEOUT_MS = 31_000;
const FRAME_GUIDE_REPLY_TIMEOUT_MS = 5_000;
const FRAME_INTERACTIVE_REPLY_TIMEOUT_MS = 5 * 60_000;
// Keep cleanup retries finite; never spin on a busy or unreachable host.
const FRAME_TOPIC_RELEASE_RETRY_DELAYS_MS = [100, 200, 400, 800] as const;
const FRAME_TOPIC_READY_RETRY_DELAYS_MS = [100, 250, 500, 1_000] as const;
/** Internal interoperability slot shared by the package and hosted broker URLs. */
export const FRAME_GUIDE_PUBLISHER = Symbol.for('tiktools.broker.frame-guide-publisher.v1');
const GUIDE_ANNOUNCE_RETRY_DELAYS_MS = [100, 250, 500, 1_000] as const;
const HOST_SNAPSHOT_RETRY_DELAYS_MS = [100, 250, 500, 1_000] as const;
const BROKER_BUSY_ERROR = 'plugin broker admission full';
const instancePrefix = globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2);
let requestSequence = 0;

function nextRequestId(): string {
  return `broker-${instancePrefix}-${++requestSequence}`;
}

const NATIVE_DEV_ORIGIN_RESOURCE = '__tiktools/native-dev-origin.js';
const PLUGIN_ID = /^[A-Za-z_][A-Za-z0-9._-]{0,127}$/;
const nativeDevOrigins = new WeakMap<Window, { url: string; origin: Promise<string | null> }>();

function parseUrl(value: string): URL | null {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

function loopbackOrigin(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const parsed = parseUrl(value);
  if (!parsed || (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')
    || !LOOPBACK_FRAME_HOSTS.has(parsed.hostname) || parsed.origin !== value) return null;
  return parsed.origin;
}

function isNativePluginDocument(url: URL): boolean {
  return !url.username && !url.password && (
    (url.protocol === 'tiktools-plugin:' && url.host === 'app')
    || url.origin === 'http://tiktools-plugin.app'
  );
}

function nativeDevOriginUrl(frameUrl: URL): string | null {
  const owner = frameUrl.pathname.split('/')[1] ?? '';
  return PLUGIN_ID.test(owner) ? new URL(`/${owner}/${NATIVE_DEV_ORIGIN_RESOURCE}`, frameUrl).href : null;
}

function loadNativeDevOrigin(frame: Window, url: string): Promise<string | null> {
  const existing = nativeDevOrigins.get(frame);
  if (existing?.url === url) return existing.origin;
  // Use the host-reserved resource even for SDKs bundled inside plugin assets.
  // No URL query, referrer or value supplied by the parent can choose the origin.
  const origin = import(/* @vite-ignore */ url)
    .then((module: { default?: unknown }) => loopbackOrigin(module.default), () => null);
  nativeDevOrigins.set(frame, { url, origin });
  return origin;
}

function deliverHostMessage(frame: Window, event: MessageEvent, deliver: (data: unknown) => void): void {
  if (frame.parent === frame || event.source !== frame.parent) return;
  const frameUrl = parseUrl(frame.location?.href ?? '');
  if (!frameUrl) return;
  if (loopbackOrigin(frameUrl.origin)) {
    // Local-web serves both the shell and the opaque iframe from one listener.
    if (event.origin === frameUrl.origin) deliver(event.data);
    return;
  }
  if (!isNativePluginDocument(frameUrl)) return;
  if (PACKAGED_HOST_ORIGINS.has(event.origin)) {
    deliver(event.data);
    return;
  }
  if (!loopbackOrigin(event.origin)) return;
  const descriptor = nativeDevOriginUrl(frameUrl);
  if (!descriptor) return;
  void loadNativeDevOrigin(frame, descriptor).then((expected) => {
    const currentUrl = parseUrl(frame.location?.href ?? '');
    if (expected === event.origin && frame.parent !== frame && event.source === frame.parent
      && currentUrl && isNativePluginDocument(currentUrl) && nativeDevOriginUrl(currentUrl) === descriptor) {
      deliver(event.data);
    }
  });
}

type FrameTopicMethod = 'events.subscribe' | 'events.unsubscribe';
type FrameTopicResult = 'accepted' | 'rejected' | 'busy' | 'timeout';
interface FrameTopicObserver {
  ready(): void;
  unavailable?(): void;
  shouldRetry?(): boolean;
}
interface FrameTopic {
  listeners: number;
  subscribed: boolean;
  possiblySubscribed: boolean;
  pending: FrameTopicMethod | null;
  retryOnFailure: boolean;
  releaseRetries: number;
  releaseTimer: ReturnType<typeof setTimeout> | null;
  readyRetries: number;
  readyTimer: ReturnType<typeof setTimeout> | null;
  observers: Set<FrameTopicObserver>;
}

/** Host topic acknowledgments must outlive any individual broker client. */
class FrameTopicRegistry {
  private readonly topics = new Map<string, FrameTopic>();
  private readonly releases = new Set<FrameTopic>();
  private readonly waiting = new Set<string>();
  private readonly replies = new Map<string, (result: FrameTopicResult) => void>();
  private readonly onMessage = (event: MessageEvent): void => {
    const data = event.data;
    if (!data || data.apiVersion !== BROKER_API_VERSION || typeof data.id !== 'string' || !this.replies.has(data.id)) return;
    deliverHostMessage(this.frame, event, () => {
      const result = data.ok === true ? 'accepted' : data.error === BROKER_BUSY_ERROR ? 'busy' : 'rejected';
      this.replies.get(data.id)?.(result);
    });
  };

  constructor(private readonly frame: Window) {}

  isReady(topic: string): boolean {
    const state = this.topics.get(topic);
    return Boolean(state && state.subscribed && state.pending !== 'events.unsubscribe');
  }

  /** An explicit replacement catalog may ask a previously refused watch to retry. */
  requestReady(topic: string): void {
    const state = this.topics.get(topic);
    if (!state || state.listeners === 0 || state.pending || state.readyTimer !== null || state.subscribed) return;
    state.readyRetries = 0;
    this.reconcile(topic, state);
  }

  acquire(topic: string, observer?: FrameTopicObserver): Unsubscribe {
    let state = this.topics.get(topic);
    if (!state) {
      state = {
        listeners: 0,
        subscribed: false,
        possiblySubscribed: false,
        pending: null,
        retryOnFailure: false,
        releaseRetries: 0,
        releaseTimer: null,
        readyRetries: 0,
        readyTimer: null,
        observers: new Set(),
      };
      this.topics.set(topic, state);
    }
    state.listeners += 1;
    if (observer) state.observers.add(observer);
    if (state.releaseTimer !== null) {
      clearTimeout(state.releaseTimer);
      state.releaseTimer = null;
    }
    state.releaseRetries = 0;
    this.trackRelease(state);
    if (state.pending === 'events.subscribe') state.retryOnFailure = true;
    const wasReady = this.isReady(topic);
    this.reconcile(topic, state);
    if (wasReady) observer?.ready();
    this.flushWaiting();
    return () => {
      state.listeners -= 1;
      this.trackRelease(state);
      if (observer) state.observers.delete(observer);
      const cancelReadiness = state.observers.size === 0 && state.readyTimer !== null;
      if (cancelReadiness) {
        if (state.readyTimer !== null) clearTimeout(state.readyTimer);
        state.readyTimer = null;
        state.readyRetries = 0;
      }
      if (state.listeners === 0 || (cancelReadiness && state.retryOnFailure)) {
        this.reconcile(topic, state);
        this.flushWaiting();
      }
    };
  }

  private trackRelease(state: FrameTopic): void {
    if (
      state.pending === 'events.unsubscribe' ||
      (state.pending === 'events.subscribe' && state.listeners === 0) ||
      state.releaseTimer !== null
    ) this.releases.add(state);
    else this.releases.delete(state);
  }

  private flushWaiting(): void {
    if (this.releases.size > 0) return;
    for (const topic of this.waiting) {
      const state = this.topics.get(topic);
      if (state) this.reconcile(topic, state);
      else this.waiting.delete(topic);
      if (this.releases.size > 0) return;
    }
  }

  private reconcile(topic: string, state: FrameTopic): void {
    if (state.pending || state.releaseTimer !== null || state.readyTimer !== null) return;
    this.waiting.delete(topic);
    if (state.listeners > 0 && !state.subscribed) {
      // A released topic may still occupy a host slot until both replies
      // arrive. Only queue while there is a real release to wait for.
      if (this.releases.size > 0) this.waiting.add(topic);
      else this.send(topic, state, 'events.subscribe');
    } else if (state.listeners === 0) {
      if (state.subscribed || state.possiblySubscribed) this.send(topic, state, 'events.unsubscribe');
      else this.topics.delete(topic);
    }
  }

  private retryRelease(topic: string, state: FrameTopic): void {
    const delay = FRAME_TOPIC_RELEASE_RETRY_DELAYS_MS[state.releaseRetries];
    if (delay === undefined) return;
    state.releaseRetries += 1;
    state.releaseTimer = setTimeout(() => {
      state.releaseTimer = null;
      this.trackRelease(state);
      this.reconcile(topic, state);
      this.flushWaiting();
    }, delay);
    this.trackRelease(state);
  }

  private retryReady(topic: string, state: FrameTopic): boolean {
    const delay = FRAME_TOPIC_READY_RETRY_DELAYS_MS[state.readyRetries];
    if (delay === undefined || ![...state.observers].some((observer) => observer.shouldRetry?.())) return false;
    state.readyRetries += 1;
    state.readyTimer = setTimeout(() => {
      state.readyTimer = null;
      if ([...state.observers].some((observer) => observer.shouldRetry?.())) this.reconcile(topic, state);
      this.flushWaiting();
    }, delay);
    return true;
  }

  private send(topic: string, state: FrameTopic, method: FrameTopicMethod): void {
    const id = nextRequestId();
    state.pending = method;
    this.trackRelease(state);
    state.retryOnFailure = false;
    const settle = (result: FrameTopicResult): void => {
      if (!this.replies.delete(id)) return;
      clearTimeout(timer);
      if (this.replies.size === 0) this.frame.removeEventListener('message', this.onMessage);
      state.pending = null;
      this.trackRelease(state);
      const ok = result === 'accepted';
      if (method === 'events.subscribe') {
        state.subscribed = ok;
        // A missing acknowledgment is not evidence that the host rejected a
        // request. Keep track of possible ownership until it is released.
        if (ok || result === 'timeout') state.possiblySubscribed = !ok;
        if (ok) state.readyRetries = 0;
        if (ok || state.listeners === 0) this.reconcile(topic, state);
        else if (result === 'busy' && this.retryReady(topic, state)) {
          // Only a readiness-dependent owner gets bounded backoff. Do not
          // issue another request until that timer, or an actual host reply.
        } else if (state.retryOnFailure) this.reconcile(topic, state);
        else for (const observer of [...state.observers]) observer.unavailable?.();
      } else if (ok) {
        state.subscribed = false;
        state.possiblySubscribed = false;
        state.releaseRetries = 0;
        this.reconcile(topic, state);
      } else if (result === 'timeout') {
        // The removal may have reached the host even without a reply. A
        // replacement must confirm the same topic again; this does not add a
        // distinct host topic if the previous lease is still installed.
        state.subscribed = false;
        state.possiblySubscribed = true;
        if (state.listeners > 0) this.reconcile(topic, state);
        else this.retryRelease(topic, state);
      } else if (state.listeners === 0) {
        // A failed removal is not evidence the host freed its slot.
        this.retryRelease(topic, state);
      }
      if (state.listeners > 0 && this.isReady(topic)) {
        for (const observer of [...state.observers]) observer.ready();
      }
      this.flushWaiting();
    };
    const timer = setTimeout(() => settle('timeout'), FRAME_TOPIC_REPLY_TIMEOUT_MS);
    if (this.replies.size === 0) this.frame.addEventListener('message', this.onMessage);
    this.replies.set(id, settle);
    try {
      const request: BrokerRequest = { apiVersion: BROKER_API_VERSION, id, method, params: { topics: [topic] } };
      this.frame.parent.postMessage(request, '*');
    } catch {
      settle('rejected');
    }
  }
}

function frameTopicRegistry(frame: Window): FrameTopicRegistry {
  const owner = frame as Window & { [FRAME_TOPICS]?: FrameTopicRegistry };
  return owner[FRAME_TOPICS] ??= new FrameTopicRegistry(frame);
}

export type BrokerTransport = 'native' | 'iframe' | 'unavailable';
export class PluginBroker {
  /** Absent unless the native host supplied every local document method. */
  readonly overlaysV1?: OverlaysV1;
  private readonly native: NativeTikTools | undefined;
  private readonly embedded: boolean;
  private disposed = false;
  private pendingGuides: PluginGuideInfo[] | null = null;
  private guideAnnouncementInFlight = false;
  private guideRetryTimer: ReturnType<typeof setTimeout> | null = null;
  private guideRetries = 0;
  private readonly subscriptions = new Set<Unsubscribe>();
  private readonly pending = new Map<
    string,
    { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }
  >();
  private readonly listeners = new Map<string, Set<(data: unknown) => void>>();
  private readonly onMessage = (event: MessageEvent): void => {
    deliverHostMessage(window, event, (data) => {
      if (!this.disposed) this.handleMessage(data);
    });
  };

  constructor() {
    this.native = nativeApi();
    this.overlaysV1 = nativeOverlays(this.native?.overlaysV1, () => this.disposed);
    this.embedded = window.parent !== window;
    if (this.transport() === 'iframe') window.addEventListener('message', this.onMessage);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.pendingGuides = null;
    this.resetGuideRetries();
    for (const cleanup of this.subscriptions) {
      try {
        cleanup();
      } catch {
        // A failing host cleanup must not prevent the remaining teardown.
      }
    }
    window.removeEventListener('message', this.onMessage);
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(new Error('broker disposed'));
    }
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

  /** One catalog publisher per iframe, independent of individual clients. */
  [FRAME_GUIDE_PUBLISHER](): PluginBroker | undefined {
    if (this.transport() !== 'iframe' || this.disposed) return undefined;
    const frame = window as Window & { [FRAME_GUIDE_PUBLISHER]?: PluginBroker };
    return frame[FRAME_GUIDE_PUBLISHER] ??= new PluginBroker();
  }

  /** @internal Remove just this client's registerPluginGuide handles on disposal. */
  trackGuideCleanup(cleanup: Unsubscribe): Unsubscribe {
    if (this.disposed) {
      cleanup();
      return () => undefined;
    }
    this.subscriptions.add(cleanup);
    return () => { this.subscriptions.delete(cleanup); };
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
    clearTimeout(entry.timer);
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
      let wire: BrokerRequest;
      try {
        wire = JSON.parse(JSON.stringify(request)) as BrokerRequest;
      } catch {
        reject(new Error('broker request is not serializable'));
        return;
      }
      // Serializing caller values can invoke callbacks that retire the client.
      if (this.disposed) {
        reject(new Error('broker disposed'));
        return;
      }
      const timeout = method === 'guides.announce' ? FRAME_GUIDE_REPLY_TIMEOUT_MS
        : method === 'media.pick' || method === 'actions.execute' ? FRAME_INTERACTIVE_REPLY_TIMEOUT_MS
        : FRAME_RPC_REPLY_TIMEOUT_MS;
      const timer = setTimeout(() => {
        if (this.pending.delete(id)) reject(new Error(`no iframe broker reply for ${method}`));
      }, timeout);
      this.pending.set(id, { resolve, reject, timer });
      try {
        window.parent.postMessage(wire, '*');
      } catch (error) {
        this.pending.delete(id);
        clearTimeout(timer);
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
    this.resetGuideRetries();
    if (guides.length > 0 && this.listeners.get(HOST_TOUR_START_TOPIC)?.size) {
      frameTopicRegistry(window).requestReady(HOST_TOUR_START_TOPIC);
    }
    this.flushGuideAnnouncement();
  }

  private resetGuideRetries(): void {
    if (this.guideRetryTimer !== null) clearTimeout(this.guideRetryTimer);
    this.guideRetryTimer = null;
    this.guideRetries = 0;
  }

  private flushGuideAnnouncement = (): void => {
    const guides = this.pendingGuides;
    if (this.disposed || guides === null || this.guideAnnouncementInFlight || this.guideRetryTimer !== null) return;
    // A nonempty catalog is usable only once its tour listener is registered.
    // An empty catalog is a withdrawal and does not need a tour listener.
    if (guides.length > 0 && (
      !this.listeners.get(HOST_TOUR_START_TOPIC)?.size ||
      !frameTopicRegistry(window).isReady(HOST_TOUR_START_TOPIC)
    )) return;
    this.guideAnnouncementInFlight = true;
    const finish = (retry: boolean): void => {
      this.guideAnnouncementInFlight = false;
      if (this.disposed) return;
      if (this.pendingGuides === guides) {
        const delay = retry ? GUIDE_ANNOUNCE_RETRY_DELAYS_MS[this.guideRetries] : undefined;
        if (delay !== undefined) {
          this.guideRetries += 1;
          this.guideRetryTimer = setTimeout(() => {
            this.guideRetryTimer = null;
            this.flushGuideAnnouncement();
          }, delay);
          return;
        }
        this.pendingGuides = null;
      }
      this.flushGuideAnnouncement();
    };
    void this.post('guides.announce', { guides }).then(
      () => finish(false),
      (error: unknown) => finish(error instanceof Error && error.message === BROKER_BUSY_ERROR),
    );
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
    let snapshot = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const clearRetry = (): void => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
    };
    const eligible = (generation: number): boolean =>
      active && !this.disposed && !receivedChange && snapshot === generation;
    const readSnapshot = (): void => {
      if (!active || this.disposed || receivedChange) return;
      clearRetry();
      const generation = ++snapshot;
      const attempt = (retry: number): void => {
        if (!eligible(generation)) return;
        void read().then(
          (value) => { if (eligible(generation)) listener(value); },
          (error: unknown) => {
            const delay = HOST_SNAPSHOT_RETRY_DELAYS_MS[retry];
            if (!eligible(generation) || delay === undefined || this.transport() !== 'iframe'
              || !(error instanceof Error) || error.message !== BROKER_BUSY_ERROR) return;
            timer = setTimeout(() => {
              timer = null;
              attempt(retry + 1);
            }, delay);
          },
        ).catch(() => undefined);
      };
      attempt(0);
    };
    const notify = (data: unknown): void => {
      if (typeof data !== 'string') return;
      receivedChange = true;
      clearRetry();
      listener(data);
    };
    let unsubscribe: Unsubscribe = () => undefined;
    try {
      if (this.transport() === 'iframe') {
        unsubscribe = this.subscribeWithObserver(topic, notify, {
          ready: readSnapshot,
          unavailable: readSnapshot,
          shouldRetry: () => active,
        });
      } else {
        unsubscribe = this.subscribe(topic, notify);
        readSnapshot();
      }
    } catch {
      // Older transports without host-event support still deliver a snapshot.
      readSnapshot();
    }
    const cleanup = (): void => {
      if (!active) return;
      active = false;
      this.subscriptions.delete(cleanup);
      clearRetry();
      unsubscribe();
    };
    if (this.disposed) cleanup();
    else this.subscriptions.add(cleanup);
    return cleanup;
  }

  subscribe(event: string, listener: (data: unknown) => void): Unsubscribe {
    return this.subscribeWithObserver(event, listener, event === HOST_TOUR_START_TOPIC ? {
      ready: this.flushGuideAnnouncement,
      shouldRetry: () => Boolean(this.pendingGuides?.length),
    } : undefined);
  }

  private subscribeWithObserver(event: string, listener: (data: unknown) => void, observer?: FrameTopicObserver): Unsubscribe {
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
      unsubscribe = this.subscribeFrame(event, notify, observer);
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

  private subscribeFrame(event: string, listener: (data: unknown) => void, observer?: FrameTopicObserver): Unsubscribe {
    let watchers = this.listeners.get(event);
    if (!watchers) {
      watchers = new Set();
      this.listeners.set(event, watchers);
    }
    watchers.add(listener);
    const release = frameTopicRegistry(window).acquire(event, observer);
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
