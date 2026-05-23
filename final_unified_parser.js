
const fs = require('fs');
const path = require('path');
const { stringify } = require('csv-stringify/sync');
const yargs = require('yargs/yargs');
const { hideBin } = require('yargs/helpers');

/**
 * This script parses both the 'Play Counts' file and the 'iTunesDB' file 
 * from an iPod Classic 7th generation. It then combines the data based on the Track ID.
 * This parser is built based on the detailed documentation provided by the user from ipodlinux.org.
 */

// --- Play Counts Parser ---
function parsePlaycountsFile(filePath) {
    try {
        const playcountsBuffer = fs.readFileSync(filePath);
        let offset = 0;
        while(offset < playcountsBuffer.length - 4) {
            if (playcountsBuffer.toString('ascii', offset, offset + 4) === 'mhdp') {
                break;
            }
            offset++;
        }
        if (offset >= playcountsBuffer.length - 4) throw new Error("Could not find 'mhdp' header in Play Counts file.");
        const headerOffset = offset;
        const headerLength = playcountsBuffer.readUInt32LE(headerOffset + 4);
        const entryLength = playcountsBuffer.readUInt32LE(headerOffset + 8);
        const numEntries = playcountsBuffer.readUInt32LE(headerOffset + 12);

        console.log(`Play Counts: headerLength=${headerLength}, entryLength=${entryLength}, numEntries=${numEntries}`);

        const records = []; // Will store data in an array, indexed by order
        let entryOffset = headerOffset + headerLength; // Use header length from file

        for (let i = 0; i < numEntries; i++) {
            // Parse fields based on entry length (varies by iPod generation):
            // 12 bytes (0x0c): firmware 1.3 - playcount, time_played, bookmark_time
            // 16 bytes (0x10): firmware 2.0 (iPod Mini) - + rating
            // 20 bytes (0x14): iTunesDB v0x0d - + unknown
            // 28 bytes (0x1c): iTunesDB v0x13+ (iPod Classic) - + skipCount, lastSkipped
            const playCount = playcountsBuffer.readUInt32LE(entryOffset + 0);
            const lastPlayedTimestamp = playcountsBuffer.readUInt32LE(entryOffset + 4);
            const audioBookmark = playcountsBuffer.readUInt32LE(entryOffset + 8);
            const rating = entryLength >= 16 ? playcountsBuffer.readUInt32LE(entryOffset + 12) : 0;
            const unknown = entryLength >= 20 ? playcountsBuffer.readUInt32LE(entryOffset + 16) : 0;
            const skipCount = entryLength >= 28 ? playcountsBuffer.readUInt32LE(entryOffset + 20) : 0;
            const lastSkippedTimestamp = entryLength >= 28 ? playcountsBuffer.readUInt32LE(entryOffset + 24) : 0;

            records.push({ playCount, lastPlayedTimestamp, audioBookmark, rating, unknown, skipCount, lastSkippedTimestamp });
            entryOffset += entryLength;
        }
        return records;
    } catch (error) {
        console.error("An error occurred while parsing Play Counts:", error);
        return null;
    }
}

// --- iTunesDB Parser ---
/**
 * Parses the iTunesDB file to extract track metadata.
 * The iTunesDB file is a tree-like structure of "chunks". This function uses a recursive
 * approach to traverse the tree and extract the track information.
 * @param {string} filePath - The path to the iTunesDB file.
 * @returns {Array} An array of track objects, each containing the uniqueId, title, artist, and album.
 */
