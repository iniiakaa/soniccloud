package party

import (
	"testing"

	"soniccloud/backend/internal/config"
	"soniccloud/backend/internal/protocol"
)

func TestQueueVoteSortsUpcomingAndChatBudgetIsIsolated(t *testing.T) {
	cfg := config.Config{
		JamMaxMembers:           5,
		JamPlayLeadMs:           350,
		JamControlRatePerSecond: 25,
		JamFrameRatePerSecond:   30,
		JamMaxUpcomingQueue:     25,
		JamMaxQueueLength:       26,
		JamMaxParties:           10,
	}
	store := NewPartyStore(cfg)
	p, host, _, err := store.Create("u1", "Host", nil, protocol.JoinRequest{DeviceID: "d1"})
	if err != nil {
		t.Fatalf("Create failed: %v", err)
	}
	_, guest, _, _, err := store.Join(p.Code, "u2", "Guest", nil, protocol.JoinRequest{DeviceID: "d2"}, "")
	if err != nil {
		t.Fatalf("Join failed: %v", err)
	}

	tracks := []*protocol.Track{
		{SongID: "yt:s0", Title: "Now Playing", Artist: "A"},
		{SongID: "yt:s1", Title: "Next 1", Artist: "B"},
		{SongID: "yt:s2", Title: "Next 2", Artist: "C"},
	}
	play := true
	if _, err := p.ApplyControl(host.MemberID, ControlInput{
		Action:     protocol.ActionSetQueue,
		Queue:      tracks,
		StartIndex: 0,
		Play:       &play,
	}); err != nil {
		t.Fatalf("setQueue failed: %v", err)
	}

	// Guest votes on index 2 ("Next 2") -> it should rise above "Next 1"
	idx2 := 2
	out, err := p.ApplyControl(guest.MemberID, ControlInput{
		Action: protocol.ActionQueueVote,
		Index:  &idx2,
		SongID: "yt:s2",
	})
	if err != nil {
		t.Fatalf("queueVote failed: %v", err)
	}
	if !out.QueueChanged || out.Queue[1].SongID != "yt:s2" || out.Queue[1].Votes != 1 {
		t.Fatalf("expected yt:s2 to move to index 1 with 1 vote, got %+v", out.Queue)
	}

	// Exhaust chat budget (capacity 4) -> playback control must still succeed
	for i := 0; i < 4; i++ {
		if _, err := p.AddChatMessage(host.MemberID, "hello"); err != nil {
			t.Fatalf("expected chat %d to succeed: %v", i, err)
		}
	}
	if _, err := p.AddChatMessage(host.MemberID, "spam"); err == nil {
		t.Fatal("expected 5th rapid chat message to be rate-limited")
	}
	if _, err := p.ApplyControl(host.MemberID, ControlInput{Action: protocol.ActionPause}); err != nil {
		t.Fatalf("expected playback control to remain unaffected by chat budget: %v", err)
	}
}
