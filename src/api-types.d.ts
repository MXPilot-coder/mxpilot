/** console-api-v1-draft. Target types; capability status controls availability. */
export type OpaqueId = string;
export type RFC3339 = string;
export type Digest = string;
export type Mode = 'mock' | 'v1' | 'legacy';
export type CapabilityStatus = 'supported' | 'unavailable' | 'unconfigured';
export interface Capability { status: CapabilityStatus; reason?: string | null; source?: Mode | 'bridge' }
export interface Money { currency: string; amount_minor: number }
export interface Page<T> { items: T[]; next_cursor: string | null }
export interface CredentialRef { store: 'local_os_keychain' | 'control_plane_vault'; id: OpaqueId; scopes?: string[] }
export interface ApiErrorPayload { error: { code: string; message: string; retryable: boolean; details: Record<string, unknown>; request_id: string } }
export interface OperationAccepted { operation_id: OpaqueId; resource_id: OpaqueId | null; status: 'queued' }
export interface Operation<T = unknown> { id: OpaqueId; status: 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled'; resource_id?: OpaqueId | null; result?: T; error?: ApiErrorPayload | null }
export interface Capabilities { contract_version: string; mode?: Mode; demo?: boolean; discovery: Capability; ssh: Capability; cloud_power: Capability; lease_worker: Capability; artifact_upload: Capability; gitlink_create: Capability; gitlink_push: Capability; gitlink_pr: Capability }
export interface Provenance { kind: 'source_reported' | 'rule_inferred' | 'measured'; source_url?: string | null; observed_at?: RFC3339; evidence_artifact_id?: OpaqueId | null }
export interface Project {
  id: OpaqueId; name?: string; repository_url: string; resolved_commit: string | null; provider: string; category: string;
  license: string | null; score: number | null; score_reasons: string[]; source_observed_at: RFC3339;
  source_status: 'fresh' | 'cached' | 'partial' | 'unavailable'; provenance: Provenance[];
  resource_hints: { estimated_tier_gib?: number | null; gpu_count?: number | null; cpu_ram_gib?: number | null; disk_gib?: number | null; notes?: string[] };
  knowledge_refs: OpaqueId[]; execution_support: 'adapter_available' | 'plan_only' | 'unsupported';
  stars?: number | null; stars_growth?: number | null; demo?: boolean;
}
export interface Workload { mode: 'inference' | 'operator' | 'training'; dtype: string; quantization?: string; batch_size: number; max_input_tokens?: number; max_output_tokens?: number; tensor_parallel_size?: number; tensor_shapes?: number[][]; seed?: number }
export interface ModelAsset { id: OpaqueId; name: string; source: string; revision: string; sha256: Digest; worker_id?: OpaqueId | null; local_path?: string | null; dtype?: string; size_gib?: number | null; license?: string | null; demo?: boolean }
export type ModelImport = { source: 'public'; source_url: string; revision: string; expected_sha256?: Digest } | { source: 'worker_path'; worker_id: OpaqueId; local_path: string; expected_sha256?: Digest };
export interface Estimate {
  id: OpaqueId; revision?: number; status: 'queued' | 'running' | 'ready' | 'failed'; project_id: OpaqueId; source_commit: string;
  method: 'static_plus_rules' | 'probe' | 'measured'; confidence: 'low' | 'medium' | 'high';
  memory_gib: { weights?: number | null; kv_cache?: number | null; activations?: number | null; workspace?: number | null; framework?: number | null; estimated_peak: number | null; required_with_headroom: number | null; range_low: number | null; range_high: number | null };
  recommended_tier_gib?: 16 | 32 | 64 | null; gpu_count?: number; requires_probe: boolean; unknowns: string[];
  candidates: { tier_gib: 16 | 32 | 64; decision: 'preferred' | 'probe_only' | 'insufficient' | 'unnecessary_for_current_estimate' | 'unavailable'; reason?: string; worker_id?: OpaqueId | null; visible_gib?: number | null; available_gib?: number | null }[];
  cpu_ram_gib?: number | null; disk_gib?: number | null; interconnect_requirements?: string[]; policy_version: number; demo?: boolean;
}
export interface Quote { quote_id: OpaqueId; currency: string; amount_minor_per_hour: number | null; expires_at: RFC3339; billing_granularity: string; residual_charges?: string[] }
export interface ResourceOffer { id: OpaqueId; connector_id?: OpaqueId | null; tier_gib: 16 | 32 | 64; gpu_count: number; gpu_model?: string; available: boolean; worker_id?: OpaqueId | null; quote?: Quote | null; visible_gib?: number | null; available_gib?: number | null; demo?: boolean }
export interface AdapterSpec { id: OpaqueId; version: string; supported_parallelism?: string[] }
export interface ResourceConstraints { allowed_tiers_gib?: (16 | 32 | 64)[]; max_gpus?: number; preferred_worker_id?: OpaqueId | null; prefer_existing?: boolean; max_cost?: Money }
export interface Plan { id: OpaqueId; project_id: OpaqueId; estimate_id: OpaqueId; policy_version: number; source_commit: string; adapter: AdapterSpec; benchmark_profile?: string; resource_constraints?: ResourceConstraints; selected_worker_id?: OpaqueId | null; task_digest: Digest; frozen_at: RFC3339; budget?: Money; baseline?: 'available' | 'unavailable' | 'pending'; capability_gates?: string[]; container_digest?: Digest; evaluator_sha256?: Digest; demo?: boolean }
export interface Gpu { id: OpaqueId; model: string; tier_gib?: number; total_gib: number; available_gib: number; reserved_gib: number; visible_quota_gib?: number | null }
export interface Worker { id: OpaqueId; version: number; name?: string; status: 'online' | 'idle' | 'busy' | 'draining' | 'offline' | 'lost' | 'reconciling'; environment_fingerprint: string; boot_id?: string; gpus: Gpu[]; available_slots: number; active_leases?: OpaqueId[]; maca_version?: string | null; driver_version?: string | null; instance_id?: OpaqueId | null; last_heartbeat_at?: RFC3339; control_plane_host?: boolean; demo?: boolean }
export interface Connection { id: OpaqueId; version: number; label: string; transport: 'ssh' | 'https'; host: string; port: number; username?: string | null; credential_ref?: CredentialRef | null; control_plane_target?: string | null; status: 'disconnected' | 'probing' | 'probed' | 'untrusted' | 'trusted' | 'connected' | 'host_key_changed' | 'blocked_host_key_changed' | 'failed'; observed_fingerprint?: string | null; trusted_fingerprint?: string | null; last_error?: string | null; connected?: boolean; host_key_status?: string; trust_status?: 'unverified' | 'trusted' | 'changed' | 'tls_on_connect'; local_forward_url?: string; verification_note?: string }
export interface Policy {
  version: number; mode: 'bounded_autonomy' | 'manual';
  resources: { gpu_tiers_gib: (16 | 32 | 64)[]; max_gpus_per_run: number; max_concurrent_runs: number; allow_tier_escalation: boolean; max_attempts_per_run: number; max_run_seconds: number };
  budget: { currency: string; per_run_minor: number; daily_minor: number; unknown_price: 'require_decision' | 'reject'; daily_timezone?: string };
  power: { auto_start: boolean; auto_stop_idle_minutes: number; protect_control_plane: true };
  publishing: { enabled: boolean; target_id: OpaqueId | null; auto_create_repo: boolean; auto_push_branch: boolean; auto_open_pr: boolean; auto_merge: false; public_visibility_requires_decision: boolean };
  required_decisions: string[]; model_executor?: 'gpt-6.1' | string; demo?: boolean;
}
export type RunStatus = 'queued' | 'provisioning' | 'preparing' | 'building' | 'smoke_testing' | 'validating' | 'benchmarking' | 'completed' | 'waiting_decision' | 'retry_wait' | 'failed' | 'cancelling' | 'cancelled';
export interface Attempt { id: OpaqueId; number: number; status: RunStatus; worker_id?: OpaqueId | null; lease_id?: OpaqueId | null; started_at?: RFC3339 | null; ended_at?: RFC3339 | null; artifact_ids?: OpaqueId[] }
export interface CorrectnessResult { status: 'passed' | 'failed' | 'not_measured'; cases_passed?: number; cases_total?: number; max_absolute_error?: number | null; max_relative_error?: number | null; tolerance?: number | null; artifact_ids?: OpaqueId[] }
export interface PerformanceResult { status: 'passed' | 'no_gain' | 'failed' | 'not_measured' | 'not_comparable'; baseline_latency_ms?: number | null; target_latency_ms?: number | null; speedup?: number | null; warmup_count?: number; repeat_count?: number; timing_protocol?: string; baseline_environment?: string; target_environment?: string; artifact_ids?: OpaqueId[] }
export interface RunResult { outcome: 'accelerated' | 'no_gain' | 'partial' | 'failed' | 'cancelled' | 'deferred'; correctness: CorrectnessResult; performance: PerformanceResult; limitations?: string[] }
export interface RsiRound { round: number; hypothesis: string; patch_artifact_id?: OpaqueId | null; failing_input_artifact_id?: OpaqueId | null; evaluation?: RunResult; disposition: 'kept' | 'reverted' | 'failed'; reason: string }
export interface Run { id: OpaqueId; version: number; project_id: OpaqueId; batch_id: OpaqueId; plan_id: OpaqueId; status: RunStatus; stage?: string; attempt_id: OpaqueId; attempts: Attempt[]; worker_id: OpaqueId | null; source_commit?: string; model_executor?: string; workload?: Workload; elapsed_seconds?: number; cost?: Money; reserved_cost?: Money; result?: RunResult | null; artifact_manifest_digest?: Digest | null; rsi_history?: RsiRound[]; demo?: boolean }
export interface Batch { id: OpaqueId; version: number; label: string; status: 'queued' | 'running' | 'paused' | 'completed' | 'cancelling' | 'cancelled' | 'failed'; run_ids: OpaqueId[]; plan_ids?: OpaqueId[]; policy_version?: number; counts?: Partial<Record<'queued'|'running'|'completed'|'failed'|'waiting_decision'|'cancelled',number>>; cost?: Money; reserved?: Money; demo?: boolean }
export interface Artifact { id: OpaqueId; run_id: OpaqueId; attempt_id: OpaqueId; kind: 'log' | 'patch' | 'source' | 'result' | 'benchmark' | 'environment' | 'checkpoint' | 'manifest'; name?: string; sha256: Digest; size_bytes: number; created_at?: RFC3339; provenance?: Provenance; demo?: boolean }
export interface Thread { id: OpaqueId; version?: number; title: string; project_id?: OpaqueId | null; batch_id?: OpaqueId | null; unread_count?: number; updated_at?: RFC3339 }
export interface Message { id: OpaqueId; thread_id: OpaqueId; client_message_id?: OpaqueId | null; role: 'user' | 'assistant' | 'system'; text: string; attachments?: OpaqueId[]; created_at: RFC3339 }
export interface Decision { id: OpaqueId; version: number; status: 'pending' | 'approved' | 'rejected' | 'expired' | 'superseded'; run_id: OpaqueId | null; thread_id: OpaqueId; reason_code: string; title: string; summary: string; action: {kind: string; [key: string]: unknown}; action_digest: Digest; options: {id:string;label:string}[]; expires_at: RFC3339; on_expire: 'keep_blocked_no_new_charge'; demo?: boolean }
export interface ResolveDecision { option_id: 'approve_once' | 'reject' | 'defer'; expected_version: number; action_digest: Digest; client_message_id: OpaqueId; comment?: string }
export interface ConsoleEvent { event_id: OpaqueId; schema_version: 1; occurred_at: RFC3339; entity_type: string; entity_id: OpaqueId; entity_version: number; correlation_id?: OpaqueId | null; payload: Record<string,unknown> }
export interface PublishTarget { id: OpaqueId; version: number; connector_id: OpaqueId; namespace: string; repo_prefix: string; visibility: 'private' | 'public'; branch_pattern: string; allowed_content: string[]; status?: 'ready' | 'unconfigured' | 'unavailable' }
export interface Publication { id: OpaqueId; version: number; run_id: OpaqueId; target_id: OpaqueId; artifact_manifest_digest: Digest; policy_version?: number; status: 'queued' | 'waiting_decision' | 'creating_repository' | 'pushing' | 'opening_pr' | 'completed' | 'failed' | 'cancelled'; repository_url?: string | null; repository_id?: OpaqueId | null; branch?: string | null; commit?: string | null; pull_request_url?: string | null; completed_steps?: string[]; error?: ApiErrorPayload | null; demo?: boolean }
export interface Lease { lease_id: OpaqueId; run_id: OpaqueId; attempt_id: OpaqueId; fencing_token: number; expires_at: RFC3339; task_digest: Digest; task_spec: { source_commit: string; model_revision?: string | null; model_sha256?: Digest | null; container_digest: Digest; adapter: AdapterSpec; allowed_modify_paths: string[]; evaluator_sha256: Digest; input_artifact_ids?: OpaqueId[]; seed: number; timing_protocol: string; max_run_seconds: number; max_memory_gib: number; max_disk_gib: number; required_artifacts: string[]; model_executor?: string } }
export interface RequestOptions { idempotencyKey?: string }
export interface BridgeSettings { mode: Mode; target_url?: string | null; version: number; contract_version?: string; remote_authentication?: 'unconfigured' | 'configured' }
export interface EventConnectionStatus { status: 'connected' | 'polling' | 'reconnecting' | 'error'; mode?: Mode; message?: string }
export interface Session { csrf_token: string; settings: BridgeSettings; capabilities: Record<string,unknown> }
export interface ScanRequest { queries: string[]; providers: string[]; execution_site: 'control_plane' | 'bridge'; limit?: number }
export interface ProjectImport { repository_url: string; requested_ref?: string }
export interface EstimateCreate { project_id: OpaqueId; resolved_commit: string; model_asset_id?: OpaqueId | null; workload: Workload; target_backend: 'maca' }
export interface PlanCreate { project_id: OpaqueId; estimate_id: OpaqueId; policy_version: number; resource_constraints: ResourceConstraints; adapter: AdapterSpec; benchmark_profile: string; publish_target_id?: OpaqueId | null }
export interface BatchCreate { plan_ids: OpaqueId[]; policy_version: number; label: string }
export interface PublicationCreate { run_id: OpaqueId; target_id: OpaqueId; artifact_manifest_digest: Digest; policy_version: number; mode: 'research_branch' }
export interface WorkerEventBatch { fencing_token: number; events: { worker_event_id: OpaqueId; sequence: number; type: string; payload: Record<string,unknown> }[] }
export interface WorkerCompletion { fencing_token: number; result_manifest: RunResult; artifact_ids: OpaqueId[]; artifact_manifest_digest: Digest }
export type Query = Record<string,string|number|boolean|null|undefined>;
export interface ConsoleApiContract {
  init(): Promise<unknown>;
  get<T = unknown>(path: string, params?: Query): Promise<T>;
  post<T = unknown>(path: string, body?: unknown, options?: RequestOptions): Promise<T>;
  put<T = unknown>(path: string, body?: unknown, options?: RequestOptions): Promise<T>;
  localGet<T = unknown>(path: string, params?: Query): Promise<T>;
  localPost<T = unknown>(path: string, body?: unknown, options?: RequestOptions): Promise<T>;
  connectEvents(onEvent: (event: ConsoleEvent & {type?: string}) => void, onStatus?: (status: EventConnectionStatus) => void): () => void;
}
export declare class ApiError extends Error { status: number; code: string; retryable: boolean; details: Record<string,unknown>; request_id?: string }
export declare class ConsoleApi implements ConsoleApiContract {
  session: Session; settings: BridgeSettings; csrf: string; mode: Mode;
  init(): Promise<this>;
  get<T = unknown>(path: string, params?: Query): Promise<T>;
  post<T = unknown>(path: string, body?: unknown, options?: RequestOptions): Promise<T>;
  put<T = unknown>(path: string, body?: unknown, options?: RequestOptions): Promise<T>;
  localGet<T = unknown>(path: string, params?: Query): Promise<T>;
  localPost<T = unknown>(path: string, body?: unknown, options?: RequestOptions): Promise<T>;
  connectEvents(onEvent: (event: ConsoleEvent & {type?: string}) => void, onStatus?: (status: EventConnectionStatus) => void): () => void;
}
export declare class MockConsoleApi extends ConsoleApi {}
export declare class V1ConsoleApi extends ConsoleApi {}
export declare class LegacyMxPilotAdapter extends ConsoleApi {}
export declare function createConsoleApi(): Promise<ConsoleApi>;
