import * as fs from 'fs';
import * as path from 'path';
import { stringify } from 'csv-stringify/sync';
import yargs from 'yargs';
import { hideBin } from 'yargs/helpers';
import { parsePlaycountsFile, parseITunesDB } from './parser.js';
import { selectTracks, chooseAction } from './ui.js';
import { getSessionKey, scrobbleTracks } from './scrobbler.js';
import type { ScrobbleTrack } from './types.js';

function exportToCsv(tracks: ScrobbleTrack[], outputDir: string): string {
  const now = new Date();
  const timestamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}-${String(now.getHours()).padStart(2, '0')}-${String(now.getMinutes()).padStart(2, '0')}`;
  const outputFilename = `ipod-scrobbles-${timestamp}.csv`;
  const outputPath = path.join(outputDir, outputFilename);

  const header = [
    'date_played',
    'pid',
    'artist',
    'album',
    'title',
    'play_count_user_original',
    'play_count_user',
    'user_rating',
    'user_rating_common',
  ];

  const rows = tracks.map((t) => [
    t.timestamp,
    t.uniqueId,
    t.artist,
    t.album,
    t.title,
    0,
    t.playCount,
    t.rating,
    t.rating,
  ]);

  const output = stringify([header, ...rows]);
  fs.writeFileSync(outputPath, output);
  return outputPath;
}

async function main() {
  const argv = await yargs(hideBin(process.argv))
    .option('input-dir', {
      alias: 'i',
      type: 'string',
      description: 'Directory containing the iPod DB files',
      default: '.',
    })
    .option('output-dir', {
      alias: 'o',
      type: 'string',
      description: 'Directory to save the output CSV file',
      default: '.',
    })
    .option('non-interactive', {
      type: 'boolean',
      description: 'Skip TUI and export CSV directly',
      default: false,
    })
    .parse();

  const playCountsPath = path.join(argv.inputDir, 'Play Counts');
  const itunesDbPath = path.join(argv.inputDir, 'iTunesDB');

  console.log(`Parsing Play Counts file from: ${playCountsPath}`);
  let playcountsData;
  try {
    playcountsData = parsePlaycountsFile(playCountsPath);
  } catch (error) {
    console.error('An error occurred while parsing Play Counts:', error);
    process.exit(1);
  }

  console.log(`Parsing iTunesDB file from: ${itunesDbPath}`);
  let tracksData;
  try {
    tracksData = parseITunesDB(itunesDbPath);
  } catch (error) {
    console.error('An error occurred while parsing iTunesDB:', error);
    process.exit(1);
  }

  const scrobbleTracks_: ScrobbleTrack[] = [];
  const minLength = Math.min(playcountsData.length, tracksData.length);

  for (let i = 0; i < minLength; i++) {
    const track = tracksData[i];
    const playcount = playcountsData[i];

    if (playcount.playCount > 0) {
      scrobbleTracks_.push({
        ...track,
        timestamp: playcount.lastPlayedTimestamp,
        playCount: playcount.playCount,
        rating: playcount.rating,
      });
    }
  }

  console.log(`\nFound ${scrobbleTracks_.length} tracks with plays.\n`);

  if (scrobbleTracks_.length === 0) {
    console.log('No tracks to process.');
    return;
  }

  if (argv.nonInteractive) {
    const csvPath = exportToCsv(scrobbleTracks_, argv.outputDir);
    console.log(`Successfully created '${csvPath}' with ${scrobbleTracks_.length} combined records.`);
    return;
  }

  const selectedTracks = await selectTracks(scrobbleTracks_);
  if (selectedTracks.length === 0) {
    console.log('No tracks selected.');
    return;
  }

  console.log(`\nSelected ${selectedTracks.length} tracks.\n`);

  const action = await chooseAction();

  if (action === 'cancel') {
    console.log('Cancelled.');
    return;
  }

  if (action === 'csv' || action === 'both') {
    const csvPath = exportToCsv(selectedTracks, argv.outputDir);
    console.log(`Exported ${selectedTracks.length} tracks to ${csvPath}`);
  }

  if (action === 'scrobble' || action === 'both') {
    console.log('\nAuthenticating with Last.fm...');
    try {
      const sessionKey = await getSessionKey();
      console.log('Authenticated. Scrobbling tracks...\n');

      const result = await scrobbleTracks(sessionKey, selectedTracks);
      console.log(`\nScrobbling complete: ${result.successful} successful, ${result.failed} failed.`);
    } catch (error) {
      console.error('Scrobbling failed:', error);
      process.exit(1);
    }
  }
}

main();
