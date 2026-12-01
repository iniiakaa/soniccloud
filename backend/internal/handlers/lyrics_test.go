package handlers

import "testing"

func TestParseLRC(t *testing.T) {
	raw := "[00:12.50] Line one\n[01:05.2] Line two\n[01:10.123] Line three\n[ti:Title]"
	lines := ParseLRC(raw)
	if len(lines) != 3 {
		t.Fatalf("expected 3 lines, got %d", len(lines))
	}
	if lines[0].TimeMs != 12500 || lines[0].Text != "Line one" {
		t.Fatalf("unexpected line 0: %+v", lines[0])
	}
	if lines[1].TimeMs != 65200 || lines[2].TimeMs != 70123 {
		t.Fatalf("unexpected timestamps: %+v %+v", lines[1], lines[2])
	}
}
