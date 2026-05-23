const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { parse } = require('csv-parse/sync');

const OUTPUT_DIR = path.join(__dirname, 'test-output');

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

function runTestCase(testCase) {
    console.log(`\n${'='.repeat(50)}`);
    console.log(`Testing: ${testCase.name}`);
    console.log('='.repeat(50));

    const dataDir = path.join(__dirname, testCase.dataDir);

    // Clean up and create output directory
    if (fs.existsSync(OUTPUT_DIR)) {
        fs.rmSync(OUTPUT_DIR, { recursive: true });
    }
    fs.mkdirSync(OUTPUT_DIR);

    // Run the parser and capture output
    console.log(`\n  Running parser...`);
    const output = execSync(`node final_unified_parser.js -i "${dataDir}" -o "${OUTPUT_DIR}"`, {
        encoding: 'utf-8'
    });

    // Check entry length from parser output
    const entryLengthMatch = output.match(/entryLength=(\d+)/);
    const actualEntryLength = entryLengthMatch ? parseInt(entryLengthMatch[1]) : 0;

    console.log(`  Entry length: ${actualEntryLength} bytes\n`);
    console.log('  Tests:');

    test(`Entry length is ${testCase.expectedEntryLength} bytes`, actualEntryLength === testCase.expectedEntryLength);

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

    // Test required columns
    const expectedColumns = ['date_played', 'pid', 'artist', 'album', 'title', 'play_count_user'];
    const actualColumns = Object.keys(records[0] || {});
    test('Has required columns', expectedColumns.every(col => actualColumns.includes(col)));

    // Test all play counts are positive
    const allPlayCountsPositive = records.every(r => parseInt(r.play_count_user) > 0);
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

    // Test timestamps are valid Mac epoch (should be > 3800000000 for 2024+)
    const validTimestamps = records.every(r => {
        const ts = parseInt(r.date_played);
        return ts > 3800000000 && ts < 4000000000;
    });
    test('Timestamps are in valid Mac epoch range', validTimestamps);

    // Test ratings are in valid range (0-100)
    const validRatings = records.every(r => {
        const rating = parseInt(r.user_rating);
        return rating >= 0 && rating <= 100;
    });
    test('Ratings are in valid range (0-100)', validRatings);
}

// Run all test cases
console.log('iPod Database Parser Tests');
console.log('==========================');

for (const testCase of testCases) {
    runTestCase(testCase);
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
