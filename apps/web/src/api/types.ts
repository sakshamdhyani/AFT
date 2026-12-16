export type Role = 'admin' | 'member';
export type AccessLevel = 'none' | 'full' | 'read_only' | 'selected' | 'created_and_selected';
export type Section = 'campaigns' | 'offers' | 'landings' | 'sources' | 'networks' | 'domains' | 'reports';

export interface SectionPermission {
  section: Section;
  level: AccessLevel;
  group_ids: string[];
  resource_ids: string[];
}

export interface Me {
  user: {
    id: string;
    login: string;
    role: Role;
    language: string;
    timezone: string;
    totp_enabled?: boolean;
  };
  permissions: SectionPermission[];
  hidden_metrics: string[];
  hideable_metrics: { key: string; label: string }[];
}

export interface User {
  id: string;
  login: string;
  role: Role;
  language: string;
  timezone: string;
  state: 'active' | 'disabled';
  last_login_at: string | null;
  created_at: string;
}

export interface UserListItem extends User {
  api_keys: number;
  totp_enabled: boolean;
}

export interface UserDetail extends User {
  permissions: SectionPermission[];
  hidden_metrics: string[];
}

export interface ApiKey {
  id: string;
  name: string;
  prefix: string;
  last_used_at: string | null;
  created_at: string;
}

export interface Branding {
  app_name: string;
  logo: string | null;
  favicon: string | null;
  primary_color: string;
}
