<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue';
import { ensurePluginUiUtilityStyles } from '../styles.ts';

/** Dual-thumb slider for audio trimming: start (min) and end (max) bounds over
 * a timeline. Custom pointer handling avoids the overlapping-native-input hit
 * testing problems seen in embedded WebKit views while keyboard interaction
 * keeps the control accessible. */
const props = defineProps<{
  start: number;
  duration: number;
  max?: number;
}>();
const emit = defineEmits<{
  'update:start': [value: number];
  'update:duration': [value: number];
}>();

ensurePluginUiUtilityStyles();

const MIN_SELECTION_SECONDS = 2;
const MAX_SELECTION_SECONDS = 30;
const STEP_SECONDS = 0.1;
const PAGE_SECONDS = 1;
const DEFAULT_TRACK_SECONDS = 30;

const trackLength = computed(() => props.max ?? DEFAULT_TRACK_SECONDS);
const limit = computed(() => Number.isFinite(trackLength.value) ? Math.max(0, trackLength.value) : 0);
const canEdit = computed(() => limit.value > 0);
const minimumSelection = computed(() => Math.min(MIN_SELECTION_SECONDS, limit.value));
const track = ref<HTMLElement | null>(null);
const startTime = computed(() => clamp(props.start, 0, limit.value));
const end = computed(() => {
  const start = startTime.value;
  const maxEnd = Math.min(limit.value, start + MAX_SELECTION_SECONDS);
  const duration = Number.isFinite(props.duration) ? Math.max(0, props.duration) : 0;
  return Math.min(maxEnd, start + duration);
});
const selectionDuration = computed(() => Math.max(0, end.value - startTime.value));
const startPercent = computed(() => limit.value > 0 ? (startTime.value / limit.value) * 100 : 0);
const endPercent = computed(() => limit.value > 0 ? (end.value / limit.value) * 100 : 0);
const selectionPercent = computed(() => Math.max(0, endPercent.value - startPercent.value));

const minStart = computed(() => Math.max(0, end.value - MAX_SELECTION_SECONDS));
// Keep preexisting short selections inside the advertised bounds. A thumb
// can expand such a selection, but cannot shrink it or move the other thumb.
const maxStart = computed(() => Math.max(startTime.value, end.value - minimumSelection.value));
const minEnd = computed(() => Math.min(end.value, startTime.value + minimumSelection.value));
const maxEnd = computed(() => Math.min(limit.value, startTime.value + MAX_SELECTION_SECONDS));

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function stepInside(value: number, min: number, max: number): number {
  // Keep exact non-grid limits and snap only interior points.
  if (!Number.isFinite(value) || value <= min) return min;
  if (value >= max) return max;
  const snapped = Number((Math.round(value / STEP_SECONDS) * STEP_SECONDS).toFixed(1));
  return clamp(snapped, min, max);
}

type Thumb = 'start' | 'end';
function updateThumb(thumb: Thumb, value: number): void {
  if (!canEdit.value) return;
  const nextStart = thumb === 'start' ? stepInside(value, minStart.value, maxStart.value) : startTime.value;
  const nextEnd = thumb === 'end' ? stepInside(value, minEnd.value, maxEnd.value) : end.value;
  const remaining = Math.max(0, limit.value - nextStart);
  const maxDuration = Math.min(MAX_SELECTION_SECONDS, remaining);
  // An initial track selection shorter than the minimum can still be edited.
  // Moving its start does not extend the untouched end to enforce that minimum.
  const minDuration = Math.min(minimumSelection.value, selectionDuration.value, maxDuration);
  let duration = clamp(nextEnd - nextStart, minDuration, maxDuration);
  // Recomposition can round up even when the duration itself is in bounds.
  // Keep the untouched endpoint within machine precision, never above the track.
  if (nextStart + duration > limit.value) duration = Math.max(0, duration - duration * Number.EPSILON);
  emit('update:start', nextStart);
  emit('update:duration', duration);
}

function pointerSeconds(event: PointerEvent, grabOffset = 0): number {
  const rect = track.value?.getBoundingClientRect();
  if (!rect || rect.width <= 0) return 0;
  return clamp(((event.clientX - grabOffset - rect.left) / rect.width) * limit.value, 0, limit.value);
}

let drag: { thumb: Thumb; pointerId: number; grabOffset: number; clientX: number } | null = null;

function moveActiveThumb(event: PointerEvent): void {
  if (!drag || drag.pointerId !== event.pointerId || drag.clientX === event.clientX) return;
  drag.clientX = event.clientX;
  updateThumb(drag.thumb, pointerSeconds(event, drag.grabOffset));
}

function endDrag(): void {
  drag = null;
  window.removeEventListener('pointermove', moveActiveThumb);
  window.removeEventListener('pointerup', finishPointer);
  window.removeEventListener('pointercancel', finishPointer);
}

