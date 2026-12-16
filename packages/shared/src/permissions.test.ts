import { describe, expect, it } from 'vitest';
import { can, expandHiddenMetrics, scope, visibleSections, type PermissionSubject } from './index.js';

const admin: PermissionSubject = { id: '1', role: 'admin', permissions: {} };
const member = (perms: PermissionSubject['permissions']): PermissionSubject => ({
  id: '7',
  role: 'member',
  permissions: perms,
});
const p = (
  level: 'none' | 'full' | 'read_only' | 'selected' | 'created_and_selected',
  ids: string[] = [],
  groups: string[] = [],
) => ({
  level,
  resource_ids: ids,
  group_ids: groups,
});

describe('scope', () => {
  it('gives admins everything', () => {
    expect(scope(admin, 'campaigns')).toEqual({ kind: 'all' });
  });
  it('defaults members to none', () => {
    expect(scope(member({}), 'offers')).toEqual({ kind: 'none' });
  });
  it('read_only without groups is all, with groups is a subset', () => {
    expect(scope(member({ offers: p('read_only') }), 'offers')).toEqual({ kind: 'all' });
    expect(scope(member({ offers: p('read_only', [], ['3']) }), 'offers')).toEqual({
      kind: 'subset',
      ids: [],
      groupIds: ['3'],
    });
  });
  it('created_and_selected includes own items', () => {
    expect(scope(member({ landings: p('created_and_selected', ['5']) }), 'landings')).toEqual({
      kind: 'subset',
      ids: ['5'],
      groupIds: [],
      createdBy: '7',
    });
  });
});

describe('can', () => {
  const sel = member({ campaigns: p('selected', ['10'], ['2']) });
  it('selected: edits listed items and items in listed groups only, cannot create', () => {
    expect(can(sel, 'update', 'campaigns', { id: '10' })).toBe(true);
    expect(can(sel, 'update', 'campaigns', { id: '11', group_id: '2' })).toBe(true);
    expect(can(sel, 'update', 'campaigns', { id: '11', group_id: '3' })).toBe(false);
    expect(can(sel, 'create', 'campaigns')).toBe(false);
  });
  it('read_only: reads but never writes', () => {
    const ro = member({ offers: p('read_only') });
    expect(can(ro, 'read', 'offers', { id: '1' })).toBe(true);
    expect(can(ro, 'update', 'offers', { id: '1' })).toBe(false);
    expect(can(ro, 'create', 'offers')).toBe(false);
  });
  it('created_and_selected: creates, and edits what it created', () => {
    const cs = member({ landings: p('created_and_selected') });
    expect(can(cs, 'create', 'landings')).toBe(true);
    expect(can(cs, 'delete', 'landings', { id: '4', created_by: '7' })).toBe(true);
    expect(can(cs, 'delete', 'landings', { id: '4', created_by: '8' })).toBe(false);
  });
  it('full: everything in the section', () => {
    const f = member({ domains: p('full') });
    expect(can(f, 'create', 'domains')).toBe(true);
    expect(can(f, 'delete', 'domains', { id: '9' })).toBe(true);
    expect(can(f, 'read', 'campaigns', { id: '9' })).toBe(false);
  });
  it('admins can do anything', () => {
    expect(can(admin, 'delete', 'reports', { id: '1' })).toBe(true);
  });
});

describe('visibleSections', () => {
  it('hides sections with no access', () => {
    expect(visibleSections(member({ offers: p('full'), campaigns: p('none') }))).toEqual(['offers']);
    expect(visibleSections(admin)).toHaveLength(7);
  });
});

describe('expandHiddenMetrics', () => {
  it('hiding revenue hides profit, ROI and EPC; hiding cost hides CPA', () => {
    const h = expandHiddenMetrics(['revenue_confirmed']);
    expect(h.has('profit_confirmed')).toBe(true);
    expect(h.has('roi_confirmed')).toBe(true);
    expect(h.has('epc_confirmed')).toBe(true);
    expect(h.has('cpa')).toBe(false);
    expect(expandHiddenMetrics(['cost']).has('cpa')).toBe(true);
  });
});
