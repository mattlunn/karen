import { ReactNode } from 'react';
import { IconDefinition } from '@fortawesome/fontawesome-svg-core';
import { QueryClient } from '@tanstack/react-query';
import type {
  CapabilityInstanceApiResponse,
  RestDeviceResponse,
  NumericStateApiResponse,
  BooleanStateApiResponse,
  EnumStateApiResponse,
  BooleanEventApiResponse,
  EnumEventApiResponse,
} from '../../api/types';
import type { DateRangePreset } from '../date-range/types';
import type { TimeUnit } from '../capability-graphs/capability-graph';

// ============================================================================
// Metric Display Context
// ============================================================================

export type MetricDisplayVariant = 'compact' | 'full';

// ============================================================================
// Context for onIconClick
// ============================================================================

export interface IconClickContext {
  openModal: (content: ReactNode) => void;
  closeModal: () => void;
  queryClient: QueryClient;
}

// ============================================================================
// Metric and Graph Types
// ============================================================================

/**
 * A single metric from a capability (e.g., brightness, temperature, power).
 * Either provide `since` + `lastReported` for auto-formatted timestamps,
 * or provide `footer` for a custom string (or omit for no footer).
 */
type CapabilityMetricBase = {
  icon: IconDefinition;
  title: string;
  value: ReactNode;
  iconColor?: string;
  iconHighlighted?: boolean;
  isIssue?: boolean;
  isPrimaryControl?: boolean;
  onIconClick?: (ctx: IconClickContext) => void | Promise<void>;
};

export type CapabilityMetric = CapabilityMetricBase & (
  | { since: string; lastReported: string }
  | { footer?: string }
);

/**
 * Anything carrying `start` / `lastReported` that can back a metric.
 *
 * - `*StateApiResponse` types are live-state envelopes whose `value` may be
 *   `null` when no observation has happened yet.
 * - `*EventApiResponse` types are real events with a non-null `value`:
 *   `BooleanEventApiResponse` is a momentary event (used by BUTTON), passed as
 *   an `E | null` field where `null` means "never happened";
 *   `EnumEventApiResponse` backs CAMERA's synchronously-built snapshot URL.
 */
export type CapabilityEvent =
  | NumericStateApiResponse
  | BooleanStateApiResponse
  | EnumStateApiResponse
  | BooleanEventApiResponse
  | EnumEventApiResponse;

/**
 * Narrows a capability event's `value` to its non-null form. Used to type the
 * `value` / `iconColor` / `iconHighlighted` / `isIssue` callbacks, which
 * `createCapabilityInstance` only invokes when an observed value is present.
 */
export type WithObservedValue<E> = E extends { value: infer V }
  ? Omit<E, 'value'> & { value: NonNullable<V> }
  : E;

/**
 * A config value that is either static, or a function resolved against the
 * metric's backing event (which may be `null` when there is no event).
 */
export type EventResolved<E extends CapabilityEvent | null, T> = T | ((event: E) => T);

/**
 * Config for `createCapabilityInstance`. Any of the display props may be a plain value
 * or a function of the backing event. `since` / `lastReported` are derived from
 * the event automatically unless given explicitly (or `footer` is used instead,
 * for metrics with no backing event).
 *
 * Most callbacks receive the event with its `value` narrowed to non-null —
 * `createCapabilityInstance` short-circuits state envelopes whose `value` is `null` to
 * a uniform "no reading" rendering, so per-capability callbacks never have to
 * branch on absence. The `icon` callback is the exception: each capability
 * picks its own neutral fallback icon for the unobserved state.
 */
export type CreateCapabilityConfig<E extends CapabilityEvent | null> = {
  icon: EventResolved<E, IconDefinition>;
  title: string;
  value: EventResolved<WithObservedValue<E>, ReactNode>;
  iconColor?: EventResolved<WithObservedValue<E>, string | undefined>;
  iconHighlighted?: EventResolved<WithObservedValue<E>, boolean | undefined>;
  isIssue?: EventResolved<WithObservedValue<E>, boolean | undefined>;
  isPrimaryControl?: boolean;
  onIconClick?: (ctx: IconClickContext) => void | Promise<void>;
  since?: string;
  lastReported?: string;
  footer?: string;
};

/**
 * One chart: which history to fetch and how to draw it.
 */
export interface GraphConfig {
  id: string;
  // Pill label. Required by GraphSectionConfig when a section has several graphs.
  name?: string;
  yAxis?: Record<string, {
    position: 'left' | 'right';
    min?: number;
    max?: number;
    suggestedMin?: number;
    label?: string;
  }>;
  yMin?: number;
  yMax?: number;
  suggestedYMin?: number;
  zones?: { min: number; max: number; color: string }[];
  timeUnit?: TimeUnit;
}

type GraphSectionChrome = {
  title: string;
  capabilityInstanceId?: number;
  overridePreset?: DateRangePreset;
  overrideStart?: string;
  overrideEnd?: string;
};

/**
 * One panel on the device page. Its chrome - title, date range - is shared by
 * every graph in it, and several graphs render as a pill toggle between them.
 */
export type GraphSectionConfig = GraphSectionChrome & (
  | { graphs: [GraphConfig] }
  | { graphs: (GraphConfig & { name: string })[] }
);

// ============================================================================
// Registry Types
// ============================================================================

/**
 * All valid capability types.
 */
export type CapabilityType = CapabilityInstanceApiResponse['type'];

/**
 * Extract a specific capability type from the CapabilityInstanceApiResponse union.
 */
export type ExtractCapability<T extends CapabilityType> =
  CapabilityInstanceApiResponse & { type: T };

export type RoomGroup = 'Doors' | 'Heating' | 'Lights' | 'Switches' | 'Media' | 'Sensors' | 'Appliances' | 'Other';

/**
 * UI configuration for a capability type.
 */
export interface CapabilityUIConfig<T extends CapabilityType> {
  priority: number;
  icon: IconDefinition;
  group?: RoomGroup;
  getCapabilityMetrics: (
    capability: ExtractCapability<T>,
    device: RestDeviceResponse
  ) => CapabilityMetric[];
  getGraphSections?: (capability: ExtractCapability<T>) => GraphSectionConfig[];
  getFloorPlanButton?: (capability: ExtractCapability<T>, device: RestDeviceResponse) => ReactNode;
}

/**
 * Registry type - ensures every capability type has a config.
 */
export type CapabilityUIRegistry = {
  [K in CapabilityType]: CapabilityUIConfig<K>;
};
