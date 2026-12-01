package clock

import "time"

var (
	baseWallMs = time.Now().UnixMilli()
	baseMono   = time.Now()
)

// NowMs returns a monotonic wall-clock timestamp in Unix milliseconds.
// Using time.Since from a single initial wall-clock reading ensures host NTP steps
// cannot make playback anchors jump backward.
func NowMs() int64 {
	return baseWallMs + time.Since(baseMono).Milliseconds()
}
