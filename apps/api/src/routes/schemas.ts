import { z } from 'zod';
import { ENUMS, PERMISSION_SECTIONS } from '@aft/shared';

export const idParam = z.object({ id: z.string().regex(/^\d+$/, 'Must be a numeric id') });

export const loginSchema = z
  .string()
  .trim()
  .min(2)
  .max(64)
  .regex(/^[\p{L}\p{N}_.@-][\p{L}\p{N}_.@ -]*$/u, 'Letters, digits, spaces and _ . @ - only');

export const timezoneSchema = z.string().refine((tz) => {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}, 'Unknown time zone');

export const languageSchema = z.enum(['en']);

export const userOut = z.object({
  id: z.string(),
  login: z.string(),
  role: z.enum(ENUMS.user_role),
  language: z.string(),
  timezone: z.string(),
  state: z.enum(ENUMS.entity_state),
  last_login_at: z.string().nullable(),
  created_at: z.string(),
});

export const sectionPermissionSchema = z.object({
  section: z.enum(PERMISSION_SECTIONS),
  level: z.enum(ENUMS.access_level),
  group_ids: z.array(z.string().regex(/^\d+$/)).default([]),
  resource_ids: z.array(z.string().regex(/^\d+$/)).default([]),
});

export const okOut = z.object({ ok: z.literal(true) });

export const iso = (d: Date | string | null | undefined): string | null =>
  d == null ? null : new Date(d).toISOString();
