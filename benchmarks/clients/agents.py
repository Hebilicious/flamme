"""Run a fresh Codex CLI session against each copy of the card app."""
import argparse
import concurrent.futures
import json
from pathlib import Path
import shutil
import subprocess
import time

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
PRODUCTS = json.loads((HERE / 'products.json').read_text())
MODEL = 'gpt-6.2-sol'
LIMIT_SECONDS = 900


def prepare_dependencies():
    modules = HERE / 'node_modules'
    scope = modules / '@flamme'
    scope.mkdir(exist_ok=True)
    for package in ('core', 'runtime', 'router', 'vue', 'cli', 'local'):
        link = scope / package
        if not link.exists():
            link.symlink_to(ROOT / 'packages' / package)
    cli = modules / '.bin/flamme'
    if not cli.exists():
        cli.symlink_to(ROOT / 'packages/cli/dist/bin.js')


def run(product, output):
    work = output / product
    shutil.copytree(HERE / 'starter', work)
    (work / 'node_modules').symlink_to(HERE / 'node_modules')
    docs = work / 'docs'
    docs.mkdir()
    instruction, url, package = PRODUCTS[product]
    if product == 'flamme':
        for name in ('cache', 'clients', 'fragments', 'getting-started'):
            shutil.copy(ROOT / f'apps/docs/content/{name}.md', docs)
    else:
        readmes = sorted((HERE / 'node_modules' / package).glob('[Rr][Ee][Aa][Dd][Mm][Ee]*'))
        for file in readmes:
            shutil.copy(file, docs)
    prompt = (HERE / 'task.md').read_text() + f'\n{instruction} Public documentation: {url}\n'
    prompt += ('Work only inside the current card app. Local docs are in docs/ and package sources '
               'in node_modules/. Use npm run generate, node_modules/.bin/tsc -p tsconfig.json, '
               f'and node --import tsx {HERE}/smoke.mjs . for verification. '
               'Do not edit the runner or dependencies. Do not commit or push.')
    command = ['codex', 'exec', '--ephemeral', '--json', '--model', MODEL,
               '-c', 'model_reasoning_effort="medium"', '-c', 'project_doc_max_bytes=0',
               '--sandbox', 'workspace-write', '--', prompt]
    start = time.monotonic()
    try:
        result = subprocess.run(command, cwd=work, capture_output=True, text=True, timeout=LIMIT_SECONDS)
        events = [json.loads(line) for line in result.stdout.splitlines() if line.startswith('{')]
        turns = [e for e in events if e.get('type') == 'turn.completed']
        errors = [e.get('message') or e.get('error') for e in events if e.get('type') in ('error','turn.failed')]
        outcome = {'subtype': 'completed' if turns and result.returncode == 0 else 'runner_error',
                   'turns': len(turns), 'usage': [e.get('usage') for e in turns],
                   'errors': errors, 'exitCode': result.returncode}
    except subprocess.TimeoutExpired:
        outcome = {'subtype': 'wall_time_limit', 'usage': None}
    except (ValueError, TypeError):
        outcome = {'subtype': 'invalid_agent_output', 'exitCode': result.returncode, 'usage': None}
    outcome.update(product=product, elapsedSeconds=round(time.monotonic()-start,3), model=MODEL)
    (output / f'{product}.json').write_text(json.dumps(outcome, indent=2) + '\n')
    print(product, outcome['subtype'], outcome['elapsedSeconds'], flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('output', type=Path)
    parser.add_argument('products', nargs='*')
    args = parser.parse_args()
    names = args.products or list(PRODUCTS)
    if not set(names) <= PRODUCTS.keys() or len(set(names)) != len(names):
        parser.error('Choose distinct products from ' + ', '.join(PRODUCTS))
    output = args.output.resolve()
    output.mkdir(parents=True)
    prepare_dependencies()
    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
        list(pool.map(lambda product: run(product, output), names))
