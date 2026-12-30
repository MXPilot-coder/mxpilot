"""Authenticate browser write tests without putting the token in argv or logs."""
import os
from pathlib import Path


def authenticate(context, base):
    status = context.request.get(base + '/api/session').json()
    if not status.get('token_required') or status.get('authenticated'):
        return
    path = Path(os.environ.get('MXPILOT_TEST_TOKEN_FILE', str(Path(__file__).resolve().parents[1]/'runtime/access-token')))
    if not path.is_file():
        raise RuntimeError('Set MXPILOT_TEST_TOKEN_FILE to the target service access-token file before write tests')
    response = context.request.post(base + '/api/session', data={'token': path.read_text().strip()})
    if response.status != 200:
        raise RuntimeError('Test authentication rejected; check the service and token file')