function parseITunesDB(filePath) {
    try {
        const itunesdbBuffer = fs.readFileSync(filePath);
        const tracks = []; // Will store data in an array, indexed by order

        /**
         * Recursively parses a chunk of the iTunesDB file.
         * @param {number} offset - The offset in the buffer where the chunk starts.
         * @returns {number} The length of the parsed chunk, or 0 if an error occurs.
         */
        function parseChunk(offset) {
            if (offset >= itunesdbBuffer.length - 8) {
                return 0; // Reached end or invalid offset
            }

            // Each chunk has a 4-byte header identifier and a 4-byte length.
            const header = itunesdbBuffer.toString('ascii', offset, offset + 4);
            const headerLength = itunesdbBuffer.readUInt32LE(offset + 4); 
            const totalLengthOrNumChildren = itunesdbBuffer.readUInt32LE(offset + 8);

            let chunkReturnLength = 0;

            // The 'mhbd' chunk is the root of the database. It contains 'mhsd' children.
            if (header === 'mhbd') {
                const numChildren = itunesdbBuffer.readUInt32LE(offset + 20);
                let currentChildOffset = offset + headerLength;
                for (let i = 0; i < numChildren; i++) {
                    const childLen = parseChunk(currentChildOffset);
                    if (childLen === 0) break;
                    currentChildOffset += childLen;
                }
                chunkReturnLength = totalLengthOrNumChildren;
            
            // The 'mhsd' chunk is a data set, which can contain a track list ('mhlt') or a playlist list ('mhlp').
            } else if (header === 'mhsd') {
                let currentChildOffset = offset + headerLength;
                const childLen = parseChunk(currentChildOffset); 
                chunkReturnLength = totalLengthOrNumChildren;
            
            // The 'mhlt' chunk contains the list of all songs. Its children are 'mhit' chunks.
            } else if (header === 'mhlt') {
                const numSongs = totalLengthOrNumChildren; 
                let currentTrackOffset = offset + headerLength;
                for (let i = 0; i < numSongs; i++) {
                    const trackLen = parseChunk(currentTrackOffset);
                    if (trackLen === 0) break;
                    currentTrackOffset += trackLen;
                }
                chunkReturnLength = itunesdbBuffer.readUInt32LE(offset + 8);
            
            // The 'mhit' chunk represents a single track. It contains the track's metadata.
            } else if (header === 'mhit') {
                let trackData = {
                    uniqueId: 0,
                    title: '',
                    artist: '',
                    album: ''
                };
                // The unique ID of the track is at offset 16 of the 'mhit' chunk.
                trackData.uniqueId = itunesdbBuffer.readUInt32LE(offset + 16);
                const numStrings = itunesdbBuffer.readUInt32LE(offset + 12);

                // The track's metadata (title, artist, album) is stored in 'mhod' children.
                let currentMhodOffset = offset + headerLength;
                for (let i = 0; i < numStrings; i++) {
                    if (itunesdbBuffer.toString('ascii', currentMhodOffset, currentMhodOffset + 4) === 'mhod') {
                        const mhodTotalLength = itunesdbBuffer.readUInt32LE(currentMhodOffset + 8);
                        const mhodType = itunesdbBuffer.readUInt32LE(currentMhodOffset + 12);
                        
                        const stringLength = itunesdbBuffer.readUInt32LE(currentMhodOffset + 28);
                        const stringDataOffset = currentMhodOffset + 40;
                        
                        const data = itunesdbBuffer.toString('utf16le', stringDataOffset, stringDataOffset + stringLength).replace(/\0/g, '');

                        if(mhodType === 1) trackData.title = data;
                        if(mhodType === 3) trackData.album = data;
                        if(mhodType === 4) trackData.artist = data;
                        
                        currentMhodOffset += mhodTotalLength;
                    } else {
                        break;
                    }
                }
                tracks.push(trackData);
                chunkReturnLength = totalLengthOrNumChildren;

            // We are not interested in playlist data for now, so we just skip these chunks.
            } else if (header === 'mhlp' || header === 'mhyp' || header === 'mhod') {
                chunkReturnLength = totalLengthOrNumChildren;
            } else {
                chunkReturnLength = totalLengthOrNumChildren;
            }
            return chunkReturnLength;
        }

        parseChunk(0);
        return tracks;

    } catch (error) {
        console.error("An error occurred while parsing iTunesDB:", error);
        return null;
    }
}


// --- Main ---
function main() {
    const argv = yargs(hideBin(process.argv))
        .option('input-dir', {
            alias: 'i',
            type: 'string',
            description: 'Directory containing the iPod DB files',
            default: '.'
        })
        .option('output-dir', {
            alias: 'o',
            type: 'string',
            description: 'Directory to save the output CSV file',
            default: '.'
        })
        .argv;

    const playCountsPath = path.join(argv.inputDir, 'Play Counts');
    const itunesDbPath = path.join(argv.inputDir, 'iTunesDB');
    
    // Generate timestamp for the filename
    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    const hours = String(now.getHours()).padStart(2, '0');
    const minutes = String(now.getMinutes()).padStart(2, '0');
    const timestamp = `${year}-${month}-${day}-${hours}:${minutes}`;
    const outputFilename = `ipod-class-pc-${timestamp}.csv`;

    const outputPath = path.join(argv.outputDir, outputFilename);

    console.log(`Parsing Play Counts file from: ${playCountsPath}`);
    const playcountsData = parsePlaycountsFile(playCountsPath);
    
    console.log(`Parsing iTunesDB file from: ${itunesDbPath}`);
    const tracksData = parseITunesDB(itunesDbPath);

    if (playcountsData && tracksData) {
        console.log("Combining data...");
        const combinedRecords = [];
        const newHeader = ['date_played','pid','artist','album','title','play_count_user_original','play_count_user','user_rating','user_rating_common'];
        combinedRecords.push(newHeader);

        let validCombinations = 0;
        const minLength = Math.min(playcountsData.length, tracksData.length);
        for (let i = 0; i < minLength; i++) {
            const track = tracksData[i];
            const playcount = playcountsData[i];
            
            if (playcount.playCount > 0) {
                combinedRecords.push([
                    playcount.lastPlayedTimestamp,
                    track.uniqueId,
                    track.artist,
                    track.album,
                    track.title,
                    0,
                    playcount.playCount,
                    playcount.rating,
                    playcount.rating
                ]);
                validCombinations++;
            }
        }
        
        const output = stringify(combinedRecords);
        fs.writeFileSync(outputPath, output);
        console.log(`Successfully created '${outputPath}' with ${validCombinations} combined records.`);
    }
}

main();
