package handlers

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"

	"soniccloud/backend/internal/config"
	"soniccloud/backend/internal/hub"
	"soniccloud/backend/internal/party"
	"soniccloud/backend/internal/protocol"
)

func TestPartyWebSocketSubprotocolAndPlaybackSync(t *testing.T) {
	cfg := config.Config{
		AllowedOrigins:          []string{"http://localhost:3000"},
		FrontendOrigin:          "http://localhost:3000",
		JamMaxMembers:           5,
		JamStateHeartbeatMs:     5000,
		JamPlayLeadMs:           350,
		JamDisconnectGraceMs:    45000,
		JamEmptyPartyTTLMs:      120000,
		JamPartyMaxAgeMs:        3600000,
		JamControlRatePerSecond: 25,
		JamFrameRatePerSecond:   30,
		JamMaxUpcomingQueue:     25,
		JamMaxQueueLength:       26,
		JamMaxParties:           10,
		JamCreateRatePerMinute:  10,
		JamRateLimitMaxEntries:  1000,
		JamWebSocketMaxBytes:    16384,
		JamConnectionIdleMs:     60000,
	}

	store := party.NewPartyStore(cfg)
	h := hub.NewHub()
	handler := NewPartyHandler(cfg, nil, store, h)

	p, host, _, err := store.Create("user-1", "Host User", nil, protocol.JoinRequest{DeviceID: "dev-1"})
	if err != nil {
		t.Fatalf("Create failed: %v", err)
	}

	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/time", handler.Time)
	mux.HandleFunc("GET /api/parties/{code}/preview", handler.Preview)
	mux.HandleFunc("GET /ws/parties/{code}", handler.WebSocket)

	srv := httptest.NewServer(mux)
	defer srv.Close()

	wsURL := "ws" + strings.TrimPrefix(srv.URL, "http") + "/ws/parties/" + p.Code
	dialer := websocket.Dialer{
		Subprotocols: []string{wsProtocolPrimary, wsTokenPrefixMain + host.Token},
	}
	headers := http.Header{"Origin": []string{"http://localhost:3000"}}

	conn, resp, err := dialer.Dial(wsURL, headers)
	if err != nil {
		t.Fatalf("WebSocket dial failed: %v", err)
	}
	defer conn.Close()

	if gotProto := resp.Header.Get("Sec-WebSocket-Protocol"); gotProto != wsProtocolPrimary {
		t.Fatalf("expected negotiated subprotocol %q, got %q", wsProtocolPrimary, gotProto)
	}
	if vals := resp.Header.Values("Sec-WebSocket-Protocol"); len(vals) != 1 {
		t.Fatalf("expected exactly 1 Sec-WebSocket-Protocol header, got %v", vals)
	}

	// Expect welcome frame first.
	_ = conn.SetReadDeadline(time.Now().Add(3 * time.Second))
	_, rawWelcome, err := conn.ReadMessage()
	if err != nil {
		t.Fatalf("read welcome failed: %v", err)
	}
	var welcome map[string]any
	if err := json.Unmarshal(rawWelcome, &welcome); err != nil || welcome["type"] != protocol.FrameWelcome {
		t.Fatalf("unexpected welcome frame: %s", string(rawWelcome))
	}

	// Send ping -> expect pong echoing clientMs.
	if err := conn.WriteJSON(map[string]any{"type": protocol.FramePing, "clientMs": 123456}); err != nil {
		t.Fatalf("write ping failed: %v", err)
	}
	_, rawPong, err := conn.ReadMessage()
	if err != nil {
		t.Fatalf("read pong failed: %v", err)
	}
	var pong map[string]any
	if err := json.Unmarshal(rawPong, &pong); err != nil || pong["type"] != protocol.FramePong {
		t.Fatalf("expected pong, got: %s", string(rawPong))
	}

	// Send control setTrack -> expect queue + state broadcast.
	dur := int64(200000)
	if err := conn.WriteJSON(map[string]any{
		"type":   protocol.FrameControl,
		"action": protocol.ActionSetTrack,
		"track": protocol.Track{
			SongID:     "demo-song-1",
			Title:      "Cloud Nine",
			Artist:     "Sonic",
			DurationMs: &dur,
		},
	}); err != nil {
		t.Fatalf("write control failed: %v", err)
	}

	seenQueue, seenState := false, false
	for i := 0; i < 4 && (!seenQueue || !seenState); i++ {
		_, msg, err := conn.ReadMessage()
		if err != nil {
			t.Fatalf("read broadcast failed: %v", err)
		}
		var env map[string]any
		_ = json.Unmarshal(msg, &env)
		if env["type"] == protocol.FrameQueue {
			seenQueue = true
		}
		if env["type"] == protocol.FrameState {
			seenState = true
		}
	}
	if !seenQueue || !seenState {
		t.Fatalf("expected both queue and state frames, got queue=%v state=%v", seenQueue, seenState)
	}

	// Send chat -> expect chat broadcast.
	if err := conn.WriteJSON(map[string]any{
		"type":    protocol.FrameChat,
		"message": "Halo semua!",
	}); err != nil {
		t.Fatalf("write chat failed: %v", err)
	}
	_, rawChat, err := conn.ReadMessage()
	if err != nil {
		t.Fatalf("read chat broadcast failed: %v", err)
	}
	var chatEnv struct {
		Type string `json:"type"`
		Chat struct {
			DisplayName string `json:"displayName"`
			Message     string `json:"message"`
		} `json:"chat"`
	}
	if err := json.Unmarshal(rawChat, &chatEnv); err != nil || chatEnv.Type != protocol.FrameChat || chatEnv.Chat.Message != "Halo semua!" {
		t.Fatalf("expected chat frame, got: %s", string(rawChat))
	}
}
