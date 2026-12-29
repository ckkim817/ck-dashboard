// Holds the packages that only the browser tests will use, until those tests are here. Without a file that imports them knip calls them unused.
import { select } from 'd3-selection';
import { zoom } from 'd3-zoom';
import { assert } from 'fast-check';

console.log(typeof select, typeof zoom, typeof assert);
