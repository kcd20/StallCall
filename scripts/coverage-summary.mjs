// Collects each package's coverage/coverage-summary.json (written by
// `npm run test:coverage`) into one Markdown table. In GitHub Actions it is
// added to the run's summary page; locally it is printed.
import { appendFileSync, existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const GROUPS = ['apps', 'services', 'packages'];
const METRICS = ['lines', 'branches', 'functions', 'statements'];

const rows = [];
for (const group of GROUPS) {
  if (!existsSync(group)) continue;
  for (const dir of readdirSync(group)) {
    const summaryFile = join(group, dir, 'coverage', 'coverage-summary.json');
    if (!existsSync(summaryFile)) continue; // no tests in this package
    const { name } = JSON.parse(readFileSync(join(group, dir, 'package.json'), 'utf8'));
    const { total } = JSON.parse(readFileSync(summaryFile, 'utf8'));
    rows.push({ name, total });
  }
}

const cell = ({ pct, covered, total }) => (total === 0 ? '–' : `${pct}% (${covered}/${total})`);

const table = [
  '## Test coverage',
  '',
  `| Package | ${METRICS.map((m) => m[0].toUpperCase() + m.slice(1)).join(' | ')} |`,
  `| --- | ${METRICS.map(() => '---:').join(' | ')} |`,
  ...rows.map(
    ({ name, total }) => `| ${name} | ${METRICS.map((m) => cell(total[m])).join(' | ')} |`,
  ),
  '',
  rows.length === 0
    ? 'No coverage found. Run `npm run test:coverage` first.'
    : 'Full reports: download the **coverage-reports** artifact and open `<package>/coverage/index.html`.',
  '',
].join('\n');

if (process.env.GITHUB_STEP_SUMMARY) {
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, table);
} else {
  console.log(table);
}
