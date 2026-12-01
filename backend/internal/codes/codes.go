package codes

import (
	"crypto/rand"
	"math/big"
	"strings"
)

// Alphabet excludes I, L, and O to prevent visual ambiguity with 1 and 0.
const Alphabet = "0123456789ABCDEFGHJKMNPQRSTUVWXYZ"

// Generate creates a cryptographically random party code of the requested length.
func Generate(length int) (string, error) {
	if length <= 0 {
		length = 6
	}
	max := big.NewInt(int64(len(Alphabet)))
	buf := make([]byte, length)
	for i := range buf {
		n, err := rand.Int(rand.Reader, max)
		if err != nil {
			return "", err
		}
		buf[i] = Alphabet[n.Int64()]
	}
	return string(buf), nil
}

// Normalise standardizes user-entered codes by trimming whitespace/dashes,
// uppercasing, and converting I/L -> 1 and O -> 0.
func Normalise(raw string) string {
	upper := strings.ToUpper(strings.TrimSpace(raw))
	var b strings.Builder
	b.Grow(len(upper))
	for i := 0; i < len(upper); i++ {
		ch := upper[i]
		if ch == ' ' || ch == '-' || ch == '_' {
			continue
		}
		switch ch {
		case 'I', 'L':
			b.WriteByte('1')
		case 'O':
			b.WriteByte('0')
		default:
			b.WriteByte(ch)
		}
	}
	return b.String()
}
