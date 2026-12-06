"""Remove the selected title in disposable copies to check the fragment dependency."""

import argparse
from pathlib import Path
import re
import shutil
import subprocess

from agents import HERE, PRODUCTS, prepare_dependencies
from replay import save


def main(output):
    output.mkdir(parents=True)
    prepare_dependencies()
    results = {}
    for name in PRODUCTS:
        app = output / name
        shutil.copytree(HERE / 'solutions' / name, app)
        (app / 'node_modules').symlink_to(HERE / 'node_modules')
        for common in ('contract.ts', 'schema.graphql'):
            shutil.copy(HERE / 'starter' / common, app)
        document = {'relay': 'Card.ts', 'tada': 'documents.ts'}.get(name, 'Card_summary.graphql')
        path = app / document
        changed, count = re.subn(r'(fragment Card_summary on Card\s*\{\s*id)\s+title\b', r'\1', path.read_text())
        if count != 1:
            raise ValueError(f'Expected one title selection in {document}, got {count}')
        path.write_text(changed)
        subprocess.run(['npm', 'run', 'generate'], cwd=app, check=True, timeout=120, stdout=subprocess.DEVNULL)
        proc = subprocess.run(['node_modules/.bin/tsc', '--strict', '--noEmit', '-p', 'tsconfig.json'],
                              cwd=app, text=True, capture_output=True, timeout=120)
        errors = proc.stdout.splitlines()
        if proc.returncode == 0 or not any("Property 'title' does not exist" in line for line in errors):
            raise RuntimeError(f'{name}: expected a missing title diagnostic, got {errors}')
        results[name] = {'document': document, 'exitCode': proc.returncode, 'diagnostics': errors}
    save(output / 'fragment-control.json', results)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('output', type=Path)
    main(parser.parse_args().output.resolve())
