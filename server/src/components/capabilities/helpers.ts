import type { ReactNode } from 'react';
import { IconDefinition } from '@fortawesome/fontawesome-svg-core';
import { faFire, faQuestion, faStar, faTree } from '@fortawesome/free-solid-svg-icons';
import type { DeviceIcon, RestDeviceResponse } from '../../api/types';
import type { CapabilityType, CapabilityUIConfig, CapabilityMetric, GraphConfig, GraphSectionConfig } from './types';
import { registry } from './registry';

/**
 * Get the UI config for a specific capability type.
 */
export function getCapabilityConfig<T extends CapabilityType>(
  type: T
): CapabilityUIConfig<T> {
  return registry[type] as CapabilityUIConfig<T>;
}

/**
 * Get all metrics for a device, sorted by capability priority.
 */
export function getDeviceMetrics(device: RestDeviceResponse): CapabilityMetric[] {
  const capabilitiesWithMetrics: { priority: number; metrics: CapabilityMetric[] }[] = [];

  for (const capability of device.capabilities) {
    const config = registry[capability.type];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const metrics = (config.getCapabilityMetrics as any)(capability, device) as CapabilityMetric[];

    if (metrics.length > 0) {
      // A device can expose several instances of one capability (e.g. one
      // presence sensor reporting occupancy per zone). Qualify the titles so
      // the resulting cards are distinguishable from each other.
      const labelled = capability.instanceName
        ? metrics.map((metric) => ({ ...metric, title: `${metric.title} · ${capability.instanceName}` }))
        : metrics;

      capabilitiesWithMetrics.push({ priority: config.priority, metrics: labelled });
    }
  }

  // Sort by priority (lower = first)
  capabilitiesWithMetrics.sort((a, b) => a.priority - b.priority);

  // Flatten
  const result: CapabilityMetric[] = [];
  for (const group of capabilitiesWithMetrics) {
    result.push(...group.metrics);
  }
  return result;
}

const DEVICE_ICONS: Record<DeviceIcon, IconDefinition> = { star: faStar, tree: faTree, fire: faFire };

export function getDeviceIcon(device: RestDeviceResponse): IconDefinition {
  if (device.icon) {
    return DEVICE_ICONS[device.icon];
  }

  const configs = device.capabilities.map((capability) => registry[capability.type]);

  return configs.sort((a, b) => a.priority - b.priority)[0]?.icon ?? faQuestion;
}

export function getFloorPlanButton(device: RestDeviceResponse): ReactNode {
  const capability = device.capabilities
    .filter((c) => registry[c.type].getFloorPlanButton)
    .sort((a, b) => registry[a.type].priority - registry[b.type].priority)[0];

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return capability && (registry[capability.type].getFloorPlanButton as any)(capability, device);
}

/**
 * Get all graph sections for a device.
 */
export function getDeviceGraphSections(device: RestDeviceResponse): GraphSectionConfig[] {
  const sections: GraphSectionConfig[] = [];

  for (const capability of device.capabilities) {
    const config = registry[capability.type];

    if (config.getGraphSections) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const capabilitySections = (config.getGraphSections as any)(capability) as GraphSectionConfig[];

      sections.push(...capabilitySections.map((section) => capability.instanceId === null ? section : {
        ...section,
        instanceId: capability.instanceId,
        title: capability.instanceName ? `${section.title} · ${capability.instanceName}` : section.title
      }));
    }
  }

  return sections;
}

// Finds the section a given history id belongs to, so a page outside the device
// details page can render one of its graphs without redeclaring the config.
export function getDeviceGraphSection(device: RestDeviceResponse, graphId: string): GraphSectionConfig | undefined {
  return getDeviceGraphSections(device).find((section) => {
    const graphs: GraphConfig[] = section.graphs;

    return graphs.some((graph) => graph.id === graphId);
  });
}

// Icon colour is a state signal, not decoration. See `getMetricIconColor`.
const ICON_COLOR_NEUTRAL = 'light-dark(var(--mantine-color-gray-4), var(--mantine-color-dark-3))';
const ICON_COLOR_ISSUE = 'var(--mantine-color-red-6)';
const ICON_COLOR_ACTIVE_FALLBACK = 'var(--mantine-primary-color-filled)';

// Darker neutral used for the clickable filled-button background, so a white
// glyph on top stays legible.
const ICON_BG_NEUTRAL = 'light-dark(var(--mantine-color-gray-6), var(--mantine-color-dark-4))';

type MetricColorInputs = { iconColor?: string; iconHighlighted?: boolean; isIssue?: boolean };

function resolveSemanticColor(metric: MetricColorInputs | undefined, neutral: string): string {
  if (!metric) {
    return neutral;
  }

  if (metric.isIssue) {
    return ICON_COLOR_ISSUE;
  }

  if (metric.iconHighlighted === undefined) {
    return metric.iconColor ?? neutral;
  }

  if (metric.iconHighlighted) {
    return metric.iconColor ?? ICON_COLOR_ACTIVE_FALLBACK;
  }

  return neutral;
}

/**
 * Resolves the colour a metric's icon should render in when shown as a bare
 * glyph (non-clickable). Colour is reserved for meaning, never decoration:
 *
 * - `isIssue` wins outright and renders red.
 * - `iconHighlighted` defined means the metric has an active/inactive concept:
 *   `iconColor` (the "active" colour) shows only while highlighted, otherwise
 *   the icon is neutral grey.
 * - `iconHighlighted` undefined means there is no active/inactive concept; an
 *   `iconColor` here is treated as intrinsic and always shown (rare — e.g. a
 *   bin's collection colour). Most such metrics leave `iconColor` unset and
 *   stay neutral grey.
 */
export function getMetricIconColor(metric?: MetricColorInputs): string {
  return resolveSemanticColor(metric, ICON_COLOR_NEUTRAL);
}

/**
 * Resolves the filled background colour for a clickable metric icon. Same
 * semantics as `getMetricIconColor`, but uses a darker neutral so the white
 * glyph placed on top stays legible.
 */
export function getMetricButtonBackgroundColor(metric?: MetricColorInputs): string {
  return resolveSemanticColor(metric, ICON_BG_NEUTRAL);
}

export function getIsConnected(device: RestDeviceResponse): boolean | null {
  const conn = device.capabilities.find(c => c.type === 'CONNECTIVITY');
  return conn ? conn.isConnected.value : null;
}
