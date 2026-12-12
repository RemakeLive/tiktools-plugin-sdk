import type { PluginBroker, PluginGuideInfo, Unsubscribe } from './broker.ts';
import { startTour, type TourHandle, type TourOptions, type TourStep } from './tour.ts';

/** One interactive guide owned by a plugin webview. The steps stay inside the
 * isolated document; only the small catalog metadata crosses the broker. */
export interface PluginGuideDefinition {
  id: string;
  title: string;
  description: string;
  labels: { next: string; back: string; done: string; skip: string };
  steps: () => TourStep[];
  /** Runs immediately before each start, including host-catalog starts. */
  beforeStart?: () => void;
  options?: TourOptions;
}

export interface PluginGuideHandle {
  start(): void;
  stop(): void;
  active(): boolean;
  announce(): void;
  dispose(): void;
}

type GuideBroker = Pick<PluginBroker, 'announceGuides' | 'onTourStart' | 'watchLocale'>;

function info(guide: PluginGuideDefinition): PluginGuideInfo {
  return {
    id: guide.id,
    title: guide.title,
    description: guide.description,
    steps: guide.steps().length,
  };
}

/** Registers a sandboxed plugin tour with the host catalog and starts it when
 * the host asks. Re-announcement on locale changes is owned here so plugins do
 * not duplicate guide lifecycle glue. */
export function registerPluginGuide(broker: GuideBroker, guide: PluginGuideDefinition): PluginGuideHandle {
  let tour: TourHandle | null = null;
  let disposed = false;
  let generation = 0;
  const stopHostListeners: Unsubscribe[] = [];

  function stop(): void {
    generation += 1;
    const previousTour = tour;
    tour = null;
    previousTour?.stop();
  }

  function start(): void {
    if (disposed) return;
    const nextGeneration = generation + 1;
    stop();
    if (generation !== nextGeneration) return;
    guide.beforeStart?.();
    if (generation !== nextGeneration) return;
    const steps = guide.steps();
    if (generation !== nextGeneration) return;
    const nextTour = startTour(steps, guide.labels, guide.options ?? {});
    if (generation !== nextGeneration) {
      nextTour.stop();
      return;
    }
    tour = nextTour;
    void nextTour.finished.then(() => {
      if (tour === nextTour) tour = null;
    });
  }

  function announce(): void {
    if (!disposed) broker.announceGuides([info(guide)]);
  }

  stopHostListeners.push(broker.onTourStart((tourId) => {
    if (tourId === guide.id) start();
  }));
  stopHostListeners.push(broker.watchLocale(() => announce()));
  announce();

  return {
    start,
    stop,
    active: () => tour?.active() ?? false,
    announce,
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const cleanup of stopHostListeners.splice(0)) cleanup();
      stop();
    },
  };
}
