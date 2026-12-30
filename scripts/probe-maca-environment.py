"""Read-only environment inventory. No imports of GPU frameworks or GPU kernels."""
import datetime
import importlib.metadata
import json
import pathlib
import platform
import re
import shutil
import subprocess
import sys


def command(arguments, seconds=8):
    try:
        result = subprocess.run(arguments, capture_output=True, text=True, timeout=seconds)
        return {"exit_code": result.returncode, "stdout": result.stdout[:6000]}
    except (OSError, subprocess.TimeoutExpired) as error:
        return {"error_type": type(error).__name__}


os_release = {}
try:
    for line in pathlib.Path('/etc/os-release').read_text().splitlines():
        key, separator, value = line.partition('=')
        if separator and key in ('ID', 'VERSION_ID', 'PRETTY_NAME'):
            os_release[key.lower()] = value.strip('"')
except OSError:
    pass

packages = {}
for name in ('torch', 'triton', 'numpy', 'torchvision', 'torchaudio'):
    try:
        packages[name] = importlib.metadata.version(name)
    except importlib.metadata.PackageNotFoundError:
        packages[name] = None

sdk_files = {}
for filename in ('/opt/maca/Version.txt', '/opt/maca/.version.txt', '/opt/maca/version.txt', '/opt/maca/.info/version'):
    file = pathlib.Path(filename)
    if file.is_file():
        sdk_files[filename] = file.read_text(errors='replace')[:300]

compilers = {}
for name in ('mxcc', 'mc++', 'mcc', 'nvcc', 'clang++', 'g++'):
    found = shutil.which(name)
    if name == 'mxcc' and pathlib.Path('/opt/maca/mxgpu_llvm/bin/mxcc').is_file():
        found = '/opt/maca/mxgpu_llvm/bin/mxcc'
    if found:
        compilers[name] = {"path": found, "version": command([found, '--version'])}

smi_path = shutil.which('mx-smi')
smi = command([smi_path]) if smi_path else {"error_type": "NotInstalled"}
if 'stdout' in smi:
    smi['summary'] = [line for line in smi.pop('stdout').splitlines()
                      if re.search(r'Driver|MACA|C500|MiB|GiB|vDevice', line, re.I)][:24]
inventory_text = '\n'.join(smi.get('summary', []))
driver_match = re.search(r'Driver Version:\s*([0-9.]+)', inventory_text)
sdk_match = re.search(r'MACA Version:\s*([0-9.]+)', inventory_text)

print(json.dumps({
    "schema_version": 1,
    "captured_at": datetime.datetime.now(datetime.timezone.utc).isoformat(),
    "source": "ssh_read_only_probe",
    "os": platform.system().lower(),
    "architecture": platform.machine(),
    "os_release": os_release,
    "python": platform.python_version(),
    "python_executable": sys.executable,
    "package_scope": "selected_interpreter_only",
    "maca_version": sdk_match.group(1) if sdk_match else None,
    "driver_version": driver_match.group(1) if driver_match else None,
    "packages": packages,
    "sdk_version_files": sdk_files,
    "compilers": compilers,
    "device_inventory": smi,
    "container_digest": None,
    "image": {"reference": None, "digest": None},
    "container_digest_status": "requires_platform_or_host_runtime_evidence",
    "gpu_workload_executed": False,
    "environment_modified": False
}, ensure_ascii=False))