function finishPointer(event: PointerEvent): void {
  if (drag?.pointerId === event.pointerId) endDrag();
}

onBeforeUnmount(endDrag);

function beginDrag(thumb: Thumb, event: PointerEvent, moveImmediately: boolean): void {
  if (!canEdit.value || event.button !== 0 || drag) return;
  event.preventDefault();
  const target = event.currentTarget;
  const rect = !moveImmediately && target instanceof HTMLElement ? target.getBoundingClientRect() : null;
  const grabOffset = rect ? event.clientX - (rect.left + rect.width / 2) : 0;
  drag = { thumb, pointerId: event.pointerId, grabOffset, clientX: event.clientX };
  window.addEventListener('pointermove', moveActiveThumb);
  window.addEventListener('pointerup', finishPointer);
  window.addEventListener('pointercancel', finishPointer);
  if (moveImmediately) updateThumb(thumb, pointerSeconds(event));
}

function onTrackPointerDown(event: PointerEvent): void {
  const value = pointerSeconds(event);
  const thumb = Math.abs(value - startTime.value) <= Math.abs(value - end.value) ? 'start' : 'end';
  beginDrag(thumb, event, true);
}

function onThumbPointerDown(thumb: Thumb, event: PointerEvent): void {
  beginDrag(thumb, event, false);
}

function keyValue(current: number, event: KeyboardEvent): number | null {
  if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') return current - STEP_SECONDS;
  if (event.key === 'ArrowRight' || event.key === 'ArrowUp') return current + STEP_SECONDS;
  if (event.key === 'PageDown') return current - PAGE_SECONDS;
  if (event.key === 'PageUp') return current + PAGE_SECONDS;
  if (event.key === 'Home') return 0;
  if (event.key === 'End') return limit.value;
  return null;
}

function onThumbKeydown(thumb: Thumb, event: KeyboardEvent): void {
  if (!canEdit.value) return;
  const current = thumb === 'start' ? startTime.value : end.value;
  const value = keyValue(current, event);
  if (value === null) return;
  event.preventDefault();
  updateThumb(thumb, value);
}
</script>

<template>
  <div class="tk-trim flex min-w-[180px] flex-1 flex-col gap-0.5">
    <div ref="track" class="tk-trim__track relative h-6 cursor-pointer touch-none" @pointerdown="onTrackPointerDown">
      <div class="pointer-events-none absolute inset-x-0 top-[10px] h-1 rounded-full border border-solid border-[var(--tk-border)] bg-[var(--tk-field)]" />
      <div
        class="tk-trim__selection pointer-events-none absolute top-[10px] h-1 rounded-full bg-[var(--tk-accent)]"
        :style="{ left: `${startPercent}%`, width: `${selectionPercent}%` }"
      />
      <button
        type="button"
        class="tk-trim__thumb tk-trim__thumb--start absolute top-[12px] z-[2] h-4 w-4 -translate-x-1/2 -translate-y-1/2 cursor-grab rounded-full border-2 border-solid border-[var(--tk-accent)] bg-[var(--tk-text)] p-0 active:cursor-grabbing focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(color:--tk-accent)"
        :style="{ left: `${startPercent}%` }"
        role="slider"
        :aria-disabled="!canEdit"
        aria-label="trim start"
        :aria-valuemin="minStart"
        :aria-valuemax="maxStart"
        :aria-valuenow="startTime"
        :aria-valuetext="`${startTime.toFixed(1)} seconds`"
        @pointerdown.stop="onThumbPointerDown('start', $event)"
        @keydown="onThumbKeydown('start', $event)"
      />
      <button
        type="button"
        class="tk-trim__thumb tk-trim__thumb--end absolute top-[12px] z-[3] h-4 w-4 -translate-x-1/2 -translate-y-1/2 cursor-grab rounded-full border-2 border-solid border-[var(--tk-accent)] bg-[var(--tk-text)] p-0 active:cursor-grabbing focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(color:--tk-accent)"
        :style="{ left: `${endPercent}%` }"
        role="slider"
        :aria-disabled="!canEdit"
        aria-label="trim end"
        :aria-valuemin="minEnd"
        :aria-valuemax="maxEnd"
        :aria-valuenow="end"
        :aria-valuetext="`${end.toFixed(1)} seconds`"
        @pointerdown.stop="onThumbPointerDown('end', $event)"
        @keydown="onThumbKeydown('end', $event)"
      />
    </div>
    <div class="tk-trim__labels flex justify-between text-[length:11px] text-[var(--tk-muted)]">
      <span>{{ startTime.toFixed(1) }}s</span>
      <span>{{ selectionDuration.toFixed(1) }}s</span>
      <span>{{ end.toFixed(1) }}s</span>
    </div>
  </div>
</template>
