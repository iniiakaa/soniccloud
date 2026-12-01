package party

import (
	"net/http"
	"testing"

	"soniccloud/backend/internal/clock"
	"soniccloud/backend/internal/config"
	"soniccloud/backend/internal/protocol"
)

func testConfig() config.Config {
	return config.Config{
		JamMaxMembers:           5,
		JamPlayLeadMs:           350,
		JamDisconnectGraceMs:    1000,
		JamEmptyPartyTTLMs:      2000,
		JamPartyMaxAgeMs:        60000,
		JamControlRatePerSecond: 25,
		JamFrameRatePerSecond:   30,
		JamMaxUpcomingQueue:     25,
		JamMaxQueueLength:       26,
		JamMaxParties:           10,
	}
}

func TestCreateJoinRejoinAndHostTransfer(t *testing.T) {
	store := NewPartyStore(testConfig())

	p, host, _, err := store.Create("u1", "Host User", nil, protocol.JoinRequest{DeviceID: "dev-1"})
	if err != nil {
		t.Fatalf("Create failed: %v", err)
	}

	// Rejoin without token must fail with 401.
	_, _, _, _, err = store.Join(p.Code, "u1", "Host User", nil, protocol.JoinRequest{DeviceID: "dev-1"}, "")
	if err == nil {
		t.Fatal("expected rejoin without token to fail")
	}

	// Rejoin with valid token succeeds and reuses slot.
	_, rejoinedMember, _, rejoined, err := store.Join(p.Code, "u1", "Host User", nil, protocol.JoinRequest{DeviceID: "dev-1"}, host.Token)
	if err != nil || !rejoined || rejoinedMember.MemberID != host.MemberID {
		t.Fatalf("expected valid rejoin, got err=%v rejoined=%v", err, rejoined)
	}

	// Second device joins.
	_, guest, _, rejoined2, err := store.Join(p.Code, "u2", "Guest User", nil, protocol.JoinRequest{DeviceID: "dev-2"}, "")
	if err != nil || rejoined2 {
		t.Fatalf("expected guest join, got err=%v rejoined=%v", err, rejoined2)
	}

	// Host enables host-only control; guest cannot play.
	flag := true
	if _, err := p.ApplyControl(host.MemberID, ControlInput{
		Action:          protocol.ActionSetHostOnlyControl,
		HostOnlyControl: &flag,
	}); err != nil {
		t.Fatalf("SetHostOnlyControl failed: %v", err)
	}

	dur := int64(180000)
	track := &protocol.Track{SongID: "song-1", Title: "Song 1", Artist: "Artist 1", DurationMs: &dur}
	_, err = p.ApplyControl(guest.MemberID, ControlInput{
		Action: protocol.ActionSetTrack,
		Track:  track,
	})
	if err == nil {
		t.Fatal("expected guest control to be rejected under hostOnlyControl")
	}
	if pErr, ok := err.(*PartyError); !ok || pErr.Status != http.StatusForbidden {
		t.Fatalf("expected 403 PartyError, got %v", err)
	}

	// Host leaves -> guest inherits host status.
	removed, _, newHost := p.Leave(host.MemberID)
	if !removed || newHost != guest.MemberID {
		t.Fatalf("expected guest %s to inherit host, got removed=%v newHost=%s", guest.MemberID, removed, newHost)
	}
}

func TestAnchorPositionAndQueueMoveConflict(t *testing.T) {
	store := NewPartyStore(testConfig())
	p, host, _, err := store.Create("u1", "Host", nil, protocol.JoinRequest{DeviceID: "dev-1"})
	if err != nil {
		t.Fatalf("Create failed: %v", err)
	}

	dur := int64(120000)
	t1 := &protocol.Track{SongID: "s1", Title: "One", Artist: "A", DurationMs: &dur}
	t2 := &protocol.Track{SongID: "s2", Title: "Two", Artist: "A", DurationMs: &dur}
	t3 := &protocol.Track{SongID: "s3", Title: "Three", Artist: "A", DurationMs: &dur}

	play := true
	out, err := p.ApplyControl(host.MemberID, ControlInput{
		Action:     protocol.ActionSetQueue,
		Queue:      []*protocol.Track{t1, t2, t3},
		StartIndex: 0,
		Play:       &play,
	})
	if err != nil {
		t.Fatalf("SetQueue failed: %v", err)
	}

	// Immediately at current server time, anchor is +350ms ahead, so PositionAt holds at 0.
	now := clock.NowMs()
	if out.State.AnchorMs <= now {
		t.Fatalf("expected AnchorMs (%d) > now (%d) due to lead time", out.State.AnchorMs, now)
	}
	if pos := p.State.PositionAt(out.State.AnchorMs - 100); pos != 0 {
		t.Fatalf("expected 0 before anchor, got %d", pos)
	}
	if pos := p.State.PositionAt(out.State.AnchorMs + 5000); pos != 5000 {
		t.Fatalf("expected 5000 at anchor+5s, got %d", pos)
	}
	if pos := p.State.PositionAt(out.State.AnchorMs + 999999); pos != dur {
		t.Fatalf("expected clamped %d, got %d", dur, pos)
	}

	// QueueMove with stale fromIndex=0 but matching songId="s3" resolves s3 (at index 2) to index 1.
	staleFrom := 0
	to := 1
	moveOut, err := p.ApplyControl(host.MemberID, ControlInput{
		Action:    protocol.ActionQueueMove,
		FromIndex: &staleFrom,
		ToIndex:   &to,
		SongID:    "s3",
	})
	if err != nil {
		t.Fatalf("QueueMove failed: %v", err)
	}
	if moveOut.Queue[1].SongID != "s3" {
		t.Fatalf("expected s3 at index 1, got %s", moveOut.Queue[1].SongID)
	}
}

func TestSweepGraceAndEmptyExpiry(t *testing.T) {
	cfg := testConfig()
	store := NewPartyStore(cfg)
	p, host, _, err := store.Create("u1", "Host", nil, protocol.JoinRequest{DeviceID: "dev-1"})
	if err != nil {
		t.Fatalf("Create failed: %v", err)
	}
	p.MarkConnected(host.MemberID)
	p.MarkDisconnected(host.MemberID)

	// Sweep far in the future past grace (1000ms) and empty TTL (2000ms).
	future := clock.NowMs() + 5000
	res := store.Sweep(future)
	if len(res.ExpiredCodes) != 1 || res.ExpiredCodes[0] != p.Code {
		t.Fatalf("expected party %s to expire, got %+v", p.Code, res.ExpiredCodes)
	}
	if store.Count() != 0 {
		t.Fatalf("expected 0 active parties, got %d", store.Count())
	}
}
