export interface PlayCountEntry {
  playCount: number;
  lastPlayedTimestamp: number;
  audioBookmark: number;
  rating: number;
  unknown: number;
  skipCount: number;
  lastSkippedTimestamp: number;
}

export interface Track {
  uniqueId: number;
  title: string;
  artist: string;
  album: string;
}

export interface ScrobbleTrack extends Track {
  timestamp: number;
  playCount: number;
  rating: number;
}
