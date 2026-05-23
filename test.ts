import { execSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { parse } from 'csv-parse/sync';

const OUTPUT_DIR = path.join(import.meta.dirname, 'test-output');

const MAC_EPOCH_2024 = 3786825600;
const MAC_EPOCH_2031 = 4007980800;

interface TestCase {
  name: string;
  dataDir: string;
  expectedEntryLength: number;
  expectedRecordCount: number;
  expectedTracks: Array<{ artist: string; album?: string }>;
}

interface ErrorTestCase {
  name: string;
  setup: (dir: string) => void;
  expectedError: RegExp;
}

const testCases: TestCase[] = [
  {
    name: 'iPod Classic',
    dataDir: 'test-data/ipod-classic',
    expectedEntryLength: 28,
    expectedRecordCount: 1,
    expectedTracks: [{ artist: 'Anna von Hausswolff', album: 'ICONOCLASTS' }],
  },
  {
    name: 'iPod Mini 2',
    dataDir: 'test-data/ipod-mini-2',
    expectedEntryLength: 20,
    expectedRecordCount: 73,
    expectedTracks: [
      { artist: 'Geese', album: '3D Country' },
      { artist: 'Nick Drake', album: 'Bryter Layter' },
      { artist: 'Fontaines D.C.' },
    ],
  },
];

const errorTestCases: ErrorTestCase[] = [
  {
    name: 'Missing Play Counts file',
    setup: (dir) => {
      fs.cpSync(path.join(import.meta.dirname, 'test-data/ipod-classic/iTunesDB'), path.join(dir, 'iTunesDB'));
    },
    expectedError: /Play Counts file not found/,
  },
  {
    name: 'Missing iTunesDB file',
    setup: (dir) => {
      fs.cpSync(path.join(import.meta.dirname, 'test-data/ipod-classic/Play Counts'), path.join(dir, 'Play Counts'));
    },
    expectedError: /iTunesDB file not found/,
  },
  {
    name: 'Invalid Play Counts file (no mhdp header)',
    setup: (dir) => {
      fs.writeFileSync(path.join(dir, 'Play Counts'), 'invalid data');
      fs.cpSync(path.join(import.meta.dirname, 'test-data/ipod-classic/iTunesDB'), path.join(dir, 'iTunesDB'));
    },
    expectedError: /missing mhdp header/,
  },
];

let totalPassed = 0;
let totalFailed = 0;

function test(name: string, condition: boolean): boolean {
  if (condition) {
    console.log(`    PASS: ${name}`);
    totalPassed++;
    return true;
  } else {
    console.log(`    FAIL: ${name}`);
    totalFailed++;
    return false;
  }
}

function setupOutputDir(): void {
  if (fs.existsSync(OUTPUT_DIR)) {
    fs.rmSync(OUTPUT_DIR, { recursive: true });
  }
  fs.mkdirSync(OUTPUT_DIR);
}

function runTestCase(testCase: TestCase): void {
  console.log(`\n${'='.repeat(50)}`);
  console.log(`Testing: ${testCase.name}`);
  console.log('='.repeat(50));

  const dataDir = path.join(import.meta.dirname, testCase.dataDir);
  setupOutputDir();

  console.log(`\n  Running parser...`);
  let output: string;
  try {
    output = execSync(`npx tsx src/index.ts -i "${dataDir}" -o "${OUTPUT_DIR}" --non-interactive`, {
      encoding: 'utf-8',
      timeout: 30000,
    });
  } catch (err) {
    console.log(`    FAIL: Parser threw an error`);
    console.log(`    ${(err as Error).message}`);
    totalFailed++;
    return;
  }

  const entryLengthMatch = output.match(/entryLength=(\d+)/);
  const actualEntryLength = entryLengthMatch ? parseInt(entryLengthMatch[1]) : null;
  if (actualEntryLength !== null) {
    console.log(`  Entry length: ${actualEntryLength} bytes\n`);
  }
  console.log('  Tests:');

  if (actualEntryLength !== null) {
    test(`Entry length is ${testCase.expectedEntryLength} bytes`, actualEntryLength === testCase.expectedEntryLength);
  }

  const csvFiles = fs.readdirSync(OUTPUT_DIR).filter((f) => f.endsWith('.csv'));
  if (!test('CSV file generated', csvFiles.length > 0)) {
    return;
  }

  const csvPath = path.join(OUTPUT_DIR, csvFiles[0]);
  const csvContent = fs.readFileSync(csvPath, 'utf-8');
  const records = parse(csvContent, { columns: true }) as Record<string, string>[];

  test(`Has expected record count (${testCase.expectedRecordCount})`, records.length === testCase.expectedRecordCount);

  if (records.length > 0) {
    const expectedColumns = ['date_played', 'pid', 'artist', 'album', 'title', 'play_count_user'];
    const actualColumns = Object.keys(records[0]);
    test(
      'Has required columns',
      expectedColumns.every((col) => actualColumns.includes(col))
    );
  } else if (testCase.expectedRecordCount > 0) {
    test('Has required columns', false);
  }

  const allPlayCountsPositive = records.length === 0 || records.every((r) => parseInt(r.play_count_user) > 0);
  test('All play counts are positive', allPlayCountsPositive);

  for (const track of testCase.expectedTracks) {
    const found = records.some((r) => {
      const artistMatch = r.artist === track.artist;
      const albumMatch = !track.album || r.album === track.album;
      return artistMatch && albumMatch;
    });
    const trackDesc = track.album ? `${track.artist} - ${track.album}` : track.artist;
    test(`Contains track: ${trackDesc}`, found);
  }

  const validTimestamps =
    records.length === 0 ||
    records.every((r) => {
      const ts = parseInt(r.date_played);
      return ts > MAC_EPOCH_2024 && ts < MAC_EPOCH_2031;
    });
  test('Timestamps are in valid Mac epoch range', validTimestamps);

  const validRatings =
    records.length === 0 ||
    records.every((r) => {
      const rating = parseInt(r.user_rating);
      return rating >= 0 && rating <= 100;
    });
  test('Ratings are in valid range (0-100)', validRatings);
}

function runErrorTestCase(testCase: ErrorTestCase): void {
  console.log(`\n${'='.repeat(50)}`);
  console.log(`Testing: ${testCase.name}`);
  console.log('='.repeat(50));

  const tempDir = path.join(OUTPUT_DIR, 'error-test-input');
  setupOutputDir();
  fs.mkdirSync(tempDir);
  testCase.setup(tempDir);

  console.log('\n  Tests:');

  try {
    execSync(`npx tsx src/index.ts -i "${tempDir}" -o "${OUTPUT_DIR}"`, {
      encoding: 'utf-8',
      timeout: 30000,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    test('Parser reports error', false);
  } catch (err) {
    const execErr = err as { stdout?: string; stderr?: string };
    const output = (execErr.stdout || '') + (execErr.stderr || '');
    const matched = testCase.expectedError.test(output);
    test(`Error message matches: ${testCase.expectedError}`, matched);
  }
}

console.log('iPod Database Parser Tests');
console.log('==========================');

console.log('\n--- Valid Input Tests ---');
for (const testCase of testCases) {
  runTestCase(testCase);
}

console.log('\n--- Error Handling Tests ---');
for (const testCase of errorTestCases) {
  runErrorTestCase(testCase);
}

if (fs.existsSync(OUTPUT_DIR)) {
  fs.rmSync(OUTPUT_DIR, { recursive: true });
}

console.log(`\n${'='.repeat(50)}`);
console.log('SUMMARY');
console.log('='.repeat(50));
console.log(`Total: ${totalPassed} passed, ${totalFailed} failed`);
console.log('='.repeat(50));

process.exit(totalFailed > 0 ? 1 : 0);
