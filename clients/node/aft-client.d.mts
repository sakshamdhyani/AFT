import type { IncomingMessage, ServerResponse } from 'node:http';

export interface AftVisitor {
  ip: string;
  user_agent?: string;
  referrer?: string;
  language?: string;
  x_requested_with?: string;
  visitor_code?: string;
  query?: Record<string, string>;
}

export interface AftClick {
  subid: string | null;
  campaign_id: string;
  flow_id: string | null;
  landing_id: string | null;
  offer_id: string | null;
  action:
    | { type: 'redirect'; redirect_type: string; url: string }
    | { type: 'html' | 'text'; body: string }
    | { type: 'none' };
  is_bot: boolean;
  is_unique_campaign: boolean;
  visitor_code: string | null;
  info: Record<string, string>;
}

export class AftClient {
  constructor(
    trackerUrl: string,
    token: string,
    opts?: { timeoutMs?: number; trustProxy?: boolean; fetch?: typeof fetch },
  );
  visitor(req: IncomingMessage & { ip?: string; originalUrl?: string }): Required<AftVisitor>;
  click(input: IncomingMessage | AftVisitor, extraParams?: Record<string, string>): Promise<AftClick | null>;
  execute(click: AftClick | null, res: ServerResponse): boolean;
}
