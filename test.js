/**
 * Tests for the iPod Play Counts parser.
 * Runs the parser against test fixtures and validates the CSV output.
 */

const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { parse } = require('csv-parse/sync');

const PARSER_SCRIPT = 'final_unified_parser.js';
const OUTPUT_DIR = path.join(__dirname, 'test-output');

// Mac epoch starts Jan 1, 1904 (not Unix 1970)
// These bounds represent approximately 2024-2030
const MAC_EPOCH_2024 = 3786825600;
const MAC_EPOCH_2031 = 4007980800;

// Test configurations for different iPod types
const testCases = [
    {
        name: 'iPod Classic',
        dataDir: 'test-data/ipod-classic',
        expectedEntryLength: 28,
        expectedRecordCount: 1,
        expectedTracks: [
            { artist: 'Anna von Hausswolff', album: 'ICONOCLASTS' }
        ]
    },
    {
        name: 'iPod Mini 2',
        dataDir: 'test-data/ipod-mini-2',
        expectedEntryLength: 20,
        expectedRecordCount: 73,
        expectedTracks: [
            { artist: 'Geese', album: '3D Country' },
            { artist: 'Nick Drake', album: 'Bryter Layter' },
            { artist: 'Fontaines D.C.' }
        ]
    }
];

// Error test cases
const errorTestCases = [
    {
        name: 'Missing Play Counts file',
        setup: (dir) => {
            fs.cpSync(path.join(__dirname, 'test-data/ipod-classic/iTunesDB'), path.join(dir, 'iTunesDB'));
            // Don't copy Play Counts
        },
        expectedError: /Play Counts file not found/
    },
    {
        name: 'Missing iTunesDB file',
        setup: (dir) => {
            fs.cpSync(path.join(__dirname, 'test-data/ipod-classic/Play Counts'), path.join(dir, 'Play Counts'));
            // Don't copy iTunesDB
        },
        expectedError: /iTunesDB file not found/
    },
    {
        name: 'Invalid Play Counts file (no mhdp header)',
        setup: (dir) => {
            fs.writeFileSync(path.join(dir, 'Play Counts'), 'invalid data');
            fs.cpSync(path.join(__dirname, 'test-data/ipod-classic/iTunesDB'), path.join(dir, 'iTunesDB'));
        },
        expectedError: /missing mhdp header/
    }
];

let totalPassed = 0;
let totalFailed = 0;

function test(name, condition) {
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

function setupOutputDir() {
    if (fs.existsSync(OUTPUT_DIR)) {
        fs.rmSync(OUTPUT_DIR, { recursive: true });
    }
    fs.mkdirSync(OUTPUT_DIR);
}

function runTestCase(testCase) {
    console.log(`\n${'='.repeat(50)}`);
    console.log(`Testing: ${testCase.name}`);
    console.log('='.repeat(50));

    const dataDir = path.join(__dirname, testCase.dataDir);
    setupOutputDir();

    // Run the parser and capture output
    console.log(`\n  Running parser...`);
    let output;
    try {
        output = execSync(`node ${PARSER_SCRIPT} -i "${dataDir}" -o "${OUTPUT_DIR}"`, {
            encoding: 'utf-8',
            timeout: 30000
        });
    } catch (err) {
        console.log(`    FAIL: Parser threw an error`);
        console.log(`    ${err.message}`);
        totalFailed++;
        return;
    }

    // Check entry length from parser output (informational, not critical)
    const entryLengthMatch = output.match(/entryLength=(\d+)/);
    const actualEntryLength = entryLengthMatch ? parseInt(entryLengthMatch[1]) : null;
    if (actualEntryLength !== null) {
        console.log(`  Entry length: ${actualEntryLength} bytes\n`);
    }
    console.log('  Tests:');

    if (actualEntryLength !== null) {
        test(`Entry length is ${testCase.expectedEntryLength} bytes`, actualEntryLength === testCase.expectedEntryLength);
    }

    // Find the generated CSV file
    const csvFiles = fs.readdirSync(OUTPUT_DIR).filter(f => f.endsWith('.csv'));
    if (!test('CSV file generated', csvFiles.length > 0)) {
        return;
    }

    const csvPath = path.join(OUTPUT_DIR, csvFiles[0]);
    const csvContent = fs.readFileSync(csvPath, 'utf-8');
    const records = parse(csvContent, { columns: true });

    // Test record count
    test(`Has expected record count (${testCase.expectedRecordCount})`, records.length === testCase.expectedRecordCount);

    // Test required columns (only if we have records)
    if (records.length > 0) {
        const expectedColumns = ['date_played', 'pid', 'artist', 'album', 'title', 'play_count_user'];
        const actualColumns = Object.keys(records[0]);
        test('Has required columns', expectedColumns.every(col => actualColumns.includes(col)));
    } else if (testCase.expectedRecordCount > 0) {
        test('Has required columns', false);
    }

    // Test all play counts are positive
    const allPlayCountsPositive = records.length === 0 || records.every(r => parseInt(r.play_count_user) > 0);
    test('All play counts are positive', allPlayCountsPositive);

    // Test expected tracks exist
    for (const track of testCase.expectedTracks) {
        const found = records.some(r => {
            const artistMatch = r.artist === track.artist;
            const albumMatch = !track.album || r.album === track.album;
            return artistMatch && albumMatch;
        });
        const trackDesc = track.album ? `${track.artist} - ${track.album}` : track.artist;
        test(`Contains track: ${trackDesc}`, found);
    }

    // Test timestamps are valid Mac epoch
    const validTimestamps = records.length === 0 || records.every(r => {
        const ts = parseInt(r.date_played);
        return ts > MAC_EPOCH_2024 && ts < MAC_EPOCH_2031;
    });
    test('Timestamps are in valid Mac epoch range', validTimestamps);

    // Test ratings are in valid range (0-100)
    const validRatings = records.length === 0 || records.every(r => {
        const rating = parseInt(r.user_rating);
        return rating >= 0 && rating <= 100;
    });
    test('Ratings are in valid range (0-100)', validRatings);
}

function runErrorTestCase(testCase) {
    console.log(`\n${'='.repeat(50)}`);
    console.log(`Testing: ${testCase.name}`);
    console.log('='.repeat(50));

    // Create a temporary directory with the test setup
    const tempDir = path.join(OUTPUT_DIR, 'error-test-input');
    setupOutputDir();
    fs.mkdirSync(tempDir);
    testCase.setup(tempDir);

    console.log('\n  Tests:');

    // Run the parser and expect it to fail
    try {
        execSync(`node ${PARSER_SCRIPT} -i "${tempDir}" -o "${OUTPUT_DIR}"`, {
            encoding: 'utf-8',
            timeout: 30000,
            stdio: ['pipe', 'pipe', 'pipe']
        });
        // If we get here, the parser didn't fail
        test('Parser reports error', false);
    } catch (err) {
        const output = err.stdout + err.stderr;
        const matched = testCase.expectedError.test(output);
        test(`Error message matches: ${testCase.expectedError}`, matched);
    }
}

// Run all test cases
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

// Clean up
if (fs.existsSync(OUTPUT_DIR)) {
    fs.rmSync(OUTPUT_DIR, { recursive: true });
}

// Summary
console.log(`\n${'='.repeat(50)}`);
console.log('SUMMARY');
console.log('='.repeat(50));
console.log(`Total: ${totalPassed} passed, ${totalFailed} failed`);
console.log('='.repeat(50));

process.exit(totalFailed > 0 ? 1 : 0);
