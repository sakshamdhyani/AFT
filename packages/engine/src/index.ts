/**
 * Routing engine: filters, flow selection, schema execution and macro rendering.
 * Pure logic plus a ClickStore interface for live counters; see docs/build/04-click-engine.md.
 */
import type { FlowType } from '@aft/shared';

export const ENGINE_VERSION = 1;

/** Flow tiers are evaluated forced → regular → default. */
export const FLOW_TIER_ORDER: readonly FlowType[] = ['forced', 'regular', 'default'];

export * from './types.js';
export * from './subid.js';
export * from './match.js';
export * from './ip.js';
export * from './macros.js';
export * from './redirect.js';
export * from './lptoken.js';
export * from './filters.js';
export * from './compile.js';
export * from './engine.js';
export * from './store.js';
export * from './net.js';
