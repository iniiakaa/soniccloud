package codes

import (
	"strings"
	"testing"
)

func TestGenerateAndNormalise(t *testing.T) {
	for i := 0; i < 50; i++ {
		c, err := Generate(6)
		if err != nil {
			t.Fatalf("Generate failed: %v", err)
		}
		if len(c) != 6 {
			t.Fatalf("expected length 6, got %d (%q)", len(c), c)
		}
		if strings.ContainsAny(c, "ILO") {
			t.Fatalf("generated ambiguous char in %q", c)
		}
	}

	if got := Normalise(" a-i l o 9 "); got != "A1109" {
		t.Fatalf("expected A1109, got %q", got)
	}
}
