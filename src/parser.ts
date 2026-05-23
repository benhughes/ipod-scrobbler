import * as fs from 'fs';
import type { PlayCountEntry, Track } from './types.js';

/**
 * Parses 'Play Counts' and 'iTunesDB' files from click-wheel iPods (Classic, Mini, Nano).
 *
 * Supports variable entry sizes across iPod generations:
 * - 12 bytes: firmware 1.3
 * - 16 bytes: firmware 2.0 (Mini)
 * - 20 bytes: iTunesDB v0x0d
 * - 28 bytes: iTunesDB v0x13+ (Classic)
 *
 * Based on iPodLinux.org documentation.
 */

export function parsePlaycountsFile(filePath: string): PlayCountEntry[] {
  if (!fs.existsSync(filePath)) {
    throw new Error(`Play Counts file not found: ${filePath}`);
  }
  const playcountsBuffer = fs.readFileSync(filePath);
  if (playcountsBuffer.toString('ascii', 0, 4) !== 'mhdp') {
    throw new Error('Invalid Play Counts file: missing mhdp header');
  }
  const headerOffset = 0;
  const headerLength = playcountsBuffer.readUInt32LE(headerOffset + 4);
  const entryLength = playcountsBuffer.readUInt32LE(headerOffset + 8);
  const numEntries = playcountsBuffer.readUInt32LE(headerOffset + 12);

  console.log(`Play Counts: headerLength=${headerLength}, entryLength=${entryLength}, numEntries=${numEntries}`);

  const records: PlayCountEntry[] = [];
  let entryOffset = headerOffset + headerLength;

  for (let i = 0; i < numEntries; i++) {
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
}

export function parseITunesDB(filePath: string): Track[] {
  if (!fs.existsSync(filePath)) {
    throw new Error(`iTunesDB file not found: ${filePath}`);
  }
  const itunesdbBuffer = fs.readFileSync(filePath);
  const tracks: Track[] = [];

  function parseChunk(offset: number): number {
    if (offset >= itunesdbBuffer.length - 8) {
      return 0;
    }

    const header = itunesdbBuffer.toString('ascii', offset, offset + 4);
    const headerLength = itunesdbBuffer.readUInt32LE(offset + 4);
    const totalLengthOrNumChildren = itunesdbBuffer.readUInt32LE(offset + 8);

    let chunkReturnLength = 0;

    if (header === 'mhbd') {
      const numChildren = itunesdbBuffer.readUInt32LE(offset + 20);
      let currentChildOffset = offset + headerLength;
      for (let i = 0; i < numChildren; i++) {
        const childLen = parseChunk(currentChildOffset);
        if (childLen === 0) break;
        currentChildOffset += childLen;
      }
      chunkReturnLength = totalLengthOrNumChildren;
    } else if (header === 'mhsd') {
      parseChunk(offset + headerLength);
      chunkReturnLength = totalLengthOrNumChildren;
    } else if (header === 'mhlt') {
      const numSongs = totalLengthOrNumChildren;
      let currentTrackOffset = offset + headerLength;
      for (let i = 0; i < numSongs; i++) {
        const trackLen = parseChunk(currentTrackOffset);
        if (trackLen === 0) break;
        currentTrackOffset += trackLen;
      }
      chunkReturnLength = totalLengthOrNumChildren;
    } else if (header === 'mhit') {
      const trackData: Track = {
        uniqueId: itunesdbBuffer.readUInt32LE(offset + 16),
        title: '',
        artist: '',
        album: '',
      };
      const numStrings = itunesdbBuffer.readUInt32LE(offset + 12);

      let currentMhodOffset = offset + headerLength;
      for (let i = 0; i < numStrings; i++) {
        if (itunesdbBuffer.toString('ascii', currentMhodOffset, currentMhodOffset + 4) === 'mhod') {
          const mhodTotalLength = itunesdbBuffer.readUInt32LE(currentMhodOffset + 8);
          const mhodType = itunesdbBuffer.readUInt32LE(currentMhodOffset + 12);

          const stringLength = itunesdbBuffer.readUInt32LE(currentMhodOffset + 28);
          const stringDataOffset = currentMhodOffset + 40;

          const data = itunesdbBuffer
            .toString('utf16le', stringDataOffset, stringDataOffset + stringLength)
            .replace(/\0/g, '');

          if (mhodType === 1) trackData.title = data;
          if (mhodType === 3) trackData.album = data;
          if (mhodType === 4) trackData.artist = data;

          currentMhodOffset += mhodTotalLength;
        } else {
          break;
        }
      }
      tracks.push(trackData);
      chunkReturnLength = totalLengthOrNumChildren;
    } else {
      chunkReturnLength = totalLengthOrNumChildren;
    }
    return chunkReturnLength;
  }

  parseChunk(0);
  return tracks;
}
