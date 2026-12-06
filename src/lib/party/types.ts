export type PartyTrack = {
  songId: string;
  sourceType?: string;
  videoId?: string | null;
  title: string;
  artist: string;
  genre?: string | null;
  thumbnailUrl?: string | null;
  durationMs?: number | null;
  addedBy?: string | null;
  votes?: number;
  votedBy?: string[];
  fromAutoplay?: boolean;
};

export type PartyChatMessage = {
  id: string;
  memberId: string;
  userId: string;
  displayName: string;
  avatarUrl?: string | null;
  message: string;
  sentAtMs: number;
};

export type PartyMemberView = {
  memberId: string;
  userId: string;
  displayName: string;
  avatarUrl?: string | null;
  isHost: boolean;
  connected: boolean;
  joinedAtMs: number;
};

export type PartyStateWire = {
  track: PartyTrack | null;
  queueIndex: number;
  queueLength: number;
  isPlaying: boolean;
  positionMs: number;
  anchorMs: number;
  seq: number;
  queueSeq: number;
  updatedBy?: string | null;
  updatedAtMs: number;
  autoplayEnabled: boolean;
};

export type PartySnapshot = {
  code: string;
  hostMemberId: string;
  hostOnlyControl: boolean;
  maxMembers: number;
  createdAtMs: number;
  state: PartyStateWire;
  queue: PartyTrack[];
  members: PartyMemberView[];
  chat?: PartyChatMessage[];
};

export type PartyPreview = {
  code: string;
  hostName: string;
  memberCount: number;
  maxMembers: number;
  members: {
    displayName: string;
    avatarUrl?: string | null;
    isHost: boolean;
  }[];
};
