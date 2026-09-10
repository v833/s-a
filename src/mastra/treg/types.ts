/**
 * Treg 工具网关类型定义
 */

export interface TregEndpointCost {
  type?: string;
  value?: number;
  currency?: string;
  usd?: number;
  per?: number;
  unit?: string;
  source?: string;
  confidence?: string;
  note?: string;
}

export interface TregCatalogEndpointInput {
  queryParams?: Record<
    string,
    {
      type?: string;
      required?: boolean;
      note?: string;
      example?: any;
    }
  >;
  bodyType?: string;
  body?: Record<
    string,
    {
      type?: string;
      required?: boolean;
      note?: string;
      example?: any;
    }
  >;
  note?: string;
}

export interface TregCatalogEndpoint {
  id: string;
  provider: string;
  provider_display?: string;
  name: string;
  summary?: string;
  method: string;
  path: string;
  scope?: string;
  tier?: string;
  kind?: string;
  domain?: string;
  call_template?: string;
  cost?: TregEndpointCost;
  platform?: string;
  platform_label?: string;
  capability?: string;
  capability_description?: string;
  input?: TregCatalogEndpointInput;
  test_request?: Record<string, any>;
  observed?: {
    samples?: number;
    decided?: number;
    ok_rate?: number;
    p50_ms?: number | null;
    p95_ms?: number | null;
    last_ok_days?: number;
  };
}

export interface TregSearchResult {
  query: string;
  count: number;
  total: number;
  results: TregCatalogEndpoint[];
  hints?: string[];
}

export interface TregEndpointDetail {
  endpoint: TregCatalogEndpoint;
  provider?: string;
  siblings?: any[];
  related_capabilities?: Array<{
    endpoint_id: string;
    capability: string;
    does: string;
  }>;
  routing?: {
    contract?: any;
    plan?: Array<{
      endpoint_id: string;
      usd: number;
      hit_rate?: number;
      works?: number;
    }>;
    also?: Array<{
      endpoint_id: string;
      usd: number;
    }>;
    headers?: Record<string, string>;
  };
  call_template?: string;
  example_response?: any;
  hints?: string[];
}

export interface TregLedgerEntry {
  id: string;
  kind: string;
  amount_micro: number;
  amount_usd: number;
  block_id?: string | null;
  call_id?: string | null;
  endpoint_id?: string;
  meta?: Record<string, any>;
  created_at: string;
}

export interface TregBalance {
  org_id?: string;
  balance_usd?: number;
  balance_micro?: number;
  promo_grant_micro?: number;
  blocks?: any[];
  holds?: any[];
  entries?: TregLedgerEntry[];
}

export interface TregToolBinding {
  secret_id?: number;
  injector?: string;
  location?: string;
  name?: string;
  format?: string;
  secret_field?: string;
}

export interface TregToolExample {
  method?: string;
  path?: string;
  note?: string;
}

export interface TregTool {
  id: number;
  name: string;
  owner?: string;
  base_url: string;
  host?: string;
  bindings?: TregToolBinding[];
  health_check?: {
    method?: string;
    path?: string;
    expect_status?: number;
  } | null;
  examples?: TregToolExample[];
  cli?: string | null;
}

export interface TregSecret {
  id: number;
  name: string;
  kind: string;
  owner?: string;
  bundle_id?: string | null;
}

export interface TregCallOptions {
  path?: string;
  method?: string;
  queryParams?: Record<string, any>;
  data?: any;
  headers?: Record<string, string>;
  timeoutMs?: number;
  org?: string;
}
