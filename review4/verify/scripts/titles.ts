import { recommend } from '../src/engine/recommend.js';
import { optionTitles, withOptionTitles } from '../src/engine/verdict.js';
import { EXAMPLE_HANBIT } from '../src/data/examples.js';
import { SAMPLE_DATASET as ds } from '../src/data/sample.js';
const r = withOptionTitles(recommend(EXAMPLE_HANBIT), ds);
for (const o of r.options) console.log(o.title, '|', o.stops.map((s) => s.activityId).join(','), '| moves', o.moves, '| missed', o.mustMissed.length, '|', o.pass.options.map((p) => p.spend.known).join(','));
