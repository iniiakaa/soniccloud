package protocol

import (
	"errors"
	"strings"
)

// Server -> Client WebSocket frame types.
const (
	FrameWelcome  = "welcome"
	FrameState    = "state"
	FrameQueue    = "queue"
	FrameMembers  = "members"
	FramePong     = "pong"
	FrameError    = "error"
	FrameBye      = "bye"
	FrameActivity = "activity"
	FrameChat     = "chat"
)

// Client -> Server WebSocket frame types.
const (
	FramePing      = "ping"
	FrameControl   = "control"
	FrameSync      = "sync"
	FrameSyncQueue = "syncQueue"
	FrameReport    = "report"
)

// Playback and room control actions.
const (
	ActionPlay               = "play"
	ActionPause              = "pause"
	ActionSeek               = "seek"
	ActionSetTrack           = "setTrack"
	ActionSetQueue           = "setQueue"
	ActionQueueAdd           = "queueAdd"
	ActionQueueAddBatch      = "queueAddBatch"
	ActionQueueRemove        = "queueRemove"
	ActionQueueClear         = "queueClear"
	ActionQueueMove          = "queueMove"
	ActionQueueVote          = "queueVote"
	ActionNext               = "next"
	ActionPrevious           = "previous"
	ActionKick               = "kick"
	ActionSetMaxMembers      = "setMaxMembers"
	ActionSetAutoplay        = "setAutoplay"
	ActionSetHostOnlyControl = "setHostOnlyControl"
)

// RestrictableControlActions are actions restricted to the host when hostOnlyControl is true.
var RestrictableControlActions = map[string]bool{
	ActionPlay:        true,
	ActionPause:       true,
	ActionSeek:        true,
	ActionSetTrack:    true,
	ActionSetQueue:      true,
	ActionQueueAdd:      true,
	ActionQueueAddBatch: true,
	ActionQueueRemove:   true,
	ActionQueueClear:  true,
	ActionQueueMove:   true,
	ActionNext:        true,
	ActionPrevious:    true,
	ActionSetAutoplay: true,
}

// Track represents a SonicCloud or YouTube song queued or playing inside a party.
type Track struct {
	SongID       string  `json:"songId"`
	SourceType   string  `json:"sourceType,omitempty"`
	VideoID      *string `json:"videoId,omitempty"`
	Title        string  `json:"title"`
	Artist       string  `json:"artist"`
	Genre        *string `json:"genre,omitempty"`
	ThumbnailURL *string `json:"thumbnailUrl,omitempty"`
	DurationMs   *int64  `json:"durationMs,omitempty"`
	AddedBy      *string  `json:"addedBy,omitempty"`
	Votes        int      `json:"votes,omitempty"`
	VotedBy      []string `json:"votedBy,omitempty"`
	FromAutoplay bool     `json:"fromAutoplay"`
}

// JoinRequest is the payload submitted to create or join a party.
// User identity (userId, displayName) comes from the authenticated SonicCloud session.
type JoinRequest struct {
	DeviceID        string `json:"deviceId"`
	MaxMembers      *int   `json:"maxMembers,omitempty"`
	AutoplayEnabled *bool  `json:"autoplayEnabled,omitempty"`
}

// Validate normalises and checks JoinRequest fields.
func (r *JoinRequest) Validate() error {
	r.DeviceID = strings.TrimSpace(r.DeviceID)
	if r.DeviceID == "" || len(r.DeviceID) > 128 {
		return errors.New("deviceId must be between 1 and 128 characters")
	}
	if r.MaxMembers != nil && (*r.MaxMembers < 2 || *r.MaxMembers > 10) {
		return errors.New("maxMembers must be between 2 and 10")
	}
	return nil
}
