"""Rebuild the card apps, check their routes, and time interleaved passing runs."""

import argparse
import json
import os
from pathlib import Path
import platform
import shutil
import statistics
import subprocess

from agents import HERE, PRODUCTS, prepare_dependencies


def save(path, data):
    path.write_text(json.dumps(data, indent=2) + '\n')


def verify(app, env):
    steps = [
        ('generate', ['npm', 'run', '--if-present', 'generate']),
        ('typecheck', ['node_modules/.bin/tsc', '--strict', '--noEmit', '-p', 'tsconfig.json']),
        ('routes', ['node', '--import', 'tsx', HERE / 'smoke.mjs', app]),
    ]
    evidence = {}
    for step, command in steps:
        try:
            proc = subprocess.run(command, cwd=app, env=env if step == 'routes' else None,
                                  timeout=120, text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        except subprocess.TimeoutExpired:
            evidence[step] = {'failure': '120 second hang guard'}
            return evidence
        evidence[step] = {'exitCode': proc.returncode}
        if proc.returncode:
            evidence[step]['output'] = proc.stdout
            return evidence
        if step == 'routes':
            evidence[step]['observed'] = json.loads(proc.stdout.splitlines()[-1])
    return evidence


def main(output, selection, source, check_only):
    output.mkdir(parents=True)
    prepare_dependencies()
    env = {**os.environ, 'NODE_ENV': 'production'}
    verification = {}
    for name in selection:
        app = output / name
        shutil.copytree(source / name, app, ignore=shutil.ignore_patterns(
            'node_modules', 'docs', '.flamme', '.houdini', '__generated__', 'generated', 'graphql-env.d.ts'))
        fixed = ('contract.ts', 'schema.graphql')
        changed = [file for file in fixed if (app / file).exists() and
                   (app / file).read_bytes() != (HERE / 'starter' / file).read_bytes()]
        if changed:
            verification[name] = {'inputs': {'changed': changed}}
            continue
        for file in fixed:
            shutil.copy(HERE / 'starter' / file, app)
        (app / 'node_modules').symlink_to(HERE / 'node_modules')
        verification[name] = verify(app, env)
        print(name, json.dumps(verification[name]), flush=True)

    save(output / 'verification.json', verification)
    passed = [name for name in selection if 'observed' in verification[name].get('routes', {})]
    if passed and not check_only:
        measure(output, passed, env)
    return len(passed) == len(selection)


def measure(output, selection, env):
    samples = {name: [] for name in selection}
    results = {
        'platform': platform.platform(), 'machine': platform.machine(), 'cpuCount': os.cpu_count(),
        'loadAtStart': os.getloadavg(), 'node': subprocess.check_output(['node', '--version'], text=True).strip(),
        'samples': samples, 'order': []
    }
    for round_number in range(6):
        offset = round_number % len(selection)
        order = selection[offset:] + selection[:offset]
        results['order'].append(order)
        for name in order:
            proc = subprocess.run(['node', '--import', 'tsx', HERE / 'measure.mjs', output / name],
                                  cwd=output / name, env=env, check=True, timeout=120,
                                  stdout=subprocess.PIPE, text=True)
            sample = json.loads(proc.stdout.splitlines()[-1])
            samples[name].append(sample)
            print(name, round(sample['msPerJourney'], 3), 'ms/journey', flush=True)
    results['medianMsPerJourney'] = {
        name: statistics.median(s['msPerJourney'] for s in series) for name, series in samples.items()
    }
    results['loadAtEnd'] = os.getloadavg()
    save(output / 'timings.json', results)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('output', type=Path)
    parser.add_argument('products', nargs='*')
    parser.add_argument('--apps', type=Path, default=HERE / 'solutions')
    parser.add_argument('--check-only', action='store_true')
    args = parser.parse_args()
    names = args.products or list(PRODUCTS)
    if not set(names) <= PRODUCTS.keys() or len(set(names)) != len(names):
        parser.error('Choose distinct products from ' + ', '.join(PRODUCTS))
    raise SystemExit(0 if main(args.output.resolve(), names, args.apps, args.check_only) else 1)
