import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { exercise } from './scenario.mjs';

const { createApp } = await import(pathToFileURL(resolve(process.argv[2], 'app.ts')));
console.log(JSON.stringify(await exercise(createApp, 37)));
