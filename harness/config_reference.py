"""Read-only lookup over measured sweeps, gated by environment and numerical-contract hashes."""
from .kernel_template import candidate_hash
from .sweep import analyze

CONTRACT_FILES = ('harness/evaluate.py', 'harness/kernel_template.py')


def reference(sweep, records, fingerprint, hashes):
    out = {'status': 'unavailable', 'usable': False, 'recommended': [], 'avoid': [],
           'scope': 'recorded advisory table; not verified; no model or reinforcement learning',
           'limits': 'Only the recorded shapes/dtype and device slice. Clocks, quota and load require checking before reuse.'}
    if not sweep:
        return {**out, 'reason': 'no_completed_sweep'}
    out.update(sweep_id=sweep['id'], environment_fingerprint=sweep.get('environment_fingerprint'),
               evidence_url='/api/sweeps/' + sweep['id'], contract_files=list(CONTRACT_FILES))
    if sweep.get('status') != 'completed' or sweep.get('adapter') != 'rmsnorm-dsl-v1':
        return {**out, 'reason': 'sweep_incomplete_or_adapter_mismatch'}
    if not fingerprint or sweep.get('environment_fingerprint') != fingerprint:
        return {**out, 'reason': 'environment_mismatch'}
    frozen = sweep.get('controller_sha256') or {}
    if any(not hashes.get(p) or hashes[p] != frozen.get(p) for p in CONTRACT_FILES):
        return {**out, 'reason': 'evaluation_contract_changed'}
    items = []
    if sweep.get('planned_runs', len(sweep.get('runs', []))) != len(sweep.get('runs', [])):
        return {**out, 'reason': 'evidence_missing'}
    for item in sweep.get('runs', []):
        run = records.get(item['run_id'])
        if not run or run.get('status') in ('queued', 'running'):
            return {**out, 'reason': 'evidence_missing'}
        if item.get('candidate_hash') != candidate_hash(item['config']):
            return {**out, 'reason': 'candidate_template_changed'}
        result = run.get('result') or {}
        if result and result.get('environment', {}).get('fingerprint') != fingerprint:
            return {**out, 'reason': 'mixed_measurement_environment'}
        items.append({**item, 'run': run})
    # Replay rather than silently trusting an obsolete analysis (e.g. a one-sample trial).
    analysis = analyze(items)
    out.update(decision=analysis['decision'], configs_measured=analysis['configs_measured'],
               attempted=len(items), failed=analysis['runs_failed'], ranking_correlation=analysis.get('spearman_between_rounds'))
    if analysis['decision'] != 'table_lookup' or analysis.get('spearman_between_rounds') is None or analysis['configs_total'] != 16:
        return {**out, 'reason': 'insufficient_or_unstable_ranking'}
    selected = set(analysis.get('top_tied_set', []))
    for row in sorted(analysis['table'], key=lambda r: r['median_ms'] if r['median_ms'] is not None else float('inf')):
        if row['key'] in selected and row['failed'] == 0:
            out['recommended'].append({k: row[k] for k in ('key', 'config', 'median_ms', 'n', 'relative_spread')})
        if row['n'] == 0 and row['failed'] >= 3:
            out['avoid'].append({k: row[k] for k in ('key', 'config', 'failed', 'failure_reasons')})
    return {**out, 'status': 'reference_available', 'usable': True, 'reason': 'matching_recorded_contract',
            'selection_rule': '2-sigma heuristic shortlist, not a statistical equivalence test or a unique champion',
            'failure_rule': 'Repeated observed failures in this contract only; hardware root cause is not proven'}


def lookup(runner):
    sweeps = [s for s in runner.store.all('sweep') if s.get('status') == 'completed' and s.get('adapter') == 'rmsnorm-dsl-v1']
    records = {r['id']: r for r in runner.store.all('run')} if sweeps else {}
    env = (runner.environment or {}).get('fingerprint')
    hashes = runner.integrity()
    results = [reference(s, records, env, hashes) for s in sweeps]
    return next((r for r in results if r['usable']), results[0] if results else reference(None, {}, env, hashes))
