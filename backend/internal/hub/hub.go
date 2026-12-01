package hub

import (
	"encoding/json"
	"sync"
	"time"

	"github.com/gorilla/websocket"

	"soniccloud/backend/internal/protocol"
)

const (
	sendBufferSize = 64
	writeTimeout   = 10 * time.Second
)

// SafeConn serializes writes to a WebSocket connection through a bounded channel
// so a slow client never blocks broadcasts to the rest of the party.
type SafeConn struct {
	ws        *websocket.Conn
	send      chan []byte
	closeOnce sync.Once
	done      chan struct{}
}

// NewSafeConn wraps a gorilla/websocket connection and starts its writer loop.
func NewSafeConn(ws *websocket.Conn) *SafeConn {
	sc := &SafeConn{
		ws:   ws,
		send: make(chan []byte, sendBufferSize),
		done: make(chan struct{}),
	}
	go sc.writePump()
	return sc
}

func (c *SafeConn) writePump() {
	defer func() {
		_ = c.ws.Close()
		close(c.done)
	}()
	for msg := range c.send {
		_ = c.ws.SetWriteDeadline(time.Now().Add(writeTimeout))
		if err := c.ws.WriteMessage(websocket.TextMessage, msg); err != nil {
			return
		}
	}
	_ = c.ws.SetWriteDeadline(time.Now().Add(2 * time.Second))
	_ = c.ws.WriteMessage(websocket.CloseMessage, websocket.FormatCloseMessage(websocket.CloseNormalClosure, ""))
}

// SendRaw enqueues a pre-serialized JSON frame without blocking.
// If the client's send buffer is full, the slow client is closed.
func (c *SafeConn) SendRaw(raw []byte) bool {
	select {
	case <-c.done:
		return false
	default:
	}

	select {
	case c.send <- raw:
		return true
	default:
		c.Close()
		return false
	}
}

// SendJSON marshals v and enqueues it onto the connection.
func (c *SafeConn) SendJSON(v any) bool {
	raw, err := json.Marshal(v)
	if err != nil {
		return false
	}
	return c.SendRaw(raw)
}

// CloseWithBye attempts to enqueue a final bye frame before closing.
func (c *SafeConn) CloseWithBye(reason string) {
	raw, err := json.Marshal(map[string]any{
		"type":   protocol.FrameBye,
		"reason": reason,
	})
	if err == nil {
		select {
		case c.send <- raw:
		default:
		}
	}
	c.Close()
}

// Close closes the underlying send queue idempotently.
func (c *SafeConn) Close() {
	c.closeOnce.Do(func() {
		close(c.send)
	})
}

// Hub maps active WebSocket connections by party code and member ID.
type Hub struct {
	mu    sync.RWMutex
	rooms map[string]map[string]*SafeConn
}

// NewHub creates an empty Hub.
func NewHub() *Hub {
	return &Hub{
		rooms: make(map[string]map[string]*SafeConn),
	}
}

// Register binds a SafeConn to (code, memberID), closing any superseded socket.
func (h *Hub) Register(code, memberID string, conn *SafeConn) {
	h.mu.Lock()
	room, ok := h.rooms[code]
	if !ok {
		room = make(map[string]*SafeConn)
		h.rooms[code] = room
	}
	prev := room[memberID]
	room[memberID] = conn
	h.mu.Unlock()

	if prev != nil && prev != conn {
		prev.CloseWithBye("replaced")
	}
}

// Unregister removes conn from (code, memberID) if it is still the active socket.
func (h *Hub) Unregister(code, memberID string, conn *SafeConn) {
	h.mu.Lock()
	room, ok := h.rooms[code]
	if ok && room[memberID] == conn {
		delete(room, memberID)
		if len(room) == 0 {
			delete(h.rooms, code)
		}
	}
	h.mu.Unlock()
}

// Broadcast marshals payload once and delivers it to every connected member in the room.
func (h *Hub) Broadcast(code string, payload any, excludeMemberID string) {
	raw, err := json.Marshal(payload)
	if err != nil {
		return
	}

	h.mu.RLock()
	room := h.rooms[code]
	if len(room) == 0 {
		h.mu.RUnlock()
		return
	}
	targets := make([]*SafeConn, 0, len(room))
	for id, conn := range room {
		if excludeMemberID != "" && id == excludeMemberID {
			continue
		}
		targets = append(targets, conn)
	}
	h.mu.RUnlock()

	for _, conn := range targets {
		conn.SendRaw(raw)
	}
}

// SendTo delivers a JSON payload to a specific member if connected.
func (h *Hub) SendTo(code, memberID string, payload any) bool {
	h.mu.RLock()
	conn := h.rooms[code][memberID]
	h.mu.RUnlock()
	if conn == nil {
		return false
	}
	return conn.SendJSON(payload)
}

// CloseMember disconnects a specific member with a bye reason.
func (h *Hub) CloseMember(code, memberID, reason string) {
	h.mu.Lock()
	room := h.rooms[code]
	conn := room[memberID]
	if conn != nil {
		delete(room, memberID)
		if len(room) == 0 {
			delete(h.rooms, code)
		}
	}
	h.mu.Unlock()

	if conn != nil {
		conn.CloseWithBye(reason)
	}
}

// CloseRoom disconnects all members in a party with a bye reason.
func (h *Hub) CloseRoom(code, reason string) {
	h.mu.Lock()
	room := h.rooms[code]
	delete(h.rooms, code)
	h.mu.Unlock()

	for _, conn := range room {
		conn.CloseWithBye(reason)
	}
}
