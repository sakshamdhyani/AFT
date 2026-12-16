/**
 * Pure routing engine (filters, flow selection, macro rendering). No I/O.
 * Built out in Phase 3; see docs/build/04-click-engine.md.
 */
import type { FlowType } from '@aft/shared';

export const ENGINE_VERSION = 1;

/** Flow tiers are evaluated forced → regular → default. */
export const FLOW_TIER_ORDER: readonly FlowType[] = ['forced', 'regular', 'default'];
