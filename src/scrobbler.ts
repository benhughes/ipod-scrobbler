import * as crypto from 'crypto';
import * as dotenv from 'dotenv';
import type { ScrobbleTrack } from './types.js';

dotenv.config();

const LASTFM_API_URL = 'https://ws.audioscrobbler.com/2.0/';
const HFS_UNIX_OFFSET = 2082844800;

function getEnvVar(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

function md5(message: string): string {
  return crypto.createHash('md5').update(message).digest('hex');
}

function convertMacTimestampToUnix(macTimestamp: number): number {
  return macTimestamp - HFS_UNIX_OFFSET;
}

function generateSignature(params: Record<string, string>, apiSecret: string): string {
  const paramsForSignature = { ...params };
  delete paramsForSignature.format;

  const sortedParams = Object.keys(paramsForSignature)
    .sort()
    .map((key) => `${key}${paramsForSignature[key]}`);

  return md5(sortedParams.join('') + apiSecret);
}

export async function getSessionKey(): Promise<string> {
  const apiKey = getEnvVar('LASTFM_API_KEY');
  const apiSecret = getEnvVar('LASTFM_API_SECRET');
  const username = getEnvVar('LASTFM_USERNAME');
  const password = getEnvVar('LASTFM_PASSWORD');

  const authParams: Record<string, string> = {
    api_key: apiKey,
    method: 'auth.getMobileSession',
    password: password,
    username: username,
    format: 'json',
  };

  const signature = generateSignature(authParams, apiSecret);
  const requestParams = { ...authParams, api_sig: signature };
  const queryString = new URLSearchParams(requestParams).toString();
  const url = `${LASTFM_API_URL}?${queryString}`;

  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Auth HTTP error ${response.status}: ${text.substring(0, 200)}`);
  }

  const data = await response.json();
  if (data.error) {
    throw new Error(`Auth error: ${data.message}`);
  }

  return data.session.key;
}

export async function scrobbleTrack(sessionKey: string, track: ScrobbleTrack): Promise<boolean> {
  const apiKey = getEnvVar('LASTFM_API_KEY');
  const apiSecret = getEnvVar('LASTFM_API_SECRET');

  const unixTimestamp = convertMacTimestampToUnix(track.timestamp);

  const scrobbleParams: Record<string, string> = {
    api_key: apiKey,
    sk: sessionKey,
    method: 'track.scrobble',
    artist: track.artist,
    track: track.title,
    timestamp: unixTimestamp.toString(),
    format: 'json',
  };

  if (track.album) {
    scrobbleParams.album = track.album;
  }

  const signature = generateSignature(scrobbleParams, apiSecret);
  const requestParams = { ...scrobbleParams, api_sig: signature };
  const queryString = new URLSearchParams(requestParams).toString();

  const response = await fetch(LASTFM_API_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: queryString,
  });

  if (!response.ok) {
    console.error(`Error scrobbling "${track.title}": HTTP ${response.status}`);
    return false;
  }

  const data = await response.json();
  if (data.error) {
    console.error(`Error scrobbling "${track.title}": ${data.message}`);
    return false;
  }

  if (data.scrobbles?.['@attr']?.accepted) {
    const scrobbleDate = new Date(data.scrobbles.scrobble.timestamp * 1000);
    const formatted = new Intl.DateTimeFormat('en-GB', {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(scrobbleDate);
    console.log(`  ✓ ${formatted}: ${track.artist} - ${track.title}`);
    return true;
  }

  console.error(`  ✗ Rejected: ${track.artist} - ${track.title}`);
  return false;
}

export async function scrobbleTracks(
  sessionKey: string,
  tracks: ScrobbleTrack[],
  onProgress?: (completed: number, total: number) => void
): Promise<{ successful: number; failed: number }> {
  let successful = 0;
  let failed = 0;

  for (let i = 0; i < tracks.length; i++) {
    const track = tracks[i];
    const success = await scrobbleTrack(sessionKey, track);
    if (success) {
      successful++;
    } else {
      failed++;
    }
    onProgress?.(i + 1, tracks.length);

    if (i < tracks.length - 1) {
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }

  return { successful, failed };
}
