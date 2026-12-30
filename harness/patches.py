"""Controller-owned provenance for bounded candidate changes; never accepts arbitrary code."""
import difflib
import hashlib
import json
from pathlib import Path


def build_manifest(run, adapter, before, after, config, evaluator_hashes):
    changed={'path':'candidate.py','before_sha256':hashlib.sha256(before.encode()).hexdigest(),
             'after_sha256':hashlib.sha256(after.encode()).hexdigest(),
             'diff':''.join(difflib.unified_diff(before.splitlines(True),after.splitlines(True),fromfile='controller-baseline.py',tofile='candidate.py'))}
    candidate=run.get('candidate') or {}
    manifest={'schema':'mxpilot-patch-v1','run_id':run['id'],'parent_trial':run.get('parent_id'),
        'adapter':adapter,'config':config,'origin':('controller exhaustive sweep; no model involved'
            if run.get('sweep_id') else 'controller template; model selects finite parameters only'
            if run.get('agent_proposal') else 'developer-authored controller adapter; no model-generated code'),
        'source_repository':candidate.get('repository'),'source_commit':candidate.get('commit'),
        'source_relation':'source of research inspiration; this manifest is not an upstream repository patch',
        'files':[changed],'evaluator_sha256':evaluator_hashes,'allowed_changes':['candidate.py','candidate-config.json'],
        'regression_required':['fixed correctness cases','boundary shapes and seeds','same-device paired timing'],
        'rollback_conditions':['correctness fails','VRAM budget exceeded','evaluator integrity fails','performance regression'],
        'promotion':'recorded; reviewed=false; no automatic verified'}
    manifest['manifest_sha256']=hashlib.sha256(json.dumps(manifest,sort_keys=True,ensure_ascii=False).encode()).hexdigest()
    return manifest


def write_manifest(folder, manifest):
    (Path(folder)/'patch-manifest.json').write_text(json.dumps(manifest,ensure_ascii=False,indent=2))
    (Path(folder)/'candidate.patch').write_text(manifest['files'][0]['diff'])
