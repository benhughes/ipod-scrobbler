import prompts from 'prompts';
import type { ScrobbleTrack } from './types.js';

const HFS_UNIX_OFFSET = 2082844800;

function formatTrack(track: ScrobbleTrack): string {
  const unixTimestamp = track.timestamp - HFS_UNIX_OFFSET;
  const date = new Date(unixTimestamp * 1000);
  const formatted = new Intl.DateTimeFormat('en-GB', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);

  const playInfo = track.playCount > 1 ? ` (${track.playCount}x)` : '';
  return `${formatted} | ${track.artist} - ${track.title}${playInfo}`;
}

export async function selectTracks(tracks: ScrobbleTrack[]): Promise<ScrobbleTrack[]> {
  if (tracks.length === 0) {
    return [];
  }

  const sorted = [...tracks].sort((a, b) => a.timestamp - b.timestamp);

  const choices = sorted.map((track, index) => ({
    title: formatTrack(track),
    value: index,
    selected: true,
  }));

  const response = await prompts({
    type: 'multiselect',
    name: 'selected',
    message: 'Select tracks to process (space to toggle, enter to confirm):',
    choices,
    instructions: false,
    optionsPerPage: 20,
  });

  if (!response.selected) {
    return [];
  }

  return response.selected.map((index: number) => sorted[index]);
}

export type Action = 'scrobble' | 'csv' | 'both' | 'cancel';

export async function chooseAction(): Promise<Action> {
  const response = await prompts({
    type: 'select',
    name: 'action',
    message: 'What would you like to do?',
    choices: [
      { title: 'Scrobble to Last.fm', value: 'scrobble' },
      { title: 'Export to CSV', value: 'csv' },
      { title: 'Both (scrobble and export)', value: 'both' },
      { title: 'Cancel', value: 'cancel' },
    ],
  });

  return response.action || 'cancel';
}
