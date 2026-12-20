import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';

// Keep the standalone book and catalog separate from the temporary Radar desk.
const radarData = process.env.LCR_DATA_DIR || fileURLToPath(new URL('../../data/', import.meta.url));
export const directory = resolve(radarData, 'pocket-standalone');
