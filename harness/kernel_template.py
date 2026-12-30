"""Trusted, finite migration DSL. Model text never becomes executable Python."""
import hashlib

SPACE = {'num_warps': [1, 2, 4, 8], 'rows_per_program': [1, 2, 4, 8]}


def validate_config(value):
    if not isinstance(value, dict) or set(value) != set(SPACE):
        raise ValueError('CANDIDATE_CONTRACT: only num_warps and rows_per_program are allowed')
    for key, choices in SPACE.items():
        if type(value[key]) is not int or value[key] not in choices:
            raise ValueError('CANDIDATE_CONTRACT: invalid '+key)
    return {key: value[key] for key in SPACE}


def render_candidate(config):
    config = validate_config(config)
    return '''"""MXPilot controller-generated MetaX Triton RMSNorm candidate.
Semantic contract: contiguous 2D FP16, no affine weight, FP32 accumulation, eps=1e-6.
The model selects finite launch/layout parameters; it cannot inject source code.
"""
import torch
import triton
import triton.language as tl

@triton.jit
def _kernel(X, Y, M: tl.constexpr, N: tl.constexpr, BLOCK: tl.constexpr, ROWS: tl.constexpr):
    rows = tl.program_id(0) * ROWS + tl.arange(0, ROWS)
    columns = tl.arange(0, BLOCK)
    offsets = rows[:, None] * N + columns[None, :]
    mask = (rows[:, None] < M) & (columns[None, :] < N)
    values = tl.load(X + offsets, mask, other=0).to(tl.float32)
    variance = tl.sum(values * values, axis=1) / N
    normalized = values * tl.rsqrt(variance[:, None] + 1.0e-6)
    tl.store(Y + offsets, normalized, mask)

def rmsnorm(x):
    if x.ndim != 2 or not x.is_contiguous() or x.dtype != torch.float16:
        raise ValueError("contiguous two-dimensional FP16 tensor required")
    y = torch.empty_like(x)
    _kernel[(triton.cdiv(x.shape[0], ROWS),)](x, y, x.shape[0], x.shape[1],
        triton.next_power_of_2(x.shape[1]), ROWS, num_warps=WARPS)
    return y
''' + f'\nROWS = {config["rows_per_program"]}\nWARPS = {config["num_warps"]}\n'


def candidate_hash(config):
    return hashlib.sha256(render_candidate(config).encode()).hexdigest()


def proposal_schema():
    return {'type':'object','additionalProperties':False,
            'properties':{'config':{'type':'object','additionalProperties':False,
                                     'properties':{key:{'type':'integer','enum':values} for key,values in SPACE.items()},
                                     'required':list(SPACE)},
                          'hypothesis':{'type':'string'},'migration_notes':{'type':'string'},
                          'regression_checks':{'type':'array','items':{'type':'string'}}},
            'required':['config','hypothesis','migration_notes','regression_checks']}


def validate_proposal(value):
    if not isinstance(value,dict) or set(value) != {'config','hypothesis','migration_notes','regression_checks'}:
        raise ValueError('AGENT_SCHEMA: proposal fields differ from the fixed schema')
    value['config']=validate_config(value['config'])
    for key in ['hypothesis','migration_notes']:
        if not isinstance(value[key],str) or not 10 <= len(value[key]) <= 6000:
            raise ValueError('AGENT_SCHEMA: invalid '+key)
    checks=value['regression_checks']
    if not isinstance(checks,list) or not 1 <= len(checks) <= 12 or any(not isinstance(s,str) or len(s)>1000 for s in checks):
        raise ValueError('AGENT_SCHEMA: invalid regression checks')
    return value
